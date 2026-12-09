"""Actionable counterfactual guidance and SHAP explanation stability metrics."""
from __future__ import annotations

from typing import Any

import numpy as np


def generate_counterfactuals(
    pipeline: Any,
    features: dict,
    *,
    threshold: float,
    baseline_probability: float | None = None,
) -> dict:
    """Evaluate realistic applicant-modifiable changes against the calibrated model.

    Only tests actionable financial/tenure levers (loan amount, income, annuity,
    employment tenure) — never protected attributes or unmodifiable history.
    """
    from ml.predict.service import _build_input_df

    base_prob = (
        float(baseline_probability)
        if baseline_probability is not None
        else float(pipeline.predict_proba(_build_input_df(features))[:, 1][0])
    )

    credit = float(features.get("AMT_CREDIT") or 0)
    income = float(features.get("AMT_INCOME_TOTAL") or 0)
    annuity = float(features.get("AMT_ANNUITY") or 0)
    days_emp = features.get("DAYS_EMPLOYED")

    candidates: list[tuple[str, dict]] = []

    if credit > 20000:
        for factor, pct in ((0.85, 15), (0.70, 30), (0.55, 45)):
            mod = dict(features)
            mod["AMT_CREDIT"] = round(credit * factor, 0)
            if annuity > 0:
                mod["AMT_ANNUITY"] = round(max(100.0, annuity * factor), 0)
            candidates.append(
                (f"Reduce requested loan amount by {pct}% (to ₹{int(mod['AMT_CREDIT']):,})", mod)
            )

    if income > 0:
        for factor, pct in ((1.20, 20), (1.40, 40), (1.60, 60)):
            mod = dict(features)
            mod["AMT_INCOME_TOTAL"] = round(income * factor, 0)
            candidates.append(
                (f"Higher verified annual income (+{pct}%, to ₹{int(mod['AMT_INCOME_TOTAL']):,})", mod)
            )

    if annuity > 2000:
        for factor, pct in ((0.85, 15), (0.70, 30)):
            mod = dict(features)
            mod["AMT_ANNUITY"] = round(annuity * factor, 0)
            candidates.append(
                (f"Extend repayment term to lower periodic payment by {pct}% (to ₹{int(mod['AMT_ANNUITY']):,})", mod)
            )

    if days_emp is not None and -1825 < float(days_emp) <= 0:
        mod = dict(features)
        mod["DAYS_EMPLOYED"] = -1825  # 5 years stable tenure
        candidates.append(("Longer continuous employment tenure (5 years vs. current)", mod))

    if credit > 20000 and income > 0:
        mod = dict(features)
        mod["AMT_CREDIT"] = round(credit * 0.75, 0)
        mod["AMT_INCOME_TOTAL"] = round(income * 1.25, 0)
        if annuity > 0:
            mod["AMT_ANNUITY"] = round(max(100.0, annuity * 0.75), 0)
        candidates.append(
            (
                f"Combined adjustment: 25% smaller loan (₹{int(mod['AMT_CREDIT']):,}) & +25% verified income",
                mod,
            )
        )

    evaluated = []
    for label, mod in candidates:
        new_prob = float(pipeline.predict_proba(_build_input_df(mod))[:, 1][0])
        delta = new_prob - base_prob
        evaluated.append({
            "scenario": label,
            "new_probability": round(new_prob, 4),
            "probability_delta": round(delta, 4),
            "crosses_below_threshold": new_prob < threshold,
        })

    # Prefer scenarios that meaningfully reduce estimated default risk
    evaluated.sort(key=lambda item: (not item["crosses_below_threshold"], item["new_probability"]))
    favorable = [e for e in evaluated if e["probability_delta"] < -0.0005][:5]

    return {
        "baseline_probability": round(base_prob, 4),
        "threshold": round(float(threshold), 4),
        "currently_flagged_high_risk": base_prob >= threshold,
        "suggestions": favorable,
        "note": (
            "Counterfactual scenarios test isolated changes against the statistical risk model. "
            "They are guidance only and do not guarantee loan approval."
        ),
    }


def compute_explanation_stability(
    pipeline: Any,
    features_list: list[dict],
    *,
    numeric_cols: list[str],
    categorical_cols: list[str],
    perturbation_pct: float = 0.02,
) -> dict:
    """Measure SHAP field-attribution stability under small +/- numeric perturbations."""
    import shap
    from ml.explain.shap_explainer import _aggregate_shap_to_fields
    from ml.predict.service import _build_input_df

    if hasattr(pipeline, "named_steps"):
        prep = pipeline.named_steps["prep"]
        model = pipeline.named_steps["model"]
    elif hasattr(pipeline, "calibrated_classifiers_") and pipeline.calibrated_classifiers_:
        inner = pipeline.calibrated_classifiers_[0].estimator
        prep = inner.named_steps["prep"]
        model = inner.named_steps["model"]
    else:
        inner = pipeline.estimator
        prep = inner.named_steps["prep"]
        model = inner.named_steps["model"]

    encoded_names = prep.get_feature_names_out().tolist()
    explainer = shap.TreeExplainer(model)
    perturb_fields = ("AMT_CREDIT", "AMT_INCOME_TOTAL", "AMT_ANNUITY", "AMT_GOODS_PRICE")

    cos_sims: list[float] = []
    top3_overlaps: list[float] = []

    for row in features_list:
        X_orig = prep.transform(_build_input_df(row))
        sv_orig = explainer(X_orig).values[0]
        agg_orig = _aggregate_shap_to_fields(sv_orig, encoded_names, numeric_cols, categorical_cols)

        perturbed = dict(row)
        for fld in perturb_fields:
            if perturbed.get(fld) is not None and float(perturbed[fld]) > 0:
                perturbed[fld] = float(perturbed[fld]) * (1.0 + perturbation_pct)
        X_pert = prep.transform(_build_input_df(perturbed))
        sv_pert = explainer(X_pert).values[0]
        agg_pert = _aggregate_shap_to_fields(sv_pert, encoded_names, numeric_cols, categorical_cols)

        keys = list(agg_orig.keys())
        v1 = np.array([agg_orig[k] for k in keys], dtype=float)
        v2 = np.array([agg_pert[k] for k in keys], dtype=float)
        denom = float(np.linalg.norm(v1) * np.linalg.norm(v2))
        cos_sim = float(np.dot(v1, v2) / denom) if denom > 1e-12 else 1.0
        cos_sims.append(cos_sim)

        top_orig = {k for k, _ in sorted(agg_orig.items(), key=lambda x: abs(x[1]), reverse=True)[:3]}
        top_pert = {k for k, _ in sorted(agg_pert.items(), key=lambda x: abs(x[1]), reverse=True)[:3]}
        top3_overlaps.append(len(top_orig & top_pert) / 3.0)

    return {
        "n_samples": len(features_list),
        "perturbation_pct": perturbation_pct,
        "mean_cosine_similarity": round(float(np.mean(cos_sims)), 4) if cos_sims else None,
        "min_cosine_similarity": round(float(np.min(cos_sims)), 4) if cos_sims else None,
        "mean_top3_rank_overlap": round(float(np.mean(top3_overlaps)), 4) if top3_overlaps else None,
    }
