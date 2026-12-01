"""SHAP explanation service — Stage 2.

Design:
  - SHAP computed on the ENCODED features (after the sklearn preprocessor).
  - Contributions are AGGREGATED back to original input fields (sum of one-hot
    contributions for each categorical → one number per original field).
  - Units: log-odds (the model's internal space for LR; tree explainer for HGBT).
  - Additivity verified: |sum(shap_values) + base_value - log_odds(prediction)| < 1e-3.
    If the check fails, the explanation is flagged as failed and the application
    is routed to PENDING_MANUAL_ASSESSMENT.
  - Applicant-facing text is generated from actual attributions and actual values
    via versioned templates. Never contains raw SHAP plots.
  - If SHAP itself fails: store a failure record, do NOT invent text.

Limitations:
  - SHAP explanations for HistGradientBoosting use the TreeExplainer; for
    LogisticRegression the LinearExplainer is used. Both require the SHAP
    background sample stored with the model.
  - Log-odds space is used for additivity; probability space is shown to applicants
    with an explicit note that it is a model estimate, not certainty.
  - Causation is NOT implied. The text explicitly says "associated with" not "causes".
"""
from __future__ import annotations

import json
import traceback
import uuid
from pathlib import Path
from typing import Any

import numpy as np
import pandas as pd
from sqlalchemy import text
from sqlalchemy.orm import Session

TEMPLATE_VERSION = "hc-explain-v1"
ADDITIVITY_TOLERANCE = 1e-3   # |sum(shap) + base - prediction_log_odds| threshold


# ── Template text generation ──────────────────────────────────────────────────

_FIELD_LABELS = {
    "AMT_CREDIT": "loan amount",
    "AMT_INCOME_TOTAL": "declared income",
    "AMT_ANNUITY": "monthly payment",
    "AMT_GOODS_PRICE": "goods price",
    "CREDIT_INCOME_RATIO": "credit-to-income ratio",
    "ANNUITY_INCOME_RATIO": "payment-to-income ratio",
    "CREDIT_GOODS_RATIO": "credit-to-goods ratio",
    "CNT_CHILDREN": "number of children",
    "CNT_FAM_MEMBERS": "family members",
    "DAYS_EMPLOYED": "employment duration",
    "DAYS_ID_PUBLISH": "identity document age",
    "FLAG_WORK_PHONE": "work phone provided",
    "FLAG_PHONE": "home phone provided",
    "FLAG_EMAIL": "email provided",
    "REGION_RATING_CLIENT": "region rating",
    "REG_CITY_NOT_WORK_CITY": "registration vs work city mismatch",
    "LIVE_CITY_NOT_WORK_CITY": "living vs work city mismatch",
    "OWN_CAR_AGE": "car age",
    "NAME_CONTRACT_TYPE": "loan type",
    "FLAG_OWN_CAR": "owns car",
    "FLAG_OWN_REALTY": "owns property",
    "NAME_INCOME_TYPE": "income type",
    "NAME_EDUCATION_TYPE": "education level",
    "NAME_FAMILY_STATUS": "family status",
    "NAME_HOUSING_TYPE": "housing situation",
    "OCCUPATION_TYPE": "occupation",
    "ORGANIZATION_TYPE": "employer type",
}


def _make_applicant_text(top_factors: list[dict], probability: float) -> str:
    """
    Generate applicant-facing explanation text from actual attributions.
    Uses template version hc-explain-v1.

    Rules:
      - Shows top 3 positive factors (associated with LOWER risk)
        and top 3 negative factors (associated with HIGHER risk).
      - Explicitly states this is a model estimate, not certainty.
      - Explains how to request correction and human review.
      - Never mentions raw SHAP values or model internals.
      - Never implies causation.
    """
    risk_pct = round(probability * 100, 1)

    higher = sorted([f for f in top_factors if f["direction"] == "higher_risk"],
                    key=lambda x: abs(x["shap"]), reverse=True)[:3]
    lower = sorted([f for f in top_factors if f["direction"] == "lower_risk"],
                   key=lambda x: abs(x["shap"]), reverse=True)[:3]

    lines = [
        f"PROTOTYPE RISK ESTIMATE (not a lending decision)",
        f"",
        f"The model assigned an estimated payment-difficulty probability of {risk_pct}%.",
        f"This is a statistical estimate based on historical patterns in the data,",
        f"not a certainty or a prediction of your individual future behaviour.",
        f"",
    ]

    if higher:
        lines.append("Factors associated with HIGHER risk in your application:")
        for f in higher:
            label = _FIELD_LABELS.get(f["field"], f["field"])
            lines.append(f"  - Your {label} (value: {f['value']}) was associated with higher estimated risk.")
        lines.append("")

    if lower:
        lines.append("Factors associated with LOWER risk in your application:")
        for f in lower:
            label = _FIELD_LABELS.get(f["field"], f["field"])
            lines.append(f"  - Your {label} (value: {f['value']}) was associated with lower estimated risk.")
        lines.append("")

    lines += [
        "What this means:",
        "  - This estimate was produced by an automated model and must be reviewed by a human officer.",
        "  - You have the right to request human review of this assessment.",
        "  - If any information is incorrect, you can request a correction.",
        "  - To request a review or correction, contact us and quote your application reference number.",
        "",
        f"Template version: {TEMPLATE_VERSION}",
    ]
    return "\n".join(lines)


# ── Aggregation ───────────────────────────────────────────────────────────────

def _aggregate_shap_to_fields(
    shap_values: np.ndarray,
    feature_names_encoded: list[str],
    numeric_cols: list[str],
    categorical_cols: list[str],
) -> dict[str, float]:
    """
    Aggregate SHAP values from encoded space (after OneHotEncoder) back to
    original field names. Each one-hot dummy's contribution is summed under
    the corresponding original field.
    """
    result = {}

    # Numeric columns come first in ColumnTransformer output
    n_numeric = len(numeric_cols)
    for i, col in enumerate(numeric_cols):
        result[col] = float(shap_values[i])

    # Categorical columns: scan encoded feature names for the prefix
    for col in categorical_cols:
        total = 0.0
        for j, fname in enumerate(feature_names_encoded[n_numeric:], start=n_numeric):
            if fname.startswith(f"{col}_") or fname == col:
                total += float(shap_values[j])
        result[col] = total

    return result


# ── Main explain function ─────────────────────────────────────────────────────

def explain_prediction(
    db: Session,
    *,
    prediction_id: str,
    application_id: str,
    data_version_id: str,
    model_release_id: str,
    pipeline: Any,
    shap_background_path: str | None,
    features: dict,
    probability: float,
    numeric_cols: list[str],
    categorical_cols: list[str],
) -> dict:
    """
    Compute SHAP explanation for one prediction and write to the explanations table.

    Returns the explanation record dict. If anything fails, writes a failure record
    and returns it (explanation_ok=False). Never invents text on failure.

    The caller must check explanation_ok and route to PENDING_MANUAL_ASSESSMENT if False.
    """
    explanation_id = str(uuid.uuid4())
    failure_reason = None
    shap_values_dict = None
    base_value = None
    additivity_error = None
    applicant_text = None
    explanation_ok = False

    try:
        import shap

        # Get the fitted preprocessor and model from the pipeline
        # (CalibratedClassifierCV wraps the fitted base pipeline)
        if hasattr(pipeline, "named_steps"):
            inner_pipe = pipeline
            prep = pipeline.named_steps["prep"]
            model = pipeline.named_steps["model"]
        elif hasattr(pipeline, "calibrated_classifiers_") and pipeline.calibrated_classifiers_:
            inner_pipe = pipeline.calibrated_classifiers_[0].estimator
            prep = inner_pipe.named_steps["prep"]
            model = inner_pipe.named_steps["model"]
        else:
            inner_pipe = pipeline.estimator
            prep = inner_pipe.named_steps["prep"]
            model = inner_pipe.named_steps["model"]

        # Build input and transform
        from ml.predict.service import _build_input_df
        X_input = _build_input_df(features)
        X_transformed = prep.transform(X_input)

        # Uncalibrated probability from inner estimator (SHAP explains base model log-odds)
        try:
            expected_prob = float(inner_pipe.predict_proba(X_input)[:, 1][0])
        except Exception:
            expected_prob = probability

        # Get encoded feature names
        try:
            encoded_names = prep.get_feature_names_out().tolist()
        except Exception:
            # Fallback: numeric first, then categorical
            n_num = len(numeric_cols)
            cat_enc = prep.named_transformers_["cat"].named_steps["encode"]
            cat_names = cat_enc.get_feature_names_out(categorical_cols).tolist()
            encoded_names = numeric_cols + cat_names

        # Load background sample (resolve relative to repo root if needed)
        bg = X_transformed
        if shap_background_path:
            bg_path = Path(shap_background_path)
            if not bg_path.is_absolute() and not bg_path.exists():
                bg_path = Path(__file__).resolve().parents[2] / bg_path
            if bg_path.exists():
                bg = np.load(bg_path)

        # Choose explainer type
        model_class = type(model).__name__
        if "LogisticRegression" in model_class:
            explainer = shap.LinearExplainer(model, bg, feature_perturbation="interventional")
        else:
            # Tree-based (tree_path_dependent preserves exact HGBT additivity)
            explainer = shap.TreeExplainer(model)

        shap_result = explainer(X_transformed)
        sv = shap_result.values[0]  # shape: (n_features,)
        base_val = float(shap_result.base_values[0])

        # Additivity check: sum(shap) + base ≈ log_odds(uncalibrated_prediction)
        import scipy.special
        clipped_prob = float(np.clip(expected_prob, 1e-12, 1.0 - 1e-12))
        log_odds_pred = float(scipy.special.logit(clipped_prob))
        sum_shap_base = float(np.sum(sv)) + base_val
        additivity_err = abs(sum_shap_base - log_odds_pred)

        if additivity_err > ADDITIVITY_TOLERANCE:
            failure_reason = (
                f"SHAP additivity check failed: "
                f"|sum(shap) + base - log_odds(pred)| = {additivity_err:.6f} "
                f"> tolerance {ADDITIVITY_TOLERANCE}. "
                "Explanation is not reliable. Routing to manual assessment."
            )
            explanation_ok = False
        else:
            # Aggregate to original fields
            shap_values_dict = _aggregate_shap_to_fields(sv, encoded_names, numeric_cols, categorical_cols)
            base_value = base_val
            additivity_error = float(additivity_err)

            # Build top-factors list for applicant text
            top_factors = []
            for field, shap_val in shap_values_dict.items():
                direction = "higher_risk" if shap_val > 0 else "lower_risk"
                top_factors.append({
                    "field": field,
                    "shap": float(shap_val),
                    "direction": direction,
                    "value": str(features.get(field, "N/A")),
                })

            applicant_text = _make_applicant_text(top_factors, probability)
            explanation_ok = True

    except Exception as e:
        failure_reason = (
            f"SHAP explanation failed with {type(e).__name__}: {str(e)[:200]}. "
            "No explanation text was generated. Application must be routed to manual assessment."
        )
        explanation_ok = False

    # ── Write explanation record (always, even on failure) ─────────────────────
    db.execute(text("""
        INSERT INTO explanations (
            id, prediction_id, application_id, data_version_id, model_release_id,
            shap_values, base_value, additivity_error,
            explanation_ok, failure_reason, applicant_text, template_version
        ) VALUES (
            :id, :pred, :app, :dv, :rel,
            CAST(:shap AS jsonb), :base, :add_err,
            :ok, :fail, :text, :tver
        )
    """), {
        "id": explanation_id,
        "pred": prediction_id,
        "app": application_id,
        "dv": data_version_id,
        "rel": model_release_id,
        "shap": json.dumps(shap_values_dict) if shap_values_dict else None,
        "base": base_value,
        "add_err": additivity_error,
        "ok": explanation_ok,
        "fail": failure_reason,
        "text": applicant_text,
        "tver": TEMPLATE_VERSION,
    })

    return {
        "explanation_id": explanation_id,
        "explanation_ok": explanation_ok,
        "failure_reason": failure_reason,
        "shap_values": shap_values_dict,
        "base_value": base_value,
        "additivity_error": additivity_error,
        "applicant_text": applicant_text,
        "template_version": TEMPLATE_VERSION,
    }
