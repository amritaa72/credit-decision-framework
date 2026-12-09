"""Privacy, Data Minimisation Feature Inventory, and Scoped GDPR Request Workflows."""
from __future__ import annotations

import json
import uuid

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field
from sqlalchemy import text
from sqlalchemy.orm import Session

from .. import audit
from ..db import get_db
from ..deps import CurrentUser, current_user, require_roles

router = APIRouter(prefix="/privacy", tags=["privacy"])
banker_roles = require_roles("officer", "admin")

FEATURE_INVENTORY = [
    {"field": "NAME_CONTRACT_TYPE", "category": "Loan Structure", "purpose": "Product risk profile", "operational": True, "proxy_risk": "Low", "retention": "Active + 7y audit"},
    {"field": "AMT_CREDIT", "category": "Loan Structure", "purpose": "Exposure & affordability", "operational": True, "proxy_risk": "Low", "retention": "Active + 7y audit"},
    {"field": "AMT_INCOME_TOTAL", "category": "Financial Capacity", "purpose": "Repayment ability", "operational": True, "proxy_risk": "Medium", "retention": "Active + 7y audit"},
    {"field": "AMT_ANNUITY", "category": "Financial Capacity", "purpose": "Debt service burden", "operational": True, "proxy_risk": "Low", "retention": "Active + 7y audit"},
    {"field": "AMT_GOODS_PRICE", "category": "Loan Structure", "purpose": "Collateral ratio", "operational": True, "proxy_risk": "Low", "retention": "Active + 7y audit"},
    {"field": "CNT_CHILDREN", "category": "Household", "purpose": "Dependent burden", "operational": True, "proxy_risk": "Medium (Age/Family)", "retention": "Active + 7y audit"},
    {"field": "CNT_FAM_MEMBERS", "category": "Household", "purpose": "Per-capita income context", "operational": True, "proxy_risk": "Medium (Marital/Age)", "retention": "Active + 7y audit"},
    {"field": "FLAG_OWN_CAR", "category": "Assets", "purpose": "Asset ownership indicator", "operational": True, "proxy_risk": "Medium", "retention": "Active + 7y audit"},
    {"field": "OWN_CAR_AGE", "category": "Assets", "purpose": "Asset depreciation signal", "operational": True, "proxy_risk": "Low", "retention": "Active + 7y audit"},
    {"field": "FLAG_OWN_REALTY", "category": "Assets", "purpose": "Housing wealth stability", "operational": True, "proxy_risk": "Medium (Age)", "retention": "Active + 7y audit"},
    {"field": "NAME_INCOME_TYPE", "category": "Employment", "purpose": "Income stability category", "operational": True, "proxy_risk": "High (Age/Gender)", "retention": "Active + 7y audit"},
    {"field": "DAYS_EMPLOYED", "category": "Employment", "purpose": "Tenure continuity", "operational": True, "proxy_risk": "High (Age)", "retention": "Active + 7y audit"},
    {"field": "OCCUPATION_TYPE", "category": "Employment", "purpose": "Sector earning stability", "operational": True, "proxy_risk": "High (Gender)", "retention": "Active + 7y audit"},
    {"field": "ORGANIZATION_TYPE", "category": "Employment", "purpose": "Employer industry risk", "operational": True, "proxy_risk": "High (Gender/Age)", "retention": "Active + 7y audit"},
    {"field": "NAME_EDUCATION_TYPE", "category": "Socioeconomic", "purpose": "Qualification stability", "operational": True, "proxy_risk": "Medium", "retention": "Active + 7y audit"},
    {"field": "NAME_FAMILY_STATUS", "category": "Household", "purpose": "Household structure", "operational": True, "proxy_risk": "High (Gender/Age)", "retention": "Active + 7y audit"},
    {"field": "NAME_HOUSING_TYPE", "category": "Residential", "purpose": "Living arrangement stability", "operational": True, "proxy_risk": "Medium", "retention": "Active + 7y audit"},
    {"field": "DAYS_ID_PUBLISH", "category": "Identity Hygiene", "purpose": "Document recency", "operational": True, "proxy_risk": "Medium (Age)", "retention": "Active + 7y audit"},
    {"field": "FLAG_WORK_PHONE", "category": "Contactability", "purpose": "Employer verifiability", "operational": True, "proxy_risk": "Low", "retention": "Active + 7y audit"},
    {"field": "FLAG_PHONE", "category": "Contactability", "purpose": "Primary contact reach", "operational": True, "proxy_risk": "Low", "retention": "Active + 7y audit"},
    {"field": "FLAG_EMAIL", "category": "Contactability", "purpose": "Digital contact reach", "operational": True, "proxy_risk": "Medium (Age)", "retention": "Active + 7y audit"},
    {"field": "REGION_RATING_CLIENT", "category": "Geography", "purpose": "Regional economic tier", "operational": True, "proxy_risk": "High (Location/Proxy)", "retention": "Active + 7y audit"},
    {"field": "REG_CITY_NOT_WORK_CITY", "category": "Geography", "purpose": "Commute / address consistency", "operational": True, "proxy_risk": "Medium", "retention": "Active + 7y audit"},
    {"field": "LIVE_CITY_NOT_WORK_CITY", "category": "Geography", "purpose": "Residence vs workplace", "operational": True, "proxy_risk": "Medium", "retention": "Active + 7y audit"},
    {"field": "CODE_GENDER", "category": "Protected Attribute", "purpose": "Fairness auditing only (blocked via extra='forbid')", "operational": False, "proxy_risk": "Restricted Protected", "retention": "Eval-only isolated dataset"},
    {"field": "DAYS_BIRTH", "category": "Protected Attribute", "purpose": "Age-band fairness auditing only (blocked via extra='forbid')", "operational": False, "proxy_risk": "Restricted Protected", "retention": "Eval-only isolated dataset"},
    {"field": "EXT_SOURCE_1/2/3", "category": "Opaque External Scores", "purpose": "Undocumented provenance — excluded per Decision D02", "operational": False, "proxy_risk": "Excluded (Opaque)", "retention": "Benchmark-only"},
]

GDPR_CONTROLS_MAP = [
    {"article": "Article 5", "title": "Data Minimisation & Storage Limitation", "implementation": "Operational v1 excludes protected & undocumented EXT_SOURCE fields; 9-field minimised model evaluated.", "status": "Technical Control Active"},
    {"article": "Article 6", "title": "Lawful Basis Documentation", "implementation": "Pre-contractual credit assessment basis documented; legal counsel sign-off required before live use.", "status": "Requires Legal Review"},
    {"article": "Articles 13–15", "title": "Transparency & Subject Access", "implementation": "Plain-language hc-explain-v1 rationale + DATA_ACCESS request workflow & export.", "status": "Technical Control Active"},
    {"article": "Article 16", "title": "Right to Rectification", "implementation": "Officer-approved Correction Requests create immutable version n+1 without erasing audit trail.", "status": "Technical Control Active"},
    {"article": "Article 22 & Recital 71", "title": "Automated Decision Safeguards", "implementation": "Two-step human review before decision, contestation, counterfactual guidance & appeal workflow.", "status": "Technical Control Active"},
    {"article": "Article 25", "title": "Privacy by Design & Default", "implementation": "Pseudonymous UUIDs in audit_events; separate evaluation-only pathway for protected demographics.", "status": "Technical Control Active"},
    {"article": "Article 30", "title": "Records of Processing", "implementation": "Model releases, policy versions, and code/rule provenance stored in PostgreSQL.", "status": "Technical Control Active"},
    {"article": "Article 32", "title": "Security of Processing", "implementation": "Argon2id hashing, 30-min sessions, rate limit, least-privilege DB roles & HMAC audit chain.", "status": "Technical Control Active"},
]


class PrivacyRequestIn(BaseModel):
    request_type: str = Field(..., pattern="^(DATA_ACCESS|RECTIFICATION|DELETION|RETENTION_REVIEW)$")
    reason: str = Field(..., min_length=5, max_length=2000)
    application_id: str | None = None


class ResolvePrivacyRequestIn(BaseModel):
    status: str = Field(..., pattern="^(IN_REVIEW|FULFILLED|RETAINED_FOR_LEGAL_EVIDENCE|REJECTED)$")
    handler_notes: str = Field(..., min_length=5, max_length=2000)


@router.get("/overview")
def privacy_overview(user: CurrentUser = Depends(current_user)):
    return {
        "disclaimer": (
            "Technical GDPR-related risk assessment & control mapping. "
            "Does not constitute formal legal GDPR compliance certification; human/legal review required."
        ),
        "feature_inventory": FEATURE_INVENTORY,
        "gdpr_controls": GDPR_CONTROLS_MAP,
    }


@router.post("/requests", status_code=201)
def submit_privacy_request(
    body: PrivacyRequestIn,
    user: CurrentUser = Depends(current_user),
    db: Session = Depends(get_db),
):
    aid = None
    if body.application_id:
        try:
            aid = uuid.UUID(body.application_id)
        except ValueError:
            raise HTTPException(404, "Application not found")
        if user.role == "applicant":
            own = db.execute(
                text("SELECT id FROM applications WHERE id=:i AND applicant_id=:u"),
                {"i": aid, "u": user.id},
            ).first()
            if not own:
                raise HTTPException(404, "Application not found")

    rid = db.execute(
        text("""
            INSERT INTO privacy_requests (user_id, application_id, request_type, reason, status)
            VALUES (:u, :a, :rt, :r, 'OPEN')
            RETURNING id
        """),
        {"u": user.id, "a": aid, "rt": body.request_type, "r": body.reason.strip()},
    ).scalar()

    audit.record(
        db,
        actor_id=user.id,
        actor_role=user.role,
        action="privacy_request.submitted",
        entity_type="privacy_request",
        entity_id=rid,
        payload={"request_type": body.request_type},
    )
    db.commit()
    return {
        "id": str(rid),
        "request_type": body.request_type,
        "status": "OPEN",
        "policy_note": (
            "Deletion requests are reviewed against financial/audit retention obligations "
            "and never silently erase required decision evidence."
            if body.request_type == "DELETION"
            else "Request logged for governance review."
        ),
    }


@router.get("/requests")
def list_privacy_requests(
    user: CurrentUser = Depends(current_user),
    db: Session = Depends(get_db),
):
    if user.role == "applicant":
        rows = db.execute(
            text("""
                SELECT id, user_id, application_id, request_type, reason, status, handler_notes, created_at, resolved_at
                FROM privacy_requests
                WHERE user_id = :u
                ORDER BY created_at DESC
            """),
            {"u": user.id},
        ).all()
    else:
        rows = db.execute(
            text("""
                SELECT id, user_id, application_id, request_type, reason, status, handler_notes, created_at, resolved_at
                FROM privacy_requests
                ORDER BY (status = 'OPEN') DESC, created_at DESC
                LIMIT 100
            """)
        ).all()

    return [
        {
            "id": str(r[0]),
            "user_ref": str(r[1])[:8],
            "application_id": str(r[2]) if r[2] else None,
            "request_type": r[3],
            "reason": r[4],
            "status": r[5],
            "handler_notes": r[6],
            "created_at": r[7].isoformat(),
            "resolved_at": r[8].isoformat() if r[8] else None,
        }
        for r in rows
    ]


@router.post("/requests/{req_id}/resolve")
def resolve_privacy_request(
    req_id: str,
    body: ResolvePrivacyRequestIn,
    user: CurrentUser = Depends(banker_roles),
    db: Session = Depends(get_db),
):
    try:
        rid = uuid.UUID(req_id)
    except ValueError:
        raise HTTPException(404, "Privacy request not found")

    exists = db.execute(text("SELECT id FROM privacy_requests WHERE id=:i"), {"i": rid}).first()
    if not exists:
        raise HTTPException(404, "Privacy request not found")

    db.execute(
        text("""
            UPDATE privacy_requests
               SET status = :s,
                   handler_id = :h,
                   handler_notes = :n,
                   resolved_at = CASE WHEN :s IN ('FULFILLED','RETAINED_FOR_LEGAL_EVIDENCE','REJECTED') THEN now() ELSE resolved_at END
             WHERE id = :i
        """),
        {"s": body.status, "h": user.id, "n": body.handler_notes.strip(), "i": rid},
    )
    audit.record(
        db,
        actor_id=user.id,
        actor_role=user.role,
        action="privacy_request.updated",
        entity_type="privacy_request",
        entity_id=rid,
        payload={"status": body.status},
    )
    db.commit()
    return {"id": req_id, "status": body.status}
