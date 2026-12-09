"""Population Stability Index (PSI), KS drift detection, and simulated drift scenarios."""
from __future__ import annotations

from typing import Any

import numpy as np
from scipy.stats import ks_2samp

MONITORED_NUMERIC_FEATURES = [
    "AMT_CREDIT",
    "AMT_INCOME_TOTAL",
    "AMT_ANNUITY",
    "AMT_GOODS_PRICE",
    "CREDIT_INCOME_RATIO",
    "ANNUITY_INCOME_RATIO",
    "DAYS_EMPLOYED",
    "REGION_RATING_CLIENT",
]

PSI_WARN_THRESHOLD = 0.10
PSI_ALERT_THRESHOLD = 0.25
KS_P_ALERT_THRESHOLD = 0.05


def compute_psi(baseline: np.ndarray, current: np.ndarray, bins: int = 10) -> float:
    """Compute Population Stability Index between two numeric arrays."""
    b = baseline[np.isfinite(baseline)]
    c = current[np.isfinite(current)]
    if len(b) < 2 or len(c) < 2:
        return 0.0

    quantiles = np.linspace(0, 100, bins + 1)
    edges = np.unique(np.percentile(b, quantiles))
    if len(edges) < 3:
        return 0.0
    edges[0] = -np.inf
    edges[-1] = np.inf

    b_counts, _ = np.histogram(b, bins=edges)
    c_counts, _ = np.histogram(c, bins=edges)

    eps = 1e-4
    b_pct = np.clip(b_counts / max(len(b), 1), eps, None)
    c_pct = np.clip(c_counts / max(len(c), 1), eps, None)
    b_pct = b_pct / b_pct.sum()
    c_pct = c_pct / c_pct.sum()

    psi = float(np.sum((c_pct - b_pct) * np.log(c_pct / b_pct)))
    return round(max(psi, 0.0), 4)


def _alert_level(psi: float, ks_p: float) -> str:
    if psi >= PSI_ALERT_THRESHOLD or ks_p < KS_P_ALERT_THRESHOLD:
        return "ALERT"
    if psi >= PSI_WARN_THRESHOLD:
        return "WARN"
    return "OK"


def evaluate_drift(
    baseline_rows: list[dict[str, Any]],
    current_rows: list[dict[str, Any]],
    *,
    baseline_scores: list[float] | None = None,
    current_scores: list[float] | None = None,
    simulated: bool = False,
    scenario: str | None = None,
) -> dict[str, Any]:
    """Compare baseline vs. current feature & score distributions with PSI and KS tests."""
    from ml.features.derived import compute_derived, preprocess_days_employed

    def _enrich(rows: list[dict[str, Any]]) -> list[dict[str, Any]]:
        out = []
        for r in rows:
            d = dict(r)
            if "DAYS_EMPLOYED" in d:
                d["DAYS_EMPLOYED"] = preprocess_days_employed(d["DAYS_EMPLOYED"])
            out.append(compute_derived(d))
        return out

    base_enriched = _enrich(baseline_rows)
    curr_enriched = _enrich(current_rows)

    features_report = []
    alerts = []

    for feat in MONITORED_NUMERIC_FEATURES:
        b_vals = np.array(
            [float(r[feat]) for r in base_enriched if r.get(feat) is not None],
            dtype=float,
        )
        c_vals = np.array(
            [float(r[feat]) for r in curr_enriched if r.get(feat) is not None],
            dtype=float,
        )
        if len(b_vals) < 3 or len(c_vals) < 3:
            features_report.append({
                "feature": feat,
                "n_baseline": int(len(b_vals)),
                "n_current": int(len(c_vals)),
                "baseline_mean": round(float(np.mean(b_vals)), 3) if len(b_vals) else None,
                "current_mean": round(float(np.mean(c_vals)), 3) if len(c_vals) else None,
                "psi": 0.0,
                "ks_stat": 0.0,
                "ks_p_value": 1.0,
                "status": "INSUFFICIENT_DATA",
            })
            continue

        psi = compute_psi(b_vals, c_vals)
        ks_res = ks_2samp(b_vals, c_vals)
        ks_stat = round(float(ks_res.statistic), 4)
        ks_p = round(float(ks_res.pvalue), 6)
        status = _alert_level(psi, ks_p)
        row = {
            "feature": feat,
            "n_baseline": int(len(b_vals)),
            "n_current": int(len(c_vals)),
            "baseline_mean": round(float(np.mean(b_vals)), 3),
            "current_mean": round(float(np.mean(c_vals)), 3),
            "psi": psi,
            "ks_stat": ks_stat,
            "ks_p_value": ks_p,
            "status": status,
        }
        features_report.append(row)
        if status in ("WARN", "ALERT"):
            alerts.append({
                "severity": status,
                "metric": feat,
                "message": (
                    f"{feat} distribution shift detected "
                    f"(PSI={psi:.3f}, KS p={ks_p:.4f}; baseline mean={row['baseline_mean']}, current={row['current_mean']})."
                ),
            })

    score_drift = None
    if baseline_scores and current_scores and len(baseline_scores) >= 3 and len(current_scores) >= 3:
        bs = np.array(baseline_scores, dtype=float)
        cs = np.array(current_scores, dtype=float)
        s_psi = compute_psi(bs, cs)
        s_ks = ks_2samp(bs, cs)
        s_status = _alert_level(s_psi, float(s_ks.pvalue))
        score_drift = {
            "n_baseline": len(baseline_scores),
            "n_current": len(current_scores),
            "baseline_mean": round(float(np.mean(bs)), 4),
            "current_mean": round(float(np.mean(cs)), 4),
            "psi": s_psi,
            "ks_stat": round(float(s_ks.statistic), 4),
            "ks_p_value": round(float(s_ks.pvalue), 6),
            "status": s_status,
        }
        if s_status in ("WARN", "ALERT"):
            alerts.append({
                "severity": s_status,
                "metric": "PREDICTION_SCORE",
                "message": (
                    f"Model risk score shift detected "
                    f"(PSI={s_psi:.3f}, mean {score_drift['baseline_mean']:.3f} -> {score_drift['current_mean']:.3f})."
                ),
            })

    return {
        "simulated": simulated,
        "scenario": scenario,
        "thresholds": {
            "psi_warn": PSI_WARN_THRESHOLD,
            "psi_alert": PSI_ALERT_THRESHOLD,
            "ks_p_alert": KS_P_ALERT_THRESHOLD,
        },
        "overall_status": (
            "ALERT"
            if any(a["severity"] == "ALERT" for a in alerts)
            else ("WARN" if alerts else "OK")
        ),
        "n_baseline_rows": len(baseline_rows),
        "n_current_rows": len(current_rows),
        "features": features_report,
        "score_drift": score_drift,
        "alerts": alerts,
    }


def apply_simulated_drift(rows: list[dict[str, Any]], scenario: str = "macro_stress") -> list[dict[str, Any]]:
    """Create a controlled covariate-shifted copy of baseline applications (labeled SIMULATED)."""
    shifted = []
    for idx, r in enumerate(rows):
        d = dict(r)
        if scenario == "income_drop":
            if d.get("AMT_INCOME_TOTAL"):
                d["AMT_INCOME_TOTAL"] = round(float(d["AMT_INCOME_TOTAL"]) * 0.60, 2)
            if d.get("AMT_CREDIT"):
                d["AMT_CREDIT"] = round(float(d["AMT_CREDIT"]) * 1.45, 2)
            d["REGION_RATING_CLIENT"] = 3
        else:  # macro_stress default
            if d.get("AMT_CREDIT"):
                d["AMT_CREDIT"] = round(float(d["AMT_CREDIT"]) * 1.75, 2)
            if d.get("AMT_ANNUITY"):
                d["AMT_ANNUITY"] = round(float(d["AMT_ANNUITY"]) * 1.45, 2)
            if d.get("AMT_INCOME_TOTAL"):
                d["AMT_INCOME_TOTAL"] = round(float(d["AMT_INCOME_TOTAL"]) * 0.72, 2)
            d["DAYS_EMPLOYED"] = -180 if idx % 2 == 0 else 0
            d["REGION_RATING_CLIENT"] = 3
        shifted.append(d)
    return shifted
