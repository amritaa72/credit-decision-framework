"""Real Phase-II compliance experiments:
1. Data minimisation: Full (30 w/ EXT) vs Operational (27) vs Minimised (Top-9 from L10).
2. Before vs After fairness mitigation: Kamiran-Calders (CODE_GENDER, TARGET) sample reweighting
   during training only (zero protected attrs at inference -> preserves D01/L01).
3. SHAP explanation stability under +/-2% numeric input perturbations.
4. Reference distribution snapshot for live PSI/KS drift monitoring.
"""
from __future__ import annotations

import json
from pathlib import Path
from typing import Any

import joblib
import numpy as np
import pandas as pd
from sklearn.calibration import CalibratedClassifierCV
from sklearn.compose import ColumnTransformer
from sklearn.ensemble import HistGradientBoostingClassifier
from sklearn.impute import SimpleImputer
from sklearn.metrics import average_precision_score, brier_score_loss, roc_auc_score
from sklearn.model_selection import StratifiedShuffleSplit
from sklearn.pipeline import Pipeline
from sklearn.preprocessing import OneHotEncoder, StandardScaler

from ml.explain.counterfactual import compute_explanation_stability
from ml.features.derived import preprocess_days_employed
from ml.monitoring.drift import MONITORED_NUMERIC_FEATURES
from ml.training.pipeline import (
    CATEGORICAL_COLS,
    NUMERIC_COLS,
    _cost_sensitive_threshold,
)

MINIMISED_9_FIELDS = [
    "DAYS_EMPLOYED",
    "REGION_RATING_CLIENT",
    "OCCUPATION_TYPE",
    "ORGANIZATION_TYPE",
    "FLAG_OWN_CAR",
    "NAME_EDUCATION_TYPE",
    "FLAG_WORK_PHONE",
    "DAYS_ID_PUBLISH",
    "CREDIT_GOODS_RATIO",
]


def _make_preprocessor(num_cols: list[str], cat_cols: list[str]) -> ColumnTransformer:
    return ColumnTransformer(
        transformers=[
            ("num", SimpleImputer(strategy="median"), num_cols),
            (
                "cat",
                Pipeline([
                    ("impute", SimpleImputer(strategy="constant", fill_value="Missing")),
                    ("encode", OneHotEncoder(handle_unknown="ignore", sparse_output=False)),
                ]),
                cat_cols,
            ),
        ],
        remainder="drop",
    )


def _compute_kamiran_calders_weights(groups: pd.Series, y: np.ndarray) -> np.ndarray:
    """Compute Kamiran & Calders (2012) reweighting factors w(a, y) = P(A=a)P(Y=y)/P(A=a,Y=y)."""
    g = groups.fillna("Missing").astype(str).to_numpy()
    n = len(y)
    weights = np.ones(n, dtype=float)
    for val in np.unique(g):
        p_a = float((g == val).mean())
        for label in (0, 1):
            mask = (g == val) & (y == label)
            p_y = float((y == label).mean())
            p_ay = float(mask.mean())
            if p_ay > 0:
                weights[mask] = (p_a * p_y) / p_ay
    # Keep mean weight = 1.0
    return weights / float(weights.mean())


def _gender_fairness_metrics(
    genders: pd.Series, y_true: np.ndarray, y_prob: np.ndarray, threshold: float
) -> dict[str, Any]:
    y_pred = (y_prob >= threshold).astype(int)
    g = genders.fillna("XNA").astype(str).to_numpy()
    sel = {}
    fprs = {}
    fnrs = {}
    for grp in ("M", "F"):
        mask = g == grp
        yt = y_true[mask]
        yp = y_pred[mask]
        sel[grp] = round(float(yp.mean()), 4)
        fp = int(((yp == 1) & (yt == 0)).sum())
        tn = int(((yp == 0) & (yt == 0)).sum())
        fn = int(((yp == 0) & (yt == 1)).sum())
        tp = int(((yp == 1) & (yt == 1)).sum())
        fprs[grp] = round(fp / max(fp + tn, 1), 4)
        fnrs[grp] = round(fn / max(fn + tp, 1), 4)
    di_mf = round(min(sel["M"], sel["F"]) / max(sel["M"], sel["F"], 1e-9), 4)
    return {
        "selection_rate_M": sel["M"],
        "selection_rate_F": sel["F"],
        "disparate_impact_M_F": di_mf,
        "fpr_M": fprs["M"],
        "fpr_F": fprs["F"],
        "fpr_gap": round(abs(fprs["M"] - fprs["F"]), 4),
        "fnr_M": fnrs["M"],
        "fnr_F": fnrs["F"],
        "fnr_gap": round(abs(fnrs["M"] - fnrs["F"]), 4),
    }


def _fit_calibrated_hgbt(
    X_train: pd.DataFrame,
    y_train: np.ndarray,
    X_val: pd.DataFrame,
    y_val: np.ndarray,
    num_cols: list[str],
    cat_cols: list[str],
    sample_weight: np.ndarray | None = None,
) -> tuple[Any, float]:
    prep = _make_preprocessor(num_cols, cat_cols)
    clf = HistGradientBoostingClassifier(
        max_iter=200, max_depth=6, learning_rate=0.05, random_state=42
    )
    pipe = Pipeline([("prep", prep), ("model", clf)])
    fit_kwargs = {"model__sample_weight": sample_weight} if sample_weight is not None else {}
    pipe.fit(X_train[num_cols + cat_cols], y_train, **fit_kwargs)

    cal = CalibratedClassifierCV(pipe, method="isotonic", cv="prefit")
    cal.fit(X_val[num_cols + cat_cols], y_val)
    val_prob = cal.predict_proba(X_val[num_cols + cat_cols])[:, 1]
    thr = _cost_sensitive_threshold(y_val, val_prob)
    return cal, float(thr)


def run_all_phase2_experiments(
    df_raw: pd.DataFrame,
    *,
    models_dir: Path,
) -> dict[str, Any]:
    """Run real experiments on Home Credit data and persist JSON artifacts."""
    df = df_raw.copy()
    if "DAYS_EMPLOYED" in df.columns:
        df["DAYS_EMPLOYED"] = df["DAYS_EMPLOYED"].apply(preprocess_days_employed)
    inc = pd.to_numeric(df["AMT_INCOME_TOTAL"], errors="coerce")
    cred = pd.to_numeric(df["AMT_CREDIT"], errors="coerce")
    ann = pd.to_numeric(df["AMT_ANNUITY"], errors="coerce")
    goods = pd.to_numeric(df["AMT_GOODS_PRICE"], errors="coerce")
    df["CREDIT_INCOME_RATIO"] = np.where(inc > 0, cred / inc, np.nan)
    df["ANNUITY_INCOME_RATIO"] = np.where((inc > 0) & ann.notna(), ann / inc, np.nan)
    df["CREDIT_GOODS_RATIO"] = np.where((goods > 0) & cred.notna(), cred / goods, np.nan)

    y = df["TARGET"].to_numpy().astype(int)
    s1 = StratifiedShuffleSplit(n_splits=1, test_size=0.20, random_state=42)
    tv_idx, test_idx = next(s1.split(df, y))
    s2 = StratifiedShuffleSplit(n_splits=1, test_size=0.25, random_state=42)
    tr_rel, val_rel = next(s2.split(df.iloc[tv_idx], y[tv_idx]))
    train_idx = tv_idx[tr_rel]
    val_idx = tv_idx[val_rel]

    X_train, y_train = df.iloc[train_idx], y[train_idx]
    X_val, y_val = df.iloc[val_idx], y[val_idx]
    X_test, y_test = df.iloc[test_idx], y[test_idx]

    # 1. Load existing 27-field operational pipeline and 30-field comparison metrics
    comp_path = models_dir / "comparison.json"
    comp = json.loads(comp_path.read_text(encoding="utf-8")) if comp_path.exists() else {}
    op_pipe = joblib.load(models_dir / "operational" / "pipeline_operational.joblib")
    op_val_probs = op_pipe.predict_proba(X_val[NUMERIC_COLS + CATEGORICAL_COLS])[:, 1]
    op_thr = _cost_sensitive_threshold(y_val, op_val_probs)
    op_test_probs = op_pipe.predict_proba(X_test[NUMERIC_COLS + CATEGORICAL_COLS])[:, 1]

    op_pred = (op_test_probs >= op_thr).astype(int)
    op_tp = int(((op_pred == 1) & (y_test == 1)).sum())
    op_fp = int(((op_pred == 1) & (y_test == 0)).sum())
    op_fn = int(((op_pred == 0) & (y_test == 1)).sum())
    op_tn = int(((op_pred == 0) & (y_test == 0)).sum())

    # 2. Data Minimisation: Top-9 fields model from L10
    min_num = [c for c in MINIMISED_9_FIELDS if c in NUMERIC_COLS]
    min_cat = [c for c in MINIMISED_9_FIELDS if c in CATEGORICAL_COLS]
    min_pipe, min_thr = _fit_calibrated_hgbt(
        X_train, y_train, X_val, y_val, min_num, min_cat
    )
    min_test_probs = min_pipe.predict_proba(X_test[min_num + min_cat])[:, 1]
    min_pred = (min_test_probs >= min_thr).astype(int)
    min_tp = int(((min_pred == 1) & (y_test == 1)).sum())
    min_fp = int(((min_pred == 1) & (y_test == 0)).sum())
    min_fn = int(((min_pred == 0) & (y_test == 1)).sum())
    min_tn = int(((min_pred == 0) & (y_test == 0)).sum())

    # 3. Before vs After Fairness Mitigation (Kamiran-Calders reweighting in training)
    kc_weights = _compute_kamiran_calders_weights(X_train["CODE_GENDER"], y_train)
    fair_pipe, fair_thr = _fit_calibrated_hgbt(
        X_train, y_train, X_val, y_val, NUMERIC_COLS, CATEGORICAL_COLS, sample_weight=kc_weights
    )
    fair_test_probs = fair_pipe.predict_proba(X_test[NUMERIC_COLS + CATEGORICAL_COLS])[:, 1]
    fair_pred = (fair_test_probs >= fair_thr).astype(int)
    fair_tp = int(((fair_pred == 1) & (y_test == 1)).sum())
    fair_fp = int(((fair_pred == 1) & (y_test == 0)).sum())
    fair_fn = int(((fair_pred == 0) & (y_test == 1)).sum())
    fair_tn = int(((fair_pred == 0) & (y_test == 0)).sum())

    before_fair = _gender_fairness_metrics(X_test["CODE_GENDER"], y_test, op_test_probs, op_thr)
    after_fair = _gender_fairness_metrics(X_test["CODE_GENDER"], y_test, fair_test_probs, fair_thr)

    # 4. Explanation stability on 20 real test rows
    sample_rows = []
    for _, row in X_test[NUMERIC_COLS + CATEGORICAL_COLS].head(20).iterrows():
        sample_rows.append({k: (None if pd.isna(v) else v) for k, v in row.to_dict().items()})
    stability = compute_explanation_stability(
        op_pipe,
        sample_rows,
        numeric_cols=NUMERIC_COLS,
        categorical_cols=CATEGORICAL_COLS,
        perturbation_pct=0.02,
    )

    # 5. Reference baseline sample stats (for live PSI/KS drift checks)
    ref_sample = X_val.sample(n=min(500, len(X_val)), random_state=42)
    ref_records = []
    for _, row in ref_sample[NUMERIC_COLS + CATEGORICAL_COLS].iterrows():
        ref_records.append({
            k: (None if pd.isna(v) else (float(v) if isinstance(v, (int, float, np.number)) else v))
            for k, v in row.to_dict().items()
            if k in MONITORED_NUMERIC_FEATURES or k in CATEGORICAL_COLS
        })
    ref_scores = [round(float(p), 5) for p in op_pipe.predict_proba(ref_sample[NUMERIC_COLS + CATEGORICAL_COLS])[:, 1]]
    ref_payload = {
        "n_rows": len(ref_records),
        "source": "Home Credit held-out validation baseline (n=500 sample)",
        "rows": ref_records,
        "scores": ref_scores,
    }
    (models_dir / "operational" / "reference_stats.json").write_text(
        json.dumps(ref_payload), encoding="utf-8"
    )

    ext_metrics = comp.get("benchmark_ext", {}).get("test_metrics", {})
    experiments = {
        "dataset": {
            "n_train": int(len(X_train)),
            "n_val": int(len(X_val)),
            "n_test": int(len(X_test)),
        },
        "data_minimisation": [
            {
                "variant": "Benchmark (30 fields, incl. EXT_SOURCE)",
                "feature_count": 30,
                "roc_auc": ext_metrics.get("roc_auc"),
                "pr_auc": ext_metrics.get("pr_auc"),
                "brier_score": ext_metrics.get("brier_score"),
                "note": "Excluded from production inference due to undocumented EXT_SOURCE provenance (D02).",
            },
            {
                "variant": "Operational (27 fields, no protected/EXT)",
                "feature_count": 27,
                "roc_auc": round(float(roc_auc_score(y_test, op_test_probs)), 4),
                "pr_auc": round(float(average_precision_score(y_test, op_test_probs)), 4),
                "brier_score": round(float(brier_score_loss(y_test, op_test_probs)), 4),
                "recall": round(op_tp / max(op_tp + op_fn, 1), 4),
                "fpr": round(op_fp / max(op_fp + op_tn, 1), 4),
                "threshold": round(float(op_thr), 4),
            },
            {
                "variant": "Minimised (Top-9 L10 fields only)",
                "feature_count": 9,
                "selected_fields": MINIMISED_9_FIELDS,
                "roc_auc": round(float(roc_auc_score(y_test, min_test_probs)), 4),
                "pr_auc": round(float(average_precision_score(y_test, min_test_probs)), 4),
                "brier_score": round(float(brier_score_loss(y_test, min_test_probs)), 4),
                "recall": round(min_tp / max(min_tp + min_fn, 1), 4),
                "fpr": round(min_fp / max(min_fp + min_tn, 1), 4),
                "threshold": round(float(min_thr), 4),
            },
        ],
        "fairness_mitigation": {
            "method": "Kamiran-Calders (CODE_GENDER, TARGET) sample reweighting in training only (0 protected features at inference)",
            "before": {
                "roc_auc": round(float(roc_auc_score(y_test, op_test_probs)), 4),
                "pr_auc": round(float(average_precision_score(y_test, op_test_probs)), 4),
                "threshold": round(float(op_thr), 4),
                "recall": round(op_tp / max(op_tp + op_fn, 1), 4),
                **before_fair,
            },
            "after": {
                "roc_auc": round(float(roc_auc_score(y_test, fair_test_probs)), 4),
                "pr_auc": round(float(average_precision_score(y_test, fair_test_probs)), 4),
                "threshold": round(float(fair_thr), 4),
                "recall": round(fair_tp / max(fair_tp + fair_fn, 1), 4),
                **after_fair,
            },
        },
        "explanation_stability": stability,
    }
    (models_dir / "phase2_experiments.json").write_text(
        json.dumps(experiments, indent=2), encoding="utf-8"
    )
    return experiments
