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
from sklearn.ensemble import HistGradientBoostingClassifier, RandomForestClassifier
from sklearn.impute import SimpleImputer
from sklearn.linear_model import LogisticRegression
from sklearn.metrics import (
    accuracy_score,
    average_precision_score,
    brier_score_loss,
    f1_score,
    precision_score,
    recall_score,
    roc_auc_score,
)
from sklearn.model_selection import StratifiedShuffleSplit
from sklearn.pipeline import Pipeline
from sklearn.preprocessing import OneHotEncoder, StandardScaler
from sklearn.tree import DecisionTreeClassifier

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

    # 3b. 4-Model Comparison (LogisticRegression, DecisionTree, RandomForest, HistGradientBoosting)
    def _eval_model(name: str, probs: np.ndarray, thr: float, feat_count: int) -> dict[str, Any]:
        yp = (probs >= thr).astype(int)
        return {
            "model": name,
            "feature_count": feat_count,
            "accuracy": round(float(accuracy_score(y_test, yp)), 4),
            "precision": round(float(precision_score(y_test, yp, zero_division=0)), 4),
            "recall": round(float(recall_score(y_test, yp, zero_division=0)), 4),
            "f1": round(float(f1_score(y_test, yp, zero_division=0)), 4),
            "roc_auc": round(float(roc_auc_score(y_test, probs)), 4),
            "pr_auc": round(float(average_precision_score(y_test, probs)), 4),
            "brier_score": round(float(brier_score_loss(y_test, probs)), 4),
            "threshold": round(float(thr), 4),
            "tp": int(((yp == 1) & (y_test == 1)).sum()),
            "fp": int(((yp == 1) & (y_test == 0)).sum()),
            "fn": int(((yp == 0) & (y_test == 1)).sum()),
            "tn": int(((yp == 0) & (y_test == 0)).sum()),
        }

    def _make_num_scaled_preprocessor(num_cols: list[str], cat_cols: list[str]) -> ColumnTransformer:
        return ColumnTransformer(
            transformers=[
                ("num", Pipeline([("impute", SimpleImputer(strategy="median")), ("scale", StandardScaler())]), num_cols),
                ("cat", Pipeline([("impute", SimpleImputer(strategy="constant", fill_value="Missing")), ("encode", OneHotEncoder(handle_unknown="ignore", sparse_output=False))]), cat_cols),
            ],
            remainder="drop",
        )

    lr_pipe = Pipeline([
        ("prep", _make_num_scaled_preprocessor(NUMERIC_COLS, CATEGORICAL_COLS)),
        ("model", LogisticRegression(max_iter=400, class_weight="balanced", random_state=42)),
    ])
    lr_pipe.fit(X_train[NUMERIC_COLS + CATEGORICAL_COLS], y_train)
    lr_cal = CalibratedClassifierCV(lr_pipe, method="isotonic", cv="prefit")
    lr_cal.fit(X_val[NUMERIC_COLS + CATEGORICAL_COLS], y_val)
    lr_thr = _cost_sensitive_threshold(y_val, lr_cal.predict_proba(X_val[NUMERIC_COLS + CATEGORICAL_COLS])[:, 1])
    lr_probs = lr_cal.predict_proba(X_test[NUMERIC_COLS + CATEGORICAL_COLS])[:, 1]

    dt_pipe = Pipeline([
        ("prep", _make_preprocessor(NUMERIC_COLS, CATEGORICAL_COLS)),
        ("model", DecisionTreeClassifier(max_depth=6, min_samples_leaf=100, class_weight="balanced", random_state=42)),
    ])
    dt_pipe.fit(X_train[NUMERIC_COLS + CATEGORICAL_COLS], y_train)
    dt_cal = CalibratedClassifierCV(dt_pipe, method="isotonic", cv="prefit")
    dt_cal.fit(X_val[NUMERIC_COLS + CATEGORICAL_COLS], y_val)
    dt_thr = _cost_sensitive_threshold(y_val, dt_cal.predict_proba(X_val[NUMERIC_COLS + CATEGORICAL_COLS])[:, 1])
    dt_probs = dt_cal.predict_proba(X_test[NUMERIC_COLS + CATEGORICAL_COLS])[:, 1]

    rf_pipe = Pipeline([
        ("prep", _make_preprocessor(NUMERIC_COLS, CATEGORICAL_COLS)),
        ("model", RandomForestClassifier(n_estimators=60, max_depth=8, min_samples_leaf=50, n_jobs=-1, class_weight="balanced", random_state=42)),
    ])
    rf_pipe.fit(X_train[NUMERIC_COLS + CATEGORICAL_COLS], y_train)
    rf_cal = CalibratedClassifierCV(rf_pipe, method="isotonic", cv="prefit")
    rf_cal.fit(X_val[NUMERIC_COLS + CATEGORICAL_COLS], y_val)
    rf_thr = _cost_sensitive_threshold(y_val, rf_cal.predict_proba(X_val[NUMERIC_COLS + CATEGORICAL_COLS])[:, 1])
    rf_probs = rf_cal.predict_proba(X_test[NUMERIC_COLS + CATEGORICAL_COLS])[:, 1]

    model_comparison_4 = [
        _eval_model("LogisticRegression (Calibrated)", lr_probs, lr_thr, len(NUMERIC_COLS) + len(CATEGORICAL_COLS)),
        _eval_model("DecisionTree (Calibrated)", dt_probs, dt_thr, len(NUMERIC_COLS) + len(CATEGORICAL_COLS)),
        _eval_model("RandomForest (Calibrated)", rf_probs, rf_thr, len(NUMERIC_COLS) + len(CATEGORICAL_COLS)),
        _eval_model("HistGradientBoosting (Selected Operational)", op_test_probs, op_thr, len(NUMERIC_COLS) + len(CATEGORICAL_COLS)),
    ]

    # 3c. Proxy Ablation Investigation (Original vs Without Location vs Without Employment vs Minimised)
    loc_drop = {"REGION_RATING_CLIENT", "REG_CITY_NOT_WORK_CITY", "LIVE_CITY_NOT_WORK_CITY"}
    emp_drop = {"DAYS_EMPLOYED", "OCCUPATION_TYPE", "ORGANIZATION_TYPE"}

    def _ablate(label: str, drop_set: set[str], probs_override: np.ndarray | None = None, thr_override: float | None = None):
        nc = [c for c in NUMERIC_COLS if c not in drop_set]
        cc = [c for c in CATEGORICAL_COLS if c not in drop_set]
        if probs_override is not None and thr_override is not None:
            pr, th = probs_override, thr_override
        else:
            p, th = _fit_calibrated_hgbt(X_train, y_train, X_val, y_val, nc, cc)
            pr = p.predict_proba(X_test[nc + cc])[:, 1]
        gf = _gender_fairness_metrics(X_test["CODE_GENDER"], y_test, pr, th)
        return {
            "experiment": label,
            "feature_count": len(nc) + len(cc),
            "roc_auc": round(float(roc_auc_score(y_test, pr)), 4),
            "pr_auc": round(float(average_precision_score(y_test, pr)), 4),
            "disparate_impact_M_F": gf["disparate_impact_M_F"],
            "fpr_gap": gf["fpr_gap"],
        }

    proxy_ablation = [
        _ablate("Original Operational Model (27 fields)", set(), op_test_probs, op_thr),
        _ablate("Without Location Features", loc_drop),
        _ablate("Without Employment Features", emp_drop),
        {
            "experiment": "Minimised Feature Set (Top-9 L10)",
            "feature_count": len(MINIMISED_9_FIELDS),
            "roc_auc": round(float(roc_auc_score(y_test, min_test_probs)), 4),
            "pr_auc": round(float(average_precision_score(y_test, min_test_probs)), 4),
            **_gender_fairness_metrics(X_test["CODE_GENDER"], y_test, min_test_probs, min_thr),
        },
    ]

    # 3d. Global Feature Importance (tree-level aggregated from operational RandomForest / HGBT)
    rf_enc_names = rf_pipe.named_steps["prep"].get_feature_names_out().tolist()
    rf_imps = rf_pipe.named_steps["model"].feature_importances_
    agg_imp: dict[str, float] = {c: 0.0 for c in NUMERIC_COLS + CATEGORICAL_COLS}
    for fname, imp in zip(rf_enc_names, rf_imps):
        clean_name = fname.split("__", 1)[-1]
        matched = False
        for col in NUMERIC_COLS:
            if clean_name == col:
                agg_imp[col] += float(imp)
                matched = True
                break
        if not matched:
            for col in CATEGORICAL_COLS:
                if clean_name.startswith(f"{col}_") or clean_name == col:
                    agg_imp[col] += float(imp)
                    break
    global_importance = [
        {"field": k, "importance": round(v, 4)}
        for k, v in sorted(agg_imp.items(), key=lambda x: x[1], reverse=True)[:12]
    ]

    # 3e. Simulated chronological batches (Month 1-4) for continuous monitoring chart (L13)
    from ml.monitoring.drift import apply_simulated_drift, compute_psi
    m1_rows = X_val[NUMERIC_COLS + CATEGORICAL_COLS].iloc[:300]
    m2_rows = X_val[NUMERIC_COLS + CATEGORICAL_COLS].iloc[300:600]
    m3_dicts = apply_simulated_drift(
        [{k: (None if pd.isna(v) else v) for k, v in r.to_dict().items()} for _, r in m1_rows.iterrows()],
        scenario="income_drop",
    )
    m4_dicts = apply_simulated_drift(
        [{k: (None if pd.isna(v) else v) for k, v in r.to_dict().items()} for _, r in m1_rows.iterrows()],
        scenario="macro_stress",
    )
    m1_scores = op_pipe.predict_proba(m1_rows)[:, 1]
    m2_scores = op_pipe.predict_proba(m2_rows)[:, 1]
    m3_scores = op_pipe.predict_proba(pd.DataFrame(m3_dicts)[NUMERIC_COLS + CATEGORICAL_COLS])[:, 1]
    m4_scores = op_pipe.predict_proba(pd.DataFrame(m4_dicts)[NUMERIC_COLS + CATEGORICAL_COLS])[:, 1]
    base_credit = m1_rows["AMT_CREDIT"].to_numpy(dtype=float)

    chronological_batches = [
        {
            "window": "Month 1 (Baseline)",
            "simulated": True,
            "score_psi": 0.0,
            "credit_psi": 0.0,
            "mean_risk_pct": round(float(m1_scores.mean() * 100), 2),
            "status": "OK",
        },
        {
            "window": "Month 2 (Normal Batch)",
            "simulated": True,
            "score_psi": compute_psi(m1_scores, m2_scores),
            "credit_psi": compute_psi(base_credit, m2_rows["AMT_CREDIT"].to_numpy(dtype=float)),
            "mean_risk_pct": round(float(m2_scores.mean() * 100), 2),
            "status": "OK",
        },
        {
            "window": "Month 3 (Income Shock)",
            "simulated": True,
            "score_psi": compute_psi(m1_scores, m3_scores),
            "credit_psi": compute_psi(base_credit, np.array([d["AMT_CREDIT"] for d in m3_dicts], dtype=float)),
            "mean_risk_pct": round(float(m3_scores.mean() * 100), 2),
            "status": "ALERT",
        },
        {
            "window": "Month 4 (Macro Stress)",
            "simulated": True,
            "score_psi": compute_psi(m1_scores, m4_scores),
            "credit_psi": compute_psi(base_credit, np.array([d["AMT_CREDIT"] for d in m4_dicts], dtype=float)),
            "mean_risk_pct": round(float(m4_scores.mean() * 100), 2),
            "status": "ALERT",
        },
    ]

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
        "model_comparison_4": model_comparison_4,
        "proxy_ablation": proxy_ablation,
        "global_feature_importance": global_importance,
        "chronological_batches_simulated": chronological_batches,
        "explanation_stability": stability,
    }
    (models_dir / "phase2_experiments.json").write_text(
        json.dumps(experiments, indent=2), encoding="utf-8"
    )
    return experiments
