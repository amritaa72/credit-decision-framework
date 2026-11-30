"""System prediction pipeline router — Stage 3.

POST /internal/validate  —  triggers the full scoring pipeline for one application.
Called by a background worker (or manually in tests) after an applicant submits.

The endpoint is role-restricted to 'system' — no human can call it directly.

Flow:
  SUBMITTED → VALIDATING  (immediately on receipt)
  VALIDATING → RISK_ASSESSED  (if model predicts OK + SHAP passes)
  VALIDATING → PENDING_MANUAL_ASSESSMENT  (if model unavailable, OOD, or SHAP failure)
  RISK_ASSESSED → PENDING_HUMAN_REVIEW  (always after RISK_ASSESSED)

All transitions are audited in the same DB transaction.
Notifications are inserted for the applicant on status changes.

Security:
  - 'system' role is never issued via /auth/register (applicant-only self-reg).
  - System tokens are created by admin only (or in tests: directly in DB).
  - This endpoint must be internal-only in production (not exposed externally).
"""
import json
import logging
import sys
import uuid
from pathlib import Path
from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy import text
from sqlalchemy.orm import Session
from .. import audit
from ..db import get_db
from ..deps import CurrentUser, require_roles
from ..state_machine import Actor, apply_transition

log = logging.getLogger("cdf.system")
router = APIRouter(prefix="/internal", tags=["system"])
system_only = require_roles("system")

SYSTEM_ACTOR = Actor(id=None, role="system")  # actor_id=None → system action


def _notify(db: Session, user_id, app_id, event_type: str, payload: dict):
    """Insert a notification row for the applicant (best-effort)."""
    try:
        db.execute(
            text("""
                INSERT INTO notifications (user_id, application_id, event_type, payload)
                VALUES (:u, :a, :e, CAST(:p AS jsonb))
            """),
            {"u": user_id, "a": app_id, "e": event_type, "p": json.dumps(payload)},
        )
    except Exception as exc:
        log.warning("notification insert failed for app %s: %s", app_id, type(exc).__name__)


def _load_operational_pipeline():
    """Load the approved operational model pipeline (joblib).

    Returns (pipeline, model_release_row) or raises RuntimeError if unavailable.
    The model directory is resolved from HC_MODEL_DIR env var or the repo default.
    """
    import os, joblib
    model_dir = Path(os.environ.get("HC_MODEL_DIR", "models/operational"))
    pipeline_path = model_dir / "pipeline_operational.joblib"
    if not pipeline_path.exists():
        raise RuntimeError(f"Model artefact not found at {pipeline_path}")
    pipeline = joblib.load(pipeline_path)
    return pipeline


@router.post("/validate")
def validate_and_score(
    app_id: str,
    user: CurrentUser = Depends(system_only),
    db: Session = Depends(get_db),
):
    """Trigger the full scoring pipeline for one application.

    Returns the resulting status after the pipeline completes.
    """
    try:
        aid = uuid.UUID(app_id)
    except ValueError:
        raise HTTPException(400, "Invalid application_id UUID")

    # Fetch application + applicant_id + latest data version
    row = db.execute(
        text("""
            SELECT a.status, a.applicant_id, v.data, v.id, v.feature_schema_version,
                   a.current_version_no
            FROM applications a
            JOIN application_data_versions v
              ON v.application_id = a.id AND v.version_no = a.current_version_no
            WHERE a.id = :i
        """),
        {"i": aid},
    ).first()
    if not row:
        raise HTTPException(404, "Application not found")

    status, applicant_id, data, data_version_id, feat_schema_ver, ver_no = row

    if status != "SUBMITTED":
        raise HTTPException(
            409,
            f"Application is in state '{status}'; only SUBMITTED applications can be validated.",
        )

    # ── Transition: SUBMITTED → VALIDATING ───────────────────────────────────
    apply_transition(db, aid, "VALIDATING", Actor(id=None, role="system"))
    _notify(db, applicant_id, aid, "status.changed", {"from": "SUBMITTED", "to": "VALIDATING"})
    db.flush()

    # ── Attempt prediction ────────────────────────────────────────────────────
    final_status = "PENDING_MANUAL_ASSESSMENT"  # pessimistic default
    prediction_id = None
    shap_ok = False

    try:
        # Dynamically import to avoid hard dependency at module load time
        sys.path.insert(0, str(Path(__file__).parents[4]))  # repo root
        from ml.predict.service import predict
        from ml.explain.shap_explainer import explain_prediction

        pipeline = _load_operational_pipeline()
        result = predict(features=data, pipeline=pipeline)

        # Persist prediction
        model_release_id = result.get("model_release_id")
        threshold_used = result.get("threshold")
        prob = result["probability"]
        label = result["predicted_label"]
        ood = result.get("ood_flag", False)

        prediction_id = db.execute(
            text("""
                INSERT INTO model_predictions
                  (application_id, data_version_id, model_release_id,
                   probability, predicted_label, ood_flag, threshold_used,
                   feature_schema_version)
                VALUES (:a, :dv, :mr, :prob, :label, :ood, :thr, :fsv)
                RETURNING id
            """),
            {
                "a": aid, "dv": data_version_id, "mr": model_release_id,
                "prob": prob, "label": label, "ood": ood,
                "thr": threshold_used, "fsv": feat_schema_ver,
            },
        ).scalar()
        db.flush()

        if ood:
            log.warning("app %s scored as OOD → PENDING_MANUAL_ASSESSMENT", aid)
            final_status = "PENDING_MANUAL_ASSESSMENT"
        else:
            # ── SHAP explanation ──────────────────────────────────────────────
            try:
                from ml.features.derived import NUMERIC_COLS, CATEGORICAL_COLS
                exp_result = explain_prediction(
                    db,
                    prediction_id=str(prediction_id),
                    application_id=str(aid),
                    data_version_id=str(data_version_id),
                    model_release_id=str(model_release_id) if model_release_id else "",
                    pipeline=pipeline,
                    shap_background_path=None,
                    features=data,
                    probability=prob,
                    numeric_cols=NUMERIC_COLS,
                    categorical_cols=CATEGORICAL_COLS,
                )
                shap_ok = exp_result.get("explanation_ok", False)
            except Exception as shap_exc:
                log.warning("SHAP failed for app %s: %s", aid, type(shap_exc).__name__)
                shap_ok = False

            if not shap_ok:
                log.warning("SHAP explanation not OK for app %s → PENDING_MANUAL_ASSESSMENT", aid)
                final_status = "PENDING_MANUAL_ASSESSMENT"
            else:
                final_status = "RISK_ASSESSED"

    except Exception as exc:
        log.error("prediction pipeline failed for app %s: %s", aid, type(exc).__name__)
        final_status = "PENDING_MANUAL_ASSESSMENT"

    # ── Transition: VALIDATING → <final_status> ───────────────────────────────
    apply_transition(db, aid, final_status, Actor(id=None, role="system"))
    _notify(db, applicant_id, aid, "status.changed",
            {"from": "VALIDATING", "to": final_status})
    db.flush()

    # ── If RISK_ASSESSED → also move to PENDING_HUMAN_REVIEW ─────────────────
    if final_status == "RISK_ASSESSED":
        apply_transition(db, aid, "PENDING_HUMAN_REVIEW", Actor(id=None, role="system"))
        _notify(db, applicant_id, aid, "status.changed",
                {"from": "RISK_ASSESSED", "to": "PENDING_HUMAN_REVIEW"})
        final_status = "PENDING_HUMAN_REVIEW"
        # Notify that explanation is now available
        _notify(db, applicant_id, aid, "explanation.ready",
                {"message": "Your application has been assessed. Explanation is now available."})
        db.flush()

    audit.record(
        db, actor_id=None, actor_role="system",
        action="pipeline.completed", entity_type="application", entity_id=aid,
        payload={"final_status": final_status, "prediction_id": str(prediction_id) if prediction_id else None},
    )
    db.commit()

    return {
        "application_id": app_id,
        "final_status": final_status,
        "prediction_id": str(prediction_id) if prediction_id else None,
    }
