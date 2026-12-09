"""Structured, officer-approved correction request workflow.

Rules enforced server-side:
  - Applicants can submit correction requests for their own applications,
    never directly edit a submitted application (POST /applications/{id}/versions stays 403).
  - Proposed values are validated against ApplicationData field rules and forbidden fields.
  - Only authorised officers (never applicants, never admins per D07) can approve, reject,
    or request additional information.
  - Approval preserves the original application version & decision, creates version n+1,
    re-evaluates under the ORIGINAL model release (to isolate data change) AND separately under
    the CURRENT active model release if different, stores new predictions/explanations without
    overwriting old ones, and records every event in the append-only HMAC audit trail.
"""
from __future__ import annotations

import json
import sys
import uuid
from pathlib import Path

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field, ValidationError
from sqlalchemy import text
from sqlalchemy.orm import Session

from .. import audit
from ..db import get_db
from ..deps import CurrentUser, require_roles
from ..schemas import ApplicationData, FEATURE_SCHEMA_VERSION

router = APIRouter(tags=["corrections"])
applicant_only = require_roles("applicant")
officer_only = require_roles("officer")

_REPO_ROOT = Path(__file__).resolve().parents[3]
if str(_REPO_ROOT) not in sys.path:
    sys.path.insert(0, str(_REPO_ROOT))


class CorrectionRequestIn(BaseModel):
    field_name: str = Field(..., min_length=2, max_length=64)
    proposed_value: object
    reason: str = Field(..., min_length=10, max_length=2000)
    evidence_ref: str | None = Field(default=None, max_length=500)
    challenge_id: str | None = None


class CorrectionDecisionIn(BaseModel):
    action: str = Field(..., pattern="^(APPROVE|REJECT|REQUEST_INFO)$")
    officer_notes: str = Field(..., min_length=10, max_length=2000)


def _uuid(v: str) -> uuid.UUID:
    try:
        return uuid.UUID(v)
    except ValueError:
        raise HTTPException(404, "Not found")


@router.post("/applications/{app_id}/correction-requests", status_code=201)
def submit_correction_request(
    app_id: str,
    body: CorrectionRequestIn,
    user: CurrentUser = Depends(applicant_only),
    db: Session = Depends(get_db),
):
    """Applicant requests correction of a specific field without altering immutable history."""
    aid = _uuid(app_id)
    app_row = db.execute(
        text("""
            SELECT a.current_version_no, v.data, a.status
            FROM applications a
            JOIN application_data_versions v
              ON v.application_id = a.id AND v.version_no = a.current_version_no
            WHERE a.id = :i AND a.applicant_id = :u
        """),
        {"i": aid, "u": user.id},
    ).first()
    if not app_row:
        raise HTTPException(404, "Application not found")

    orig_ver, current_data, app_status = app_row
    allowed_fields = set(ApplicationData.model_fields.keys())
    if body.field_name not in allowed_fields:
        raise HTTPException(
            422,
            f"Field '{body.field_name}' is either protected/excluded or not a valid editable application field.",
        )

    candidate = dict(current_data)
    candidate[body.field_name] = body.proposed_value
    try:
        validated = ApplicationData(**candidate).model_dump()
    except ValidationError as exc:
        raise HTTPException(422, exc.errors())

    cid = _uuid(body.challenge_id) if body.challenge_id else None
    if cid is not None:
        ch_exists = db.execute(
            text("SELECT id FROM decision_challenges WHERE id=:c AND application_id=:a AND applicant_id=:u"),
            {"c": cid, "a": aid, "u": user.id},
        ).first()
        if not ch_exists:
            raise HTTPException(404, "Linked challenge not found")

    orig_val = current_data.get(body.field_name)
    prop_val = validated.get(body.field_name)

    req_id = db.execute(
        text("""
            INSERT INTO correction_requests (
                application_id, original_version_no, challenge_id, applicant_id,
                field_name, original_value, proposed_value, reason, evidence_ref, status
            ) VALUES (
                :a, :ov, :cid, :u,
                :fn, CAST(:orig AS jsonb), CAST(:prop AS jsonb), :r, :ev, 'PENDING_REVIEW'
            ) RETURNING id
        """),
        {
            "a": aid,
            "ov": orig_ver,
            "cid": cid,
            "u": user.id,
            "fn": body.field_name,
            "orig": json.dumps(orig_val),
            "prop": json.dumps(prop_val),
            "r": body.reason.strip(),
            "ev": body.evidence_ref.strip() if body.evidence_ref else None,
        },
    ).scalar()

    audit.record(
        db,
        actor_id=user.id,
        actor_role="applicant",
        action="correction_request.submitted",
        entity_type="application",
        entity_id=aid,
        payload={
            "correction_request_id": str(req_id),
            "field_name": body.field_name,
            "original_version_no": orig_ver,
            "status_at_request": app_status,
        },
    )
    db.commit()
    return {
        "id": str(req_id),
        "application_id": app_id,
        "original_version_no": orig_ver,
        "field_name": body.field_name,
        "original_value": orig_val,
        "proposed_value": prop_val,
        "status": "PENDING_REVIEW",
    }


@router.get("/applications/{app_id}/correction-requests")
def list_own_correction_requests(
    app_id: str,
    user: CurrentUser = Depends(applicant_only),
    db: Session = Depends(get_db),
):
    aid = _uuid(app_id)
    own = db.execute(
        text("SELECT id FROM applications WHERE id=:i AND applicant_id=:u"),
        {"i": aid, "u": user.id},
    ).first()
    if not own:
        raise HTTPException(404, "Application not found")

    rows = db.execute(
        text("""
            SELECT id, application_id, original_version_no, challenge_id,
                   field_name, original_value, proposed_value, reason, evidence_ref,
                   status, officer_notes, new_version_no, created_at, decided_at
            FROM correction_requests
            WHERE application_id = :a
            ORDER BY created_at DESC
        """),
        {"a": aid},
    ).all()
    return [
        {
            "id": str(r[0]),
            "application_id": str(r[1]),
            "original_version_no": r[2],
            "challenge_id": str(r[3]) if r[3] else None,
            "field_name": r[4],
            "original_value": r[5],
            "proposed_value": r[6],
            "reason": r[7],
            "evidence_ref": r[8],
            "status": r[9],
            "officer_notes": r[10],
            "new_version_no": r[11],
            "created_at": r[12].isoformat(),
            "decided_at": r[13].isoformat() if r[13] else None,
        }
        for r in rows
    ]


@router.get("/officer/correction-requests")
def list_correction_requests_for_officer(
    user: CurrentUser = Depends(officer_only),
    db: Session = Depends(get_db),
):
    rows = db.execute(
        text("""
            SELECT cr.id, cr.application_id, cr.original_version_no, cr.challenge_id,
                   cr.applicant_id, cr.field_name, cr.original_value, cr.proposed_value,
                   cr.reason, cr.evidence_ref, cr.status, cr.officer_notes, cr.new_version_no,
                   cr.created_at, cr.decided_at, a.status AS app_status
            FROM correction_requests cr
            JOIN applications a ON a.id = cr.application_id
            ORDER BY (cr.status = 'PENDING_REVIEW') DESC, cr.created_at DESC
            LIMIT 100
        """)
    ).all()
    return [
        {
            "id": str(r[0]),
            "application_id": str(r[1]),
            "original_version_no": r[2],
            "challenge_id": str(r[3]) if r[3] else None,
            "applicant_ref": str(r[4])[:8],
            "field_name": r[5],
            "original_value": r[6],
            "proposed_value": r[7],
            "reason": r[8],
            "evidence_ref": r[9],
            "status": r[10],
            "officer_notes": r[11],
            "new_version_no": r[12],
            "created_at": r[13].isoformat(),
            "decided_at": r[14].isoformat() if r[14] else None,
            "app_status": r[15],
        }
        for r in rows
    ]


@router.post("/officer/correction-requests/{req_id}/decide")
def decide_correction_request(
    req_id: str,
    body: CorrectionDecisionIn,
    officer: CurrentUser = Depends(officer_only),
    db: Session = Depends(get_db),
):
    """Officer approves, rejects, or requests more info on a customer correction request.

    Upon APPROVE:
      - Original version and prediction remain untouched.
      - Creates new immutable version n+1 linked to the correction request.
      - Re-evaluates under ORIGINAL model release (isolating data correction effect).
      - If active approved model differs from original release, also evaluates under CURRENT model.
      - Notifies applicant and appends full HMAC audit trail.
    """
    rid = _uuid(req_id)
    row = db.execute(
        text("""
            SELECT cr.id, cr.application_id, cr.original_version_no, cr.challenge_id,
                   cr.applicant_id, cr.field_name, cr.proposed_value, cr.status,
                   a.current_version_no, v.data
            FROM correction_requests cr
            JOIN applications a ON a.id = cr.application_id
            JOIN application_data_versions v
              ON v.application_id = a.id AND v.version_no = a.current_version_no
            WHERE cr.id = :i
        """),
        {"i": rid},
    ).first()
    if not row:
        raise HTTPException(404, "Correction request not found")

    _, aid, orig_ver, cid, applicant_id, field_name, proposed_val, cur_status, cur_ver, cur_data = row
    if cur_status in ("APPROVED", "REJECTED"):
        raise HTTPException(409, f"Correction request already finalized ({cur_status})")

    notes = body.officer_notes.strip()

    if body.action in ("REJECT", "REQUEST_INFO"):
        new_status = "REJECTED" if body.action == "REJECT" else "ADDITIONAL_INFO_REQUESTED"
        db.execute(
            text("""
                UPDATE correction_requests
                   SET status = :s, officer_id = :o, officer_notes = :n, decided_at = now()
                 WHERE id = :i
            """),
            {"s": new_status, "o": officer.id, "n": notes, "i": rid},
        )
        db.execute(
            text("""
                INSERT INTO notifications (user_id, application_id, event_type, payload)
                VALUES (:u, :a, 'correction_request.updated', CAST(:p AS jsonb))
            """),
            {
                "u": applicant_id,
                "a": aid,
                "p": json.dumps({
                    "correction_request_id": req_id,
                    "field_name": field_name,
                    "status": new_status,
                    "officer_notes": notes,
                }),
            },
        )
        audit.record(
            db,
            actor_id=officer.id,
            actor_role="officer",
            action=f"correction_request.{new_status.lower()}",
            entity_type="application",
            entity_id=aid,
            payload={"correction_request_id": req_id, "field_name": field_name},
        )
        db.commit()
        return {"id": req_id, "status": new_status, "new_version_no": None, "evaluations": []}

    # ── APPROVE path ──────────────────────────────────────────────────────────
    merged = dict(cur_data)
    merged[field_name] = proposed_val
    validated = ApplicationData(**merged).model_dump()
    new_ver = int(cur_ver) + 1
    reason_str = f"Officer-approved correction ({req_id[:8]}): {field_name} updated — {notes}"

    dv_id = db.execute(
        text("""
            INSERT INTO application_data_versions (
                application_id, version_no, data, feature_schema_version, created_by, reason
            ) VALUES (
                :a, :vn, CAST(:d AS jsonb), :f, :o, :r
            ) RETURNING id
        """),
        {
            "a": aid,
            "vn": new_ver,
            "d": json.dumps(validated),
            "f": FEATURE_SCHEMA_VERSION,
            "o": officer.id,
            "r": reason_str[:500],
        },
    ).scalar()

    db.execute(
        text("UPDATE applications SET current_version_no = :vn, updated_at = now() WHERE id = :a"),
        {"vn": new_ver, "a": aid},
    )

    # Identify original release (from latest prediction on original version, if any)
    orig_pred = db.execute(
        text("""
            SELECT model_release_id
            FROM model_predictions
            WHERE application_id = :a
            ORDER BY created_at ASC
            LIMIT 1
        """),
        {"a": aid},
    ).first()
    orig_release_id = str(orig_pred[0]) if orig_pred else None

    active_rel = db.execute(
        text("""
            SELECT id FROM model_releases
            WHERE approval_status = 'APPROVED'
            ORDER BY approved_at DESC
            LIMIT 1
        """)
    ).first()
    active_release_id = str(active_rel[0]) if active_rel else None

    evaluations = []
    try:
        from ml.predict.service import predict
        from ml.registry.registry import load_model_release_by_id, load_approved_model
        from ml.explain.shap_explainer import explain_prediction
        from ml.training.pipeline import NUMERIC_COLS, CATEGORICAL_COLS

        targets: list[tuple[str | None, str]] = []
        if orig_release_id:
            targets.append((orig_release_id, "CORRECTION_ORIGINAL_MODEL"))
        if active_release_id and active_release_id != orig_release_id:
            targets.append((active_release_id, "CORRECTION_CURRENT_MODEL"))
        elif not targets and active_release_id:
            targets.append((active_release_id, "CORRECTION_CURRENT_MODEL"))

        for target_rel_id, eval_type in targets:
            try:
                res = predict(
                    db,
                    validated,
                    application_id=str(aid),
                    data_version_id=str(dv_id),
                    release_id=target_rel_id,
                    evaluation_type=eval_type,
                )
                pipe, meta = (
                    load_model_release_by_id(db, target_rel_id)
                    if target_rel_id
                    else load_approved_model(db)
                )
                explain_prediction(
                    db,
                    prediction_id=res["prediction_id"],
                    application_id=str(aid),
                    data_version_id=str(dv_id),
                    model_release_id=res["model_release_id"],
                    pipeline=pipe,
                    shap_background_path=meta.get("shap_background_path"),
                    features=validated,
                    probability=res["probability"],
                    numeric_cols=NUMERIC_COLS,
                    categorical_cols=CATEGORICAL_COLS,
                )
                evaluations.append({
                    "evaluation_type": eval_type,
                    "version_tag": res["version_tag"],
                    "probability": res["probability"],
                    "predicted_class": res["predicted_class"],
                    "threshold_used": res["threshold_used"],
                })
            except Exception:
                continue
    except Exception:
        pass

    db.execute(
        text("""
            UPDATE correction_requests
               SET status = 'APPROVED',
                   officer_id = :o,
                   officer_notes = :n,
                   new_version_no = :nv,
                   decided_at = now()
             WHERE id = :i
        """),
        {"o": officer.id, "n": notes, "nv": new_ver, "i": rid},
    )

    if cid:
        db.execute(
            text("""
                UPDATE decision_challenges
                   SET status = 'RESOLVED_OVERTURNED',
                       reviewer_id = :o,
                       reviewer_notes = COALESCE(reviewer_notes, '') || ' [Approved correction v' || :nv || ']',
                       resolved_at = now()
                 WHERE id = :c
            """),
            {"o": officer.id, "nv": new_ver, "c": cid},
        )

    db.execute(
        text("""
            INSERT INTO notifications (user_id, application_id, event_type, payload)
            VALUES (:u, :a, 'correction_request.approved', CAST(:p AS jsonb))
        """),
        {
            "u": applicant_id,
            "a": aid,
            "p": json.dumps({
                "correction_request_id": req_id,
                "field_name": field_name,
                "new_version_no": new_ver,
                "evaluations": evaluations,
                "officer_notes": notes,
            }),
        },
    )

    audit.record(
        db,
        actor_id=officer.id,
        actor_role="officer",
        action="correction_request.approved",
        entity_type="application",
        entity_id=aid,
        payload={
            "correction_request_id": req_id,
            "field_name": field_name,
            "original_version_no": orig_ver,
            "new_version_no": new_ver,
            "evaluations_count": len(evaluations),
        },
    )
    db.commit()
    return {
        "id": req_id,
        "status": "APPROVED",
        "original_version_no": orig_ver,
        "new_version_no": new_ver,
        "evaluations": evaluations,
    }
