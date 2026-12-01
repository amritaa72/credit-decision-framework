"""Fairness report — Stage 2 (initial).

Produces a fairness report by CODE_GENDER and age band.
Protected attributes are stored in a SEPARATE evaluation-only structure —
they are NEVER operational model inputs.

Metrics reported per group (with bootstrap CIs):
  - Sample size (n)
  - Positive rate in the data (base rate)
  - Selection rate (predicted positive rate)
  - False Positive Rate (FPR = FP / (FP + TN))
  - False Negative Rate (FNR = FN / (FN + TP))

Proxy-leakage test:
  Trains a classifier to predict CODE_GENDER and age_band from the
  OPERATIONAL features only (no protected attributes). Reports AUC.
  High AUC means the operational model can still approximately reconstruct
  the protected attribute — removing the column does not remove the proxy.

LIMITATIONS (must be stated in the report and docs):
  - Home Credit has no nationality / foreign-worker field → that dimension
    cannot be tested.
  - Bootstrap CIs may be wide for small groups. Groups with n < 100 are
    reported but flagged with a warning.
  - We DO NOT claim the model is 'fair' on the basis of any metric.
    Metric parity is a necessary but not sufficient condition.
  - Demographic parity ≠ individual fairness ≠ counterfactual fairness.
  - This is a SCREENING report, not a legal compliance assessment.
  - SCHUFA (CJEU C-634/21) and EU AI Act (credit scoring is high-risk)
    are noted in docs/design_decisions.md as REQUIRES_LEGAL_OR_ORGANISATIONAL_VALIDATION.
"""
from __future__ import annotations

import json
import warnings
from pathlib import Path
from typing import Any

import numpy as np
import pandas as pd
from sklearn.linear_model import LogisticRegression
from sklearn.metrics import roc_auc_score
from sklearn.model_selection import StratifiedShuffleSplit
from sklearn.pipeline import Pipeline
from sklearn.compose import ColumnTransformer
from sklearn.impute import SimpleImputer
from sklearn.preprocessing import StandardScaler, OneHotEncoder

SMALL_GROUP_WARNING_N = 100
BOOTSTRAP_N = 1000
RANDOM_STATE = 42


# ── Bootstrap CI ─────────────────────────────────────────────────────────────

def _bstrap_ci(values: np.ndarray, stat_fn=np.mean, ci=0.95) -> tuple[float, float]:
    rng = np.random.default_rng(RANDOM_STATE)
    boot = [stat_fn(rng.choice(values, size=len(values), replace=True)) for _ in range(BOOTSTRAP_N)]
    alpha = (1 - ci) / 2
    return float(np.quantile(boot, alpha)), float(np.quantile(boot, 1 - alpha))


# ── Per-group metrics ─────────────────────────────────────────────────────────

def _group_metrics(y_true: np.ndarray, y_prob: np.ndarray, threshold: float) -> dict:
    y_pred = (y_prob >= threshold).astype(int)
    n = len(y_true)
    n_pos = int(y_true.sum())

    tp = int(((y_pred == 1) & (y_true == 1)).sum())
    fp = int(((y_pred == 1) & (y_true == 0)).sum())
    fn = int(((y_pred == 0) & (y_true == 1)).sum())
    tn = int(((y_pred == 0) & (y_true == 0)).sum())

    sel_rate = float(y_pred.mean())
    pos_rate = float(y_true.mean())
    fpr = fp / (fp + tn) if (fp + tn) > 0 else float("nan")
    fnr = fn / (fn + tp) if (fn + tp) > 0 else float("nan")

    # Bootstrap CIs for FPR and FNR
    if (fp + tn) > 2:
        fp_arr = np.array([1] * fp + [0] * tn)
        fpr_lo, fpr_hi = _bstrap_ci(fp_arr)
    else:
        fpr_lo = fpr_hi = float("nan")

    if (fn + tp) > 2:
        fn_arr = np.array([1] * fn + [0] * tp)
        fnr_lo, fnr_hi = _bstrap_ci(fn_arr)
    else:
        fnr_lo = fnr_hi = float("nan")

    return {
        "n": n,
        "n_positive": n_pos,
        "positive_rate": round(pos_rate, 4),
        "selection_rate": round(sel_rate, 4),
        "fpr": round(fpr, 4) if not np.isnan(fpr) else None,
        "fpr_ci_95": [round(fpr_lo, 4), round(fpr_hi, 4)] if not np.isnan(fpr_lo) else None,
        "fnr": round(fnr, 4) if not np.isnan(fnr) else None,
        "fnr_ci_95": [round(fnr_lo, 4), round(fnr_hi, 4)] if not np.isnan(fnr_lo) else None,
        "small_group_warning": n < SMALL_GROUP_WARNING_N,
    }


# ── Proxy-leakage test ────────────────────────────────────────────────────────

def _proxy_leakage_test(
    X_operational: pd.DataFrame,
    protected_col: pd.Series,
    numeric_cols: list[str],
    categorical_cols: list[str],
    attribute_name: str,
) -> dict:
    """
    Train a LR classifier to predict the protected attribute from operational features only.
    Reports AUC. High AUC = operational features can approximately reconstruct the
    protected attribute = proxy leakage exists.

    Limitation: AUC > 0.5 is expected even with weak proxies in large datasets.
    The threshold for concern is not universal; we report the number and explain it.
    """
    # Encode target
    target = protected_col.copy()
    if target.dtype == object:
        vals = sorted(target.dropna().unique())
        # Binary only: map to 0/1
        if len(vals) == 2:
            target = (target == vals[1]).astype(int)
        else:
            return {
                "attribute": attribute_name,
                "note": f"Non-binary attribute ({len(vals)} values); skipped for now.",
                "auc": None,
            }

    # Drop rows where protected attribute is missing
    mask = target.notna()
    X_ = X_operational[mask].copy()
    y_ = target[mask].astype(int)

    if y_.nunique() < 2:
        return {"attribute": attribute_name, "note": "Only one class present.", "auc": None}

    # Build a simple LR pipeline
    num_cols_present = [c for c in numeric_cols if c in X_.columns]
    cat_cols_present = [c for c in categorical_cols if c in X_.columns]

    ct = ColumnTransformer([
        ("num", Pipeline([("imp", SimpleImputer(strategy="median")),
                          ("sc", StandardScaler())]), num_cols_present),
        ("cat", Pipeline([("imp", SimpleImputer(strategy="most_frequent")),
                          ("enc", OneHotEncoder(handle_unknown="ignore", sparse_output=False))]),
         cat_cols_present),
    ], remainder="drop")

    pipe = Pipeline([("prep", ct),
                     ("clf", LogisticRegression(max_iter=500, C=1.0, random_state=RANDOM_STATE))])

    # 5-fold CV
    from sklearn.model_selection import cross_val_score
    with warnings.catch_warnings():
        warnings.simplefilter("ignore")
        cv_aucs = cross_val_score(pipe, X_, y_, cv=5, scoring="roc_auc")

    return {
        "attribute": attribute_name,
        "auc_mean": round(float(cv_aucs.mean()), 4),
        "auc_std": round(float(cv_aucs.std(ddof=1)), 4),
        "auc_folds": [round(float(a), 4) for a in cv_aucs],
        "interpretation": (
            f"A classifier trained on the operational features (excluding {attribute_name}) "
            f"achieved AUC={cv_aucs.mean():.3f} at predicting {attribute_name}. "
            "AUC > 0.70 suggests meaningful proxy leakage. "
            "This does not mean the model IS discriminatory, but it means the model "
            "can approximately reconstruct the protected attribute from other features."
        ),
        "note_no_causal_claim": (
            "Proxy leakage AUC is a screening tool, not a legal compliance determination. "
            "SCHUFA (CJEU C-634/21) and the EU AI Act require organisational/legal review."
        ),
    }


# ── Main report function ──────────────────────────────────────────────────────

def generate_fairness_report(
    df_test: pd.DataFrame,
    y_true: np.ndarray,
    y_prob: np.ndarray,
    threshold: float,
    X_operational: pd.DataFrame,
    numeric_cols: list[str],
    categorical_cols: list[str],
    output_path: Path | None = None,
) -> dict:
    """
    Generate the initial fairness report.

    Args:
        df_test: The TEST slice of the original DataFrame, containing protected columns.
        y_true: True labels for the test set.
        y_prob: Predicted probabilities for the test set.
        threshold: Decision threshold.
        X_operational: Operational features (no protected attributes) for proxy leakage.
        numeric_cols, categorical_cols: Operational feature lists.
        output_path: If set, saves the report as JSON.

    Returns: report dict.
    """
    report = {
        "disclaimer": (
            "This is a PROTOTYPE SCREENING REPORT. "
            "We DO NOT claim the model is 'fair' based on these metrics. "
            "Metric parity (demographic parity, equalised odds) is a necessary "
            "but not sufficient condition for fairness. "
            "Individual fairness, counterfactual fairness, and legal compliance "
            "require additional analysis beyond this report."
        ),
        "limitations": [
            "Home Credit has no nationality/foreign-worker field → that dimension cannot be tested.",
            "Bootstrap CIs may be wide for small groups (n < 100 flagged).",
            "SCHUFA (CJEU C-634/21): automated score generation may constitute Art.22 GDPR decision-making. REQUIRES_LEGAL_OR_ORGANISATIONAL_VALIDATION.",
            "EU AI Act: credit scoring is high-risk (Annex III). REQUIRES_LEGAL_OR_ORGANISATIONAL_VALIDATION.",
            "Removing protected columns does not remove proxy discrimination.",
        ],
        "threshold": threshold,
        "n_test": int(len(y_true)),
        "overall_positive_rate": round(float(np.mean(y_true)), 4),
        "overall_selection_rate": round(float((y_prob >= threshold).mean()), 4),
    }

    # ── By CODE_GENDER ────────────────────────────────────────────────────────
    if "CODE_GENDER" in df_test.columns:
        gender_groups = {}
        for gender in df_test["CODE_GENDER"].dropna().unique():
            mask = df_test["CODE_GENDER"] == gender
            if mask.sum() == 0:
                continue
            gender_groups[str(gender)] = _group_metrics(
                y_true[mask.values], y_prob[mask.values], threshold
            )
        report["by_gender"] = {
            "attribute": "CODE_GENDER",
            "metric_explanation": {
                "positive_rate": "Rate of actual payment difficulties in this group (data property).",
                "selection_rate": "Rate of predicted payment difficulties (model output).",
                "fpr": "False Positive Rate = FP / (FP + TN). Rate at which non-defaulters are flagged.",
                "fnr": "False Negative Rate = FN / (FN + TP). Rate at which defaulters are missed.",
            },
            "groups": gender_groups,
            "selection_rate_disparity": _selection_rate_disparity(gender_groups),
        }
    else:
        report["by_gender"] = {"note": "CODE_GENDER not in test slice."}

    # ── By age band (from DAYS_BIRTH) ─────────────────────────────────────────
    if "DAYS_BIRTH" in df_test.columns:
        age_years = (-df_test["DAYS_BIRTH"] / 365.25).round(0)
        bins = [0, 25, 35, 45, 55, 65, 999]
        labels = ["<25", "25-34", "35-44", "45-54", "55-64", "65+"]
        age_band = pd.cut(age_years, bins=bins, labels=labels, right=False)
        age_groups = {}
        for band in labels:
            mask = age_band == band
            if mask.sum() == 0:
                continue
            age_groups[band] = _group_metrics(
                y_true[mask.values], y_prob[mask.values], threshold
            )
        report["by_age_band"] = {
            "attribute": "age_band (from DAYS_BIRTH)",
            "groups": age_groups,
            "selection_rate_disparity": _selection_rate_disparity(age_groups),
        }
    else:
        report["by_age_band"] = {"note": "DAYS_BIRTH not in test slice."}

    # ── Proxy leakage test ────────────────────────────────────────────────────
    proxy_results = []
    if "CODE_GENDER" in df_test.columns:
        proxy_results.append(_proxy_leakage_test(
            X_operational.iloc[: len(df_test)], df_test["CODE_GENDER"].reset_index(drop=True),
            numeric_cols, categorical_cols, "CODE_GENDER"
        ))
    if "DAYS_BIRTH" in df_test.columns:
        # Convert to binary age band: >=45 vs <45 (rough mid-split)
        age_binary = ((-df_test["DAYS_BIRTH"] / 365.25) >= 45).astype(int)
        proxy_results.append(_proxy_leakage_test(
            X_operational.iloc[: len(df_test)], age_binary.reset_index(drop=True),
            numeric_cols, categorical_cols, "age>=45 (from DAYS_BIRTH)"
        ))
    report["proxy_leakage_test"] = proxy_results

    if output_path:
        Path(output_path).parent.mkdir(parents=True, exist_ok=True)
        Path(output_path).write_text(json.dumps(report, indent=2, default=str))

    return report


def _selection_rate_disparity(groups: dict) -> dict:
    rates = {g: d["selection_rate"] for g, d in groups.items() if d.get("selection_rate") is not None}
    if len(rates) < 2:
        return {"note": "Fewer than 2 groups — disparity cannot be computed."}
    max_rate = max(rates.values())
    min_rate = min(rates.values())
    ratio = min_rate / max_rate if max_rate > 0 else float("nan")
    return {
        "max_selection_rate_group": max(rates, key=rates.get),
        "min_selection_rate_group": min(rates, key=rates.get),
        "disparate_impact_ratio": round(ratio, 4),
        "note": (
            "Disparate Impact Ratio = min_rate / max_rate. "
            "< 0.80 is a common (not universal) threshold for concern (the '80% rule'). "
            "This is a screening metric, not a legal standard."
        ),
    }
