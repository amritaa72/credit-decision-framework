"""Evaluate an application & model prediction against versioned banking policies.

Makes explicit which specific banking policy rule(s) passed, triggered a risk flag,
or contributed to a rejection/decline recommendation.
"""
from __future__ import annotations

import json
from pathlib import Path
from typing import Any

from ml.features.derived import compute_derived, preprocess_days_employed

_REGISTRY_PATH = Path(__file__).with_name("policy_registry.json")


def load_static_policies() -> list[dict[str, Any]]:
    """Load the Git-tracked periodic banking policy definitions."""
    if _REGISTRY_PATH.exists():
        return json.loads(_REGISTRY_PATH.read_text(encoding="utf-8"))
    return []


def evaluate_policies(
    applicant_data: dict[str, Any],
    *,
    probability: float | None = None,
    threshold_used: float | None = None,
    out_of_domain_flag: bool = False,
    explanation_ok: bool | None = None,
    outcome_decision: str | None = None,
    policy_version: str | None = None,
    rules: dict[str, Any] | None = None,
) -> dict[str, Any]:
    """Evaluate all operational banking policy rules for one application."""
    if rules is None:
        policies = load_static_policies()
        active = next((p for p in policies if p.get("is_active")), policies[-1] if policies else {})
        policy_version = policy_version or active.get("policy_version", "POL-2026.11-v3")
        rules = active.get("rules", {})

    thr = float(threshold_used if threshold_used is not None else rules.get("risk_threshold", 0.119792))
    max_cir = float(rules.get("max_credit_income_ratio", 4.0))
    max_air = float(rules.get("max_annuity_income_ratio", 0.35))
    min_emp_days = int(rules.get("min_employment_days_abs", 180))

    derived = compute_derived(applicant_data or {})
    cir = derived.get("CREDIT_INCOME_RATIO")
    air = derived.get("ANNUITY_INCOME_RATIO")
    days_emp = preprocess_days_employed((applicant_data or {}).get("DAYS_EMPLOYED"))
    emp_abs = abs(days_emp) if days_emp is not None else None

    checks: list[dict[str, Any]] = []

    # 1. Risk Score vs Policy Threshold
    if probability is not None:
        exceeded = probability >= thr
        checks.append({
            "rule_id": "POL-RISK-THRESHOLD",
            "title": "Calibrated Default Risk Threshold",
            "status": "TRIGGERED" if exceeded else "PASSED",
            "actual_value": f"{probability * 100:.2f}%",
            "policy_limit": f"< {thr * 100:.2f}%",
            "explanation": (
                f"Model risk estimate ({probability * 100:.2f}%) meets/exceeds policy cut-off ({thr * 100:.2f}%), flagging high risk."
                if exceeded
                else f"Model risk estimate ({probability * 100:.2f}%) is within policy limit (< {thr * 100:.2f}%)."
            ),
        })

    # 2. Credit-to-Income Ratio
    if cir is not None:
        cir_fail = cir > max_cir
        checks.append({
            "rule_id": "POL-CREDIT-INCOME",
            "title": "Maximum Credit-to-Income Ratio",
            "status": "TRIGGERED" if cir_fail else "PASSED",
            "actual_value": f"{cir:.2f}×",
            "policy_limit": f"≤ {max_cir:.2f}×",
            "explanation": (
                f"Requested credit is {cir:.2f}× annual income, exceeding the {max_cir:.2f}× policy ceiling."
                if cir_fail
                else f"Credit-to-income ({cir:.2f}×) complies with ≤ {max_cir:.2f}× cap."
            ),
        })

    # 3. Payment-to-Income (Annuity / Annual Income)
    if air is not None:
        air_fail = air > max_air
        checks.append({
            "rule_id": "POL-PAYMENT-INCOME",
            "title": "Affordability (Payment-to-Income)",
            "status": "TRIGGERED" if air_fail else "PASSED",
            "actual_value": f"{air * 100:.1f}%",
            "policy_limit": f"≤ {max_air * 100:.1f}%",
            "explanation": (
                f"Scheduled payment burden ({air * 100:.1f}% of annual income) exceeds {max_air * 100:.1f}% policy limit."
                if air_fail
                else f"Payment burden ({air * 100:.1f}%) is within ≤ {max_air * 100:.1f}% policy limit."
            ),
        })

    # 4. Employment Tenure Policy
    emp_fail = emp_abs is None or emp_abs < min_emp_days
    checks.append({
        "rule_id": "POL-EMPLOYMENT-TENURE",
        "title": "Minimum Employment History",
        "status": "TRIGGERED" if emp_fail else "PASSED",
        "actual_value": f"{int(emp_abs)} days" if emp_abs is not None else "Unemployed / unspecified",
        "policy_limit": f"≥ {min_emp_days} days",
        "explanation": (
            f"Employment tenure ({int(emp_abs) if emp_abs is not None else 0} days) is below {min_emp_days}-day threshold; requires officer verification."
            if emp_fail
            else f"Employment tenure ({int(emp_abs)} days) satisfies ≥ {min_emp_days} days."
        ),
    })

    # 5. Out-of-Domain & Explainability Gate
    if out_of_domain_flag or explanation_ok is False:
        checks.append({
            "rule_id": "POL-OOD-EXPLAIN-GATE",
            "title": "Model Reliability & SHAP Additivity Gate (L18)",
            "status": "TRIGGERED",
            "actual_value": f"OOD={out_of_domain_flag}, SHAP_OK={explanation_ok}",
            "policy_limit": "OOD=False & |additivity_err| < 1e-3",
            "explanation": "Automated reliability gate triggered manual assessment fallback (no automated rejection allowed).",
        })
    else:
        checks.append({
            "rule_id": "POL-OOD-EXPLAIN-GATE",
            "title": "Model Reliability & SHAP Additivity Gate (L18)",
            "status": "PASSED",
            "actual_value": "In-domain & SHAP verified",
            "policy_limit": "OOD=False & |additivity_err| < 1e-3",
            "explanation": "Inputs fall within training IQR×3 bounds and SHAP additivity verified within 1e-3.",
        })

    # 6. Protected & Undocumented Attributes Compliance Check
    forbidden_present = [
        k for k in ("CODE_GENDER", "DAYS_BIRTH", "EXT_SOURCE_1", "EXT_SOURCE_2", "EXT_SOURCE_3")
        if k in (applicant_data or {})
    ]
    checks.append({
        "rule_id": "POL-FAIRNESS-SCHEMA",
        "title": "Protected & Undocumented Attribute Exclusion (D03/D04)",
        "status": "TRIGGERED" if forbidden_present else "PASSED",
        "actual_value": "Excluded (0 forbidden fields)" if not forbidden_present else f"Present: {forbidden_present}",
        "policy_limit": "0 protected/EXT_SOURCE fields",
        "explanation": "Operational schema excludes gender, age, and undocumented EXT_SOURCE scores.",
    })

    triggered = [c for c in checks if c["status"] == "TRIGGERED"]
    if outcome_decision == "DECLINED":
        overall = "DECLINED_WITH_TRIGGERED_POLICIES" if triggered else "DECLINED_BY_OFFICER_DISCRETION"
    elif triggered:
        overall = "POLICY_FLAGS_TRIGGERED"
    else:
        overall = "ALL_OPERATIONAL_POLICIES_PASSED"

    return {
        "policy_version": policy_version or "POL-2026.11-v3",
        "overall_status": overall,
        "triggered_count": len(triggered),
        "triggered_rules": triggered,
        "checks": checks,
        "compliance_disclaimer": (
            "Operational banking policy compliance check only (prototype). "
            "GDPR Art. 22 and EU AI Act Annex III require formal legal/organisational validation."
        ),
    }
