"""Applicant portal routes — Stage 3.

Extends the existing /applications router with:
  - GET  /applications/{id}/explanation  — hc-explain-v1 text (once RISK_ASSESSED+)
  - GET  /me/notifications               — unread notification feed
  - POST /me/notifications/{id}/read     — mark a notification as read

Security rules:
  - Applicants can only see their own applications (404 not 403 for other's data).
  - Explanation only available once status has passed through RISK_ASSESSED.
  - Explanation text shown to applicant is ONLY the hc-explain-v1 prose;
    raw SHAP values are NEVER returned to the applicant.
  - 'PROTOTYPE' disclaimer embedded in every response (D04).
"""
import uuid
from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy import text
from sqlalchemy.orm import Session
from .. import audit
from ..db import get_db
from ..deps import CurrentUser, require_roles

router = APIRouter(prefix="", tags=["applicant-portal"])
applicant_only = require_roles("applicant")

# States where the explanation is accessible to the applicant.
_EXPLAINED_STATES = {
    "RISK_ASSESSED", "PENDING_HUMAN_REVIEW",
    "HUMAN_REVIEW_IN_PROGRESS", "OUTCOME_RECORDED",
}

PROTOTYPE_NOTE = (
    "PROTOTYPE SYSTEM — This is a risk estimate, not a lending decision. "
    "TARGET indicates historical payment difficulties in training data."
)


def _uuid(v: str):
    try:
        return uuid.UUID(v)
    except ValueError:
        raise HTTPException(404, "Not found")


# ── Explanation endpoint ──────────────────────────────────────────────────────

@router.get("/applications/{app_id}/explanation")
def get_explanation(
    app_id: str,
    user: CurrentUser = Depends(applicant_only),
    db: Session = Depends(get_db),
):
    """Return the hc-explain-v1 applicant-facing text for an application.

    Rules:
      - Only the application owner may access this (404 for all others).
      - Only available once status is in {RISK_ASSESSED, PENDING_HUMAN_REVIEW,
        HUMAN_REVIEW_IN_PROGRESS, OUTCOME_RECORDED}.
      - Raw SHAP values are NEVER returned; only the template text.
      - If explanation_ok=False (additivity failure), returns the failure message
        without exposing any model internals.
    """
    aid = _uuid(app_id)

    # Ownership check: 404 for anyone who is not the owner
    app_row = db.execute(
        text("SELECT status FROM applications WHERE id=:i AND applicant_id=:u"),
        {"i": aid, "u": user.id},
    ).first()
    if not app_row:
        raise HTTPException(404, "Application not found")

    status = app_row[0]
    if status not in _EXPLAINED_STATES:
        raise HTTPException(
            404,
            f"Explanation not yet available. Application is in state '{status}'. "
            "Check back once your application has been assessed.",
        )

    # Fetch the most recent explanation for this application
    exp_row = db.execute(
        text("""
            SELECT id, explanation_ok, failure_reason, applicant_text,
                   template_version, created_at
            FROM explanations
            WHERE application_id = :a
            ORDER BY created_at DESC
            LIMIT 1
        """),
        {"a": aid},
    ).first()

    if not exp_row:
        raise HTTPException(
            404,
            "No explanation record found. The scoring process may still be running.",
        )

    audit.record(
        db,
        actor_id=user.id,
        actor_role="applicant",
        action="explanation.viewed",
        entity_type="application",
        entity_id=aid,
        payload={"explanation_id": str(exp_row[0])},
    )
    db.commit()

    if not exp_row[1]:  # explanation_ok == False
        # Do NOT reveal model internals; give applicant actionable guidance only.
        return {
            "application_id": app_id,
            "explanation_available": False,
            "message": (
                "An automated explanation could not be produced for your application. "
                "A human officer will review it directly. "
                "You may request further information by quoting your application reference."
            ),
            "template_version": exp_row[4],
            "prototype_disclaimer": PROTOTYPE_NOTE,
        }

    return {
        "application_id": app_id,
        "explanation_available": True,
        "explanation_text": exp_row[3],  # hc-explain-v1 prose only
        "template_version": exp_row[4],
        "created_at": exp_row[5].isoformat(),
        "prototype_disclaimer": PROTOTYPE_NOTE,
    }


# ── Notifications ─────────────────────────────────────────────────────────────

@router.get("/me/notifications")
def list_notifications(
    unread_only: bool = False,
    user: CurrentUser = Depends(applicant_only),
    db: Session = Depends(get_db),
):
    """Return notifications for the authenticated applicant."""
    where = "user_id = :u" + (" AND read_at IS NULL" if unread_only else "")
    rows = db.execute(
        text(f"""
            SELECT id, application_id, event_type, payload, read_at, created_at
            FROM notifications
            WHERE {where}
            ORDER BY created_at DESC
            LIMIT 50
        """),
        {"u": user.id},
    ).all()
    return [
        {
            "id": str(r[0]),
            "application_id": str(r[1]) if r[1] else None,
            "event_type": r[2],
            "payload": r[3],
            "read": r[4] is not None,
            "created_at": r[5].isoformat(),
        }
        for r in rows
    ]


@router.post("/me/notifications/{notification_id}/read", status_code=200)
def mark_notification_read(
    notification_id: str,
    user: CurrentUser = Depends(applicant_only),
    db: Session = Depends(get_db),
):
    """Mark a notification as read. No-op if already read. 404 if not owned."""
    nid = _uuid(notification_id)
    result = db.execute(
        text("""
            UPDATE notifications
            SET read_at = now()
            WHERE id = :i AND user_id = :u AND read_at IS NULL
        """),
        {"i": nid, "u": user.id},
    )
    if result.rowcount == 0:
        # Either not found, not owned, or already read — all look the same (security)
        exists = db.execute(
            text("SELECT 1 FROM notifications WHERE id=:i AND user_id=:u"),
            {"i": nid, "u": user.id},
        ).first()
        if not exists:
            raise HTTPException(404, "Notification not found")
    db.commit()
    return {"status": "read"}
