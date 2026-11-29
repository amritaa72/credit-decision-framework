"""Home Credit training pipeline — Stage 2.

Design decisions (also in docs/design_decisions.md):
  - EXT_SOURCE excluded from operational model (undocumented external scores, Decision 4).
    A with-EXT_SOURCE benchmark is trained separately for honest comparison.
  - Protected attributes (CODE_GENDER, DAYS_BIRTH) excluded from all models.
  - Feature selection at ORIGINAL FIELD level (not one-hot), inside training folds only,
    using 1-standard-error rule (conservative feature selection).
  - Stratified train/val/test split; test set touched ONCE at the end.
  - Repeated stratified CV (5-fold × 3 repeats) for model selection by PR-AUC.
  - Baselines: LogisticRegression (class-weighted) and HistGradientBoostingClassifier.
  - Threshold selected on validation set by cost-sensitive analysis (documented below).
  - Calibration evaluated; calibrated model used if Brier score improves by >5%.
  - All metrics reported with bootstrap CIs on the held-out test set.
  - Drift monitoring will be SIMULATED (no real time dimension); labelled accordingly.

NEVER change this file to make a test pass. Report failures honestly.
"""
from __future__ import annotations

import hashlib
import json
import os
import warnings
from pathlib import Path
from typing import Any

import numpy as np
import pandas as pd
from scipy.stats import bootstrap as scipy_bootstrap
from sklearn.calibration import CalibratedClassifierCV, calibration_curve
from sklearn.compose import ColumnTransformer
from sklearn.ensemble import HistGradientBoostingClassifier
from sklearn.impute import SimpleImputer
from sklearn.linear_model import LogisticRegression
from sklearn.metrics import (
    average_precision_score,
    brier_score_loss,
    confusion_matrix,
    precision_recall_curve,
    roc_auc_score,
)
from sklearn.model_selection import RepeatedStratifiedKFold, StratifiedShuffleSplit
from sklearn.pipeline import Pipeline
from sklearn.preprocessing import OneHotEncoder, StandardScaler

from ml.features.derived import compute_derived, preprocess_days_employed

# ── Column groups ────────────────────────────────────────────────────────────

PROTECTED = ["CODE_GENDER", "DAYS_BIRTH"]
EXT_SOURCE = ["EXT_SOURCE_1", "EXT_SOURCE_2", "EXT_SOURCE_3"]

# Operational numeric fields (applicant-suppliable)
NUMERIC_COLS = [
    "AMT_CREDIT", "AMT_INCOME_TOTAL", "AMT_ANNUITY", "AMT_GOODS_PRICE",
    "CNT_CHILDREN", "CNT_FAM_MEMBERS", "DAYS_EMPLOYED", "DAYS_ID_PUBLISH",
    "FLAG_WORK_PHONE", "FLAG_PHONE", "FLAG_EMAIL",
    "REGION_RATING_CLIENT", "REG_CITY_NOT_WORK_CITY", "LIVE_CITY_NOT_WORK_CITY",
    "OWN_CAR_AGE",
    # derived
    "CREDIT_INCOME_RATIO", "ANNUITY_INCOME_RATIO", "CREDIT_GOODS_RATIO",
]

CATEGORICAL_COLS = [
    "NAME_CONTRACT_TYPE", "FLAG_OWN_CAR", "FLAG_OWN_REALTY",
    "NAME_INCOME_TYPE", "NAME_EDUCATION_TYPE", "NAME_FAMILY_STATUS",
    "NAME_HOUSING_TYPE", "OCCUPATION_TYPE", "ORGANIZATION_TYPE",
]

ALL_OPERATIONAL = NUMERIC_COLS + CATEGORICAL_COLS

# EXT_SOURCE benchmark adds these
EXT_SOURCE_NUMERIC = EXT_SOURCE


# ── Threshold policy ─────────────────────────────────────────────────────────
# Cost rationale (documented; not hidden):
#   - False Negative (FN): applicant defaults → financial loss to lender.
#   - False Positive (FP): applicant wrongly flagged → denied/delayed credit,
#     harm to applicant, regulatory risk (Art.22 GDPR, EU AI Act).
# Decision: treat FN and FP as EQUALLY costly in the absence of real business
# cost data. Use threshold that maximises F1 on the validation set.
# This is an explicit, revisable decision — not a hidden optimisation.
# The raw probability is always returned; threshold is a policy layer.
COST_FN = 1.0   # relative cost of false negative
COST_FP = 1.0   # relative cost of false positive


def _cost_sensitive_threshold(y_true, y_prob) -> float:
    """Select threshold minimising expected cost on a labelled set."""
    precisions, recalls, thresholds = precision_recall_curve(y_true, y_prob)
    # F-beta with beta = sqrt(COST_FN / COST_FP); beta=1 when costs equal
    beta = (COST_FN / COST_FP) ** 0.5
    beta2 = beta ** 2
    with warnings.catch_warnings():
        warnings.simplefilter("ignore")
        fbeta = (1 + beta2) * precisions * recalls / (beta2 * precisions + recalls + 1e-9)
    best_idx = np.argmax(fbeta[:-1])  # thresholds is one shorter
    return float(thresholds[best_idx])


# ── Preprocessing helpers ────────────────────────────────────────────────────

def _preprocess_df(df: pd.DataFrame, include_ext: bool = False) -> pd.DataFrame:
    """
    Apply all data-cleaning steps that must happen BEFORE the sklearn Pipeline.
    Returns a copy; never mutates the input.
    - Replaces DAYS_EMPLOYED placeholder (365243) with NaN.
    - Computes derived features.
    - Drops protected + EXT_SOURCE columns from the working copy.
    """
    df = df.copy()

    # DAYS_EMPLOYED: replace placeholder with NaN
    if "DAYS_EMPLOYED" in df.columns:
        df["DAYS_EMPLOYED"] = df["DAYS_EMPLOYED"].apply(preprocess_days_employed)

    # Derived features (computed from submitted fields; never from protected/EXT)
    for idx in df.index:
        derived = compute_derived({
            "AMT_CREDIT": df.at[idx, "AMT_CREDIT"] if "AMT_CREDIT" in df.columns else None,
            "AMT_INCOME_TOTAL": df.at[idx, "AMT_INCOME_TOTAL"] if "AMT_INCOME_TOTAL" in df.columns else None,
            "AMT_ANNUITY": df.at[idx, "AMT_ANNUITY"] if "AMT_ANNUITY" in df.columns else None,
            "AMT_GOODS_PRICE": df.at[idx, "AMT_GOODS_PRICE"] if "AMT_GOODS_PRICE" in df.columns else None,
        })
        df.at[idx, "CREDIT_INCOME_RATIO"] = derived["CREDIT_INCOME_RATIO"]
        df.at[idx, "ANNUITY_INCOME_RATIO"] = derived["ANNUITY_INCOME_RATIO"]
        df.at[idx, "CREDIT_GOODS_RATIO"] = derived["CREDIT_GOODS_RATIO"]

    # Drop protected (always), EXT_SOURCE (unless benchmark mode)
    drop = PROTECTED[:]
    if not include_ext:
        drop += EXT_SOURCE
    df = df.drop(columns=[c for c in drop if c in df.columns])

    return df


def _preprocess_df_vectorised(df: pd.DataFrame, include_ext: bool = False) -> pd.DataFrame:
    """Vectorised version of _preprocess_df (much faster for large datasets)."""
    df = df.copy()

    # DAYS_EMPLOYED: replace placeholder and positives with NaN
    if "DAYS_EMPLOYED" in df.columns:
        df["DAYS_EMPLOYED"] = pd.to_numeric(df["DAYS_EMPLOYED"], errors="coerce")
        df.loc[df["DAYS_EMPLOYED"] >= 0, "DAYS_EMPLOYED"] = np.nan

    # Derived features (vectorised)
    income = pd.to_numeric(df.get("AMT_INCOME_TOTAL"), errors="coerce")
    credit = pd.to_numeric(df.get("AMT_CREDIT"), errors="coerce")
    annuity = pd.to_numeric(df.get("AMT_ANNUITY"), errors="coerce")
    goods = pd.to_numeric(df.get("AMT_GOODS_PRICE"), errors="coerce")

    df["CREDIT_INCOME_RATIO"] = np.where(income > 0, credit / income, np.nan)
    df["ANNUITY_INCOME_RATIO"] = np.where(income > 0, annuity / income, np.nan)
    df["CREDIT_GOODS_RATIO"] = np.where(goods > 0, credit / goods, np.nan)

    drop = PROTECTED[:]
    if not include_ext:
        drop += EXT_SOURCE
    df = df.drop(columns=[c for c in drop if c in df.columns])

    return df


# ── sklearn Pipeline builder ─────────────────────────────────────────────────

def _build_pipeline(model, numeric_cols: list[str], categorical_cols: list[str]) -> Pipeline:
    """
    Build a fully self-contained sklearn Pipeline.
    - Numeric: median imputation → StandardScaler
    - Categorical: most_frequent imputation → OneHotEncoder(handle_unknown='ignore')
      (handle_unknown='ignore' means unseen categories at predict-time become all-zeros,
       never crash and never silently guess a known category)
    - Model is passed in (LogisticRegression or HistGradientBoosting)
    """
    numeric_transformer = Pipeline([
        ("impute", SimpleImputer(strategy="median")),
        ("scale", StandardScaler()),
    ])
    categorical_transformer = Pipeline([
        ("impute", SimpleImputer(strategy="most_frequent")),
        ("encode", OneHotEncoder(handle_unknown="ignore", sparse_output=False)),
    ])
    preprocessor = ColumnTransformer([
        ("num", numeric_transformer, numeric_cols),
        ("cat", categorical_transformer, categorical_cols),
    ], remainder="drop")

    return Pipeline([
        ("prep", preprocessor),
        ("model", model),
    ])


# ── Metric helpers ───────────────────────────────────────────────────────────

def _bootstrap_ci(metric_fn, y_true, y_score, n_resamples=1000, confidence=0.95) -> tuple[float, float]:
    """Bootstrap confidence interval for a metric. Returns (lower, upper)."""
    rng = np.random.default_rng(42)
    scores = []
    n = len(y_true)
    for _ in range(n_resamples):
        idx = rng.integers(0, n, size=n)
        try:
            scores.append(metric_fn(y_true[idx], y_score[idx]))
        except Exception:
            pass
    alpha = (1 - confidence) / 2
    return float(np.quantile(scores, alpha)), float(np.quantile(scores, 1 - alpha))


def _evaluate(y_true, y_prob, threshold: float, name: str) -> dict:
    """Full evaluation suite for one model on one split."""
    y_pred = (y_prob >= threshold).astype(int)
    tn, fp, fn, tp = confusion_matrix(y_true, y_pred).ravel()

    roc = roc_auc_score(y_true, y_prob)
    pr_auc = average_precision_score(y_true, y_prob)
    brier = brier_score_loss(y_true, y_prob)

    roc_lo, roc_hi = _bootstrap_ci(roc_auc_score, np.array(y_true), np.array(y_prob))
    pr_lo, pr_hi = _bootstrap_ci(average_precision_score, np.array(y_true), np.array(y_prob))

    recall = tp / (tp + fn) if (tp + fn) > 0 else 0.0
    precision = tp / (tp + fp) if (tp + fp) > 0 else 0.0
    fpr = fp / (fp + tn) if (fp + tn) > 0 else 0.0

    return {
        "model": name,
        "threshold": threshold,
        "roc_auc": round(roc, 4),
        "roc_auc_ci_95": [round(roc_lo, 4), round(roc_hi, 4)],
        "pr_auc": round(pr_auc, 4),
        "pr_auc_ci_95": [round(pr_lo, 4), round(pr_hi, 4)],
        "brier_score": round(brier, 4),
        "recall_at_threshold": round(recall, 4),
        "precision_at_threshold": round(precision, 4),
        "fpr_at_threshold": round(fpr, 4),
        "tp": int(tp), "fp": int(fp), "fn": int(fn), "tn": int(tn),
        "n_test": int(len(y_true)),
        "n_positive_test": int(y_true.sum()),
        "positive_rate_test": round(float(y_true.mean()), 4),
    }


# ── Feature selection ────────────────────────────────────────────────────────

def _select_features_1se(
    X_train: pd.DataFrame,
    y_train: pd.Series,
    numeric_cols: list[str],
    categorical_cols: list[str],
    cv_folds: int = 5,
    n_repeats: int = 3,
) -> tuple[list[str], list[str]]:
    """
    Feature selection at ORIGINAL FIELD level, inside training folds only.
    Uses 1-standard-error rule: select the smallest feature set whose CV PR-AUC
    is within 1 SE of the best.

    Strategy: for each original field, train LR with and without it, compare
    PR-AUC drop. Fields whose removal drops PR-AUC by less than 1 SE of the
    full-model CV score are candidates for removal.

    Limitation: this is permutation-based drop-one, O(n_features) expensive but
    interpretable. For the full dataset with 25 original fields this is tractable.

    Returns: (selected_numeric, selected_categorical)
    """
    all_numeric = [c for c in numeric_cols if c in X_train.columns]
    all_categorical = [c for c in categorical_cols if c in X_train.columns]
    all_fields = all_numeric + all_categorical

    rskf = RepeatedStratifiedKFold(n_splits=cv_folds, n_repeats=n_repeats, random_state=42)

    def cv_pr_auc(num_cols, cat_cols):
        pipe = _build_pipeline(
            LogisticRegression(class_weight="balanced", max_iter=1000, random_state=42),
            num_cols, cat_cols
        )
        scores = []
        for tr, va in rskf.split(X_train, y_train):
            pipe.fit(X_train.iloc[tr], y_train.iloc[tr])
            prob = pipe.predict_proba(X_train.iloc[va])[:, 1]
            scores.append(average_precision_score(y_train.iloc[va], prob))
        return np.array(scores)

    # Full model baseline
    base_scores = cv_pr_auc(all_numeric, all_categorical)
    base_mean = base_scores.mean()
    base_se = base_scores.std(ddof=1) / np.sqrt(len(base_scores))
    threshold_1se = base_mean - base_se

    # Drop-one importance
    field_importance = {}
    for field in all_fields:
        num_minus = [c for c in all_numeric if c != field]
        cat_minus = [c for c in all_categorical if c != field]
        scores_minus = cv_pr_auc(num_minus, cat_minus)
        field_importance[field] = base_mean - scores_minus.mean()  # positive = field helps

    # 1-SE rule: keep fields whose removal causes > 1 SE drop
    selected = [f for f, imp in field_importance.items() if imp > base_se]

    # Ensure we keep at least 5 fields
    if len(selected) < 5:
        sorted_fields = sorted(field_importance, key=field_importance.get, reverse=True)
        selected = sorted_fields[:max(5, len(selected))]

    sel_numeric = [c for c in all_numeric if c in selected]
    sel_categorical = [c for c in all_categorical if c in selected]

    return sel_numeric, sel_categorical, {
        "base_cv_pr_auc_mean": float(base_mean),
        "base_cv_pr_auc_se": float(base_se),
        "threshold_1se": float(threshold_1se),
        "field_importance": {k: round(float(v), 4) for k, v in field_importance.items()},
        "original_count": len(all_fields),
        "selected_count": len(selected),
        "selected_fields": selected,
        "dropped_fields": [f for f in all_fields if f not in selected],
        "method": "drop-one CV PR-AUC, 1-SE rule, LogisticRegression inside folds",
        "limitation": "Drop-one is not equivalent to subset selection; correlated features may both survive or both be dropped.",
    }


# ── Main training function ───────────────────────────────────────────────────

def train(
    df: pd.DataFrame,
    output_dir: str | Path,
    include_ext: bool = False,
    sample_n: int | None = None,
    run_feature_selection: bool = True,
) -> dict:
    """
    Full training run. Returns a results dict suitable for the model registry.

    Args:
        df: Raw DataFrame from load_application_train() (all 122 columns).
        output_dir: Where to save the fitted pipeline and artefacts.
        include_ext: If True, includes EXT_SOURCE_1/2/3 (benchmark mode).
        sample_n: Optional row limit for fast iteration.
        run_feature_selection: Whether to run the expensive feature selection step.

    Test set is touched ONCE — at the final evaluation step.
    """
    import joblib

    output_dir = Path(output_dir)
    output_dir.mkdir(parents=True, exist_ok=True)

    model_name = "with_ext" if include_ext else "operational"

    # ── Sample ───────────────────────────────────────────────────────────────
    if sample_n:
        df = (df.groupby("TARGET", group_keys=False)
              .apply(lambda g: g.sample(frac=sample_n / len(df), random_state=42))
              .reset_index(drop=True))

    # ── Preprocess (vectorised) ──────────────────────────────────────────────
    df_work = _preprocess_df_vectorised(df, include_ext=include_ext)
    y = df_work["TARGET"].astype(int)
    X = df_work.drop(columns=["TARGET", "SK_ID_CURR"], errors="ignore")

    num_cols = [c for c in NUMERIC_COLS if c in X.columns]
    if include_ext:
        num_cols += [c for c in EXT_SOURCE_NUMERIC if c in X.columns]
    cat_cols = [c for c in CATEGORICAL_COLS if c in X.columns]

    # ── Split: 60% train / 20% val / 20% test ───────────────────────────────
    # Stratified on TARGET. Test set is NOT touched during model selection.
    sss_test = StratifiedShuffleSplit(n_splits=1, test_size=0.20, random_state=42)
    train_val_idx, test_idx = next(sss_test.split(X, y))

    X_trainval, y_trainval = X.iloc[train_val_idx], y.iloc[train_val_idx]
    X_test, y_test = X.iloc[test_idx], y.iloc[test_idx]

    sss_val = StratifiedShuffleSplit(n_splits=1, test_size=0.25, random_state=42)
    train_idx, val_idx = next(sss_val.split(X_trainval, y_trainval))

    X_train, y_train = X_trainval.iloc[train_idx], y_trainval.iloc[train_idx]
    X_val, y_val = X_trainval.iloc[val_idx], y_trainval.iloc[val_idx]

    results = {
        "model_name": model_name,
        "include_ext_source": include_ext,
        "n_train": int(len(X_train)),
        "n_val": int(len(X_val)),
        "n_test": int(len(X_test)),
        "positive_rate_train": float(y_train.mean()),
    }

    # ── Feature selection (operational model only) ───────────────────────────
    fs_result = None
    if run_feature_selection and not include_ext:
        print("  Running feature selection (this takes several minutes)...")
        sel_num, sel_cat, fs_result = _select_features_1se(X_train, y_train, num_cols, cat_cols)
        results["feature_selection"] = fs_result
        print(f"  Selected {fs_result['selected_count']}/{fs_result['original_count']} fields")
    else:
        sel_num, sel_cat = num_cols, cat_cols
        results["feature_selection"] = {
            "note": "Skipped (benchmark mode or run_feature_selection=False)",
            "selected_fields": sel_num + sel_cat,
        }

    # ── CV model comparison (on train set only) ──────────────────────────────
    rskf = RepeatedStratifiedKFold(n_splits=5, n_repeats=3, random_state=42)

    models = {
        "LogisticRegression": LogisticRegression(
            class_weight="balanced", max_iter=1000, random_state=42, C=0.1
        ),
        "HistGradientBoosting": HistGradientBoostingClassifier(
            max_iter=300, early_stopping=True, validation_fraction=0.1,
            class_weight="balanced", random_state=42, l2_regularization=1.0,
        ),
    }

    cv_results = {}
    for mname, model in models.items():
        pipe = _build_pipeline(model, sel_num, sel_cat)
        fold_scores = []
        for tr, va in rskf.split(X_train, y_train):
            pipe.fit(X_train.iloc[tr], y_train.iloc[tr])
            prob = pipe.predict_proba(X_train.iloc[va])[:, 1]
            fold_scores.append(average_precision_score(y_train.iloc[va], prob))
        cv_results[mname] = {
            "cv_pr_auc_mean": float(np.mean(fold_scores)),
            "cv_pr_auc_std": float(np.std(fold_scores, ddof=1)),
            "cv_pr_auc_folds": [round(float(s), 4) for s in fold_scores],
        }

    results["cv_results"] = cv_results

    # ── Select best model by CV PR-AUC ──────────────────────────────────────
    best_name = max(cv_results, key=lambda n: cv_results[n]["cv_pr_auc_mean"])
    results["selected_model"] = best_name
    results["selection_criterion"] = "highest CV PR-AUC (5-fold × 3-repeat, train set only)"
    print(f"  Selected model: {best_name}")

    # ── Fit selected model on full train set ─────────────────────────────────
    final_pipe = _build_pipeline(models[best_name], sel_num, sel_cat)
    final_pipe.fit(X_train, y_train)

    # ── Threshold selection on VALIDATION set ────────────────────────────────
    val_prob = final_pipe.predict_proba(X_val)[:, 1]
    threshold = _cost_sensitive_threshold(y_val.values, val_prob)
    results["threshold"] = threshold
    results["threshold_policy"] = {
        "method": "Cost-sensitive F-beta on validation set",
        "cost_fn": COST_FN,
        "cost_fp": COST_FP,
        "note": (
            "FN and FP treated equally (cost_fn = cost_fp = 1.0) in absence of "
            "real business cost data. This is a provisional policy that must be "
            "revisited with domain experts before any real lending use."
        ),
    }

    # ── Calibration check on validation set ──────────────────────────────────
    brier_before = brier_score_loss(y_val, val_prob)
    cal_pipe = CalibratedClassifierCV(final_pipe, cv="prefit", method="isotonic")
    cal_pipe.fit(X_val, y_val)
    val_prob_cal = cal_pipe.predict_proba(X_val)[:, 1]
    brier_after = brier_score_loss(y_val, val_prob_cal)
    calibration_improved = (brier_before - brier_after) / brier_before > 0.05
    active_pipe = cal_pipe if calibration_improved else final_pipe
    results["calibration"] = {
        "brier_before": round(float(brier_before), 4),
        "brier_after_isotonic": round(float(brier_after), 4),
        "relative_improvement": round(float((brier_before - brier_after) / brier_before), 4),
        "calibrated_model_used": calibration_improved,
        "note": "Isotonic calibration applied only if Brier score improves by >5% on the validation set.",
    }

    # ── FINAL TEST SET EVALUATION (touched only once) ────────────────────────
    test_prob = active_pipe.predict_proba(X_test)[:, 1]
    test_metrics = _evaluate(y_test.values, test_prob, threshold, model_name)
    results["test_metrics"] = test_metrics
    results["test_note"] = "Test set touched ONCE. These are the final reported numbers."
    print(f"  Test PR-AUC: {test_metrics['pr_auc']:.4f}  ROC-AUC: {test_metrics['roc_auc']:.4f}")

    # ── Calibration curve (reliability) ──────────────────────────────────────
    prob_true, prob_pred = calibration_curve(y_test, test_prob, n_bins=10, strategy="quantile")
    results["calibration_curve"] = {
        "prob_true": [round(float(v), 4) for v in prob_true],
        "prob_pred": [round(float(v), 4) for v in prob_pred],
        "note": "Computed on the held-out test set after final threshold selection.",
    }

    # ── Save artefact ────────────────────────────────────────────────────────
    artefact_path = output_dir / f"pipeline_{model_name}.joblib"
    joblib.dump(active_pipe, artefact_path)

    # Compute SHA-256 of the saved artefact
    artefact_sha256 = _sha256_file(artefact_path)
    results["artefact_path"] = str(artefact_path)
    results["artefact_sha256"] = artefact_sha256

    # ── Save SHAP background sample (200 rows from train, stratified) ─────────
    bg_idx = (
        X_train.assign(_y=y_train.values)
        .groupby("_y", group_keys=False)
        .apply(lambda g: g.sample(min(100, len(g)), random_state=42))
        .drop(columns=["_y"])
        .index
    )
    shap_bg = X_train.loc[bg_idx]
    # Transform the background through the preprocessor
    prep = active_pipe.named_steps["prep"] if hasattr(active_pipe, "named_steps") else \
           active_pipe.estimator.named_steps["prep"]
    shap_bg_transformed = prep.transform(shap_bg)
    shap_bg_path = output_dir / f"shap_background_{model_name}.npy"
    np.save(shap_bg_path, shap_bg_transformed)
    shap_bg_sha = _sha256_file(shap_bg_path)
    results["shap_background_path"] = str(shap_bg_path)
    results["shap_background_sha256"] = shap_bg_sha

    # ── Reference prediction on fixed synthetic inputs ────────────────────────
    ref_input = pd.DataFrame([{
        "NAME_CONTRACT_TYPE": "Cash loans", "AMT_CREDIT": 250000.0,
        "AMT_INCOME_TOTAL": 135000.0, "AMT_ANNUITY": 15000.0,
        "AMT_GOODS_PRICE": 220000.0, "FLAG_OWN_CAR": "N", "FLAG_OWN_REALTY": "Y",
        "OWN_CAR_AGE": None, "CNT_CHILDREN": 0, "CNT_FAM_MEMBERS": 2.0,
        "NAME_FAMILY_STATUS": "Married", "NAME_INCOME_TYPE": "Working",
        "DAYS_EMPLOYED": -1800.0, "OCCUPATION_TYPE": "Laborers",
        "ORGANIZATION_TYPE": "Business Entity Type 3",
        "NAME_EDUCATION_TYPE": "Secondary / secondary special",
        "NAME_HOUSING_TYPE": "House / apartment", "DAYS_ID_PUBLISH": -2000.0,
        "FLAG_WORK_PHONE": 1, "FLAG_PHONE": 0, "FLAG_EMAIL": 0,
        "REGION_RATING_CLIENT": 2, "REG_CITY_NOT_WORK_CITY": 0,
        "LIVE_CITY_NOT_WORK_CITY": 0, "CREDIT_INCOME_RATIO": 250000 / 135000,
        "ANNUITY_INCOME_RATIO": 15000 / 135000, "CREDIT_GOODS_RATIO": 250000 / 220000,
    }])
    if include_ext:
        ref_input["EXT_SOURCE_1"] = 0.5
        ref_input["EXT_SOURCE_2"] = 0.5
        ref_input["EXT_SOURCE_3"] = 0.5
    ref_prob = active_pipe.predict_proba(ref_input)[:, 1]
    ref_hash_str = json.dumps({"prob": float(ref_prob[0])}, sort_keys=True)
    ref_hash = hashlib.sha256(ref_hash_str.encode()).hexdigest()
    results["reference_prediction"] = {"probability": float(ref_prob[0])}
    results["reference_prediction_hash"] = ref_hash

    # ── Save results JSON ─────────────────────────────────────────────────────
    results_path = output_dir / f"results_{model_name}.json"
    results_path.write_text(json.dumps(results, indent=2, default=str))
    print(f"  Results saved to {results_path}")

    return results


def _sha256_file(path: Path) -> str:
    h = hashlib.sha256()
    with open(path, "rb") as f:
        for chunk in iter(lambda: f.read(1 << 20), b""):
            h.update(chunk)
    return h.hexdigest()
