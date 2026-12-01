"""Officer portal routes — Stage 3.

Implements the two-step model-reveal workflow:
  Step A: Officer sees applicant raw data only (GET /officer/applications/{id})
  Step B: Officer submits independent written assessment (POST .../assess)
            — assessment is IMMUTABLE once submitted
  Step C: Officer fetches model output (GET .../model-output)
            — only allowed AFTER Step B; view is logged in model_output_views
  Step D: Officer records final outcome (POST .../outcome)
            — only allowed AFTER Step C; references assessment_id for integrity

Queue covers both PENDING_HUMAN_REVIEW (scored) and
PENDING_MANUAL_ASSESSMENT (model unavailable / SHAP failure) applications.

Security / audit:
  - admin is NOT a reviewer (separation of duties — D07).
  - Every read of applicant data is audited.
  - assessment_text: immutable once written (INSERT only, no UPDATE path).
  - model_shown_at is set server-side only; client cannot supply it.
"""
import uuid
from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field
from sqlalchemy import text
from sqlalchemy.orm import Session
from .. import audit
from ..db import get_db
from ..deps import CurrentUser, require_roles
from ..state_machine import Actor, IllegalTransition, apply_transition

router = APIRouter(prefix="/officer", tags=["officer"])
officer_only = require_roles("officer")  # admin intentionally excluded: D07

PROTOTYPE_NOTE = (
    "PROTOTYPE SYSTEM — This is a risk estimate, not a lending decision. "
    "TARGET indicates historical payment difficulties in training data."
)

# States that an officer can pick from the queue
_QUEUE_STATES = ("PENDING_HUMAN_REVIEW", "PENDING_MANUAL_ASSESSMENT")


# ── Pydantic bodies ───────────────────────────────────────────────────────────

class AssessBody(BaseModel):
    assessment_text: str = Field(
        ...,
        min_length=10,
        description=(
            "Officer's independent written assessment of the application, "
            "based on raw applicant data ONLY (before model output). "
            "Minimum 10 characters."
        ),
    )


class OutcomeBody(BaseModel):
    decision: str = Field(..., pattern="^(APPROVED|DECLINED|REFERRED)$")
    rationale: str = Field(
        ...,
        min_length=10,
        description=(
            "Rationale for the decision. Must be at least 10 characters. "
            "Mandatory for DECLINED and REFERRED decisions."
        ),
    )


# ── Helpers ───────────────────────────────────────────────────────────────────

def _uuid(v: str):
    try:
        return uuid.UUID(v)
    except ValueError:
        raise HTTPException(404, "Application not found")


def _get_app(db: Session, aid: uuid.UUID) -> dict:
    """Fetch application + latest data version + borrower loan count; 404 if not found."""
    r = db.execute(
        text("""
            SELECT a.id, a.status, v.version_no, v.data, v.feature_schema_version, a.applicant_id
            FROM applications a
            JOIN application_data_versions v
              ON v.application_id = a.id AND v.version_no = a.current_version_no
            WHERE a.id = :i
        """),
        {"i": aid},
    ).first()
    if not r:
        raise HTTPException(404, "Application not found")
    applicant_id = r[5]
    prior_apps = db.execute(
        text("SELECT count(*) FROM applications WHERE applicant_id=:u AND id<>:a"),
        {"u": applicant_id, "a": aid},
    ).scalar() or 0
    prior_loans = db.execute(
        text("""
            SELECT count(*)
            FROM outcomes o
            JOIN applications a ON a.id = o.application_id
            WHERE a.applicant_id = :u AND a.id <> :a AND o.decision = 'APPROVED'
        """),
        {"u": applicant_id, "a": aid},
    ).scalar() or 0
    total_loans = db.execute(
        text("""
            SELECT count(*)
            FROM outcomes o
            JOIN applications a ON a.id = o.application_id
            WHERE a.applicant_id = :u AND o.decision = 'APPROVED'
        """),
        {"u": applicant_id},
    ).scalar() or 0
    return {
        "id": str(r[0]),
        "status": r[1],
        "data_version": r[2],
        "data": r[3],
        "feature_schema_version": r[4],
        "applicant_id": str(applicant_id),
        "applicant_ref": str(applicant_id)[:8],
        "loan_history": {
            "has_prior_applications": prior_apps > 0,
            "has_prior_loan": prior_loans > 0,
            "prior_applications_count": int(prior_apps),
            "prior_approved_loans_count": int(prior_loans),
            "total_loans_held": int(total_loans),
        },
    }


# ── Queue ─────────────────────────────────────────────────────────────────────

@router.get("/applications")
def queue(
    status: str | None = None,
    user: CurrentUser = Depends(officer_only),
    db: Session = Depends(get_db),
):
    """Return applications awaiting human review (plus SUBMITTED when unfiltered)."""
    states = [status] if status else [*_QUEUE_STATES, "SUBMITTED"]
    rows = db.execute(
        text("""
            SELECT id, status, created_at, current_version_no, updated_at, applicant_id
            FROM applications
            WHERE status = ANY(:states)
            ORDER BY created_at
        """),
        {"states": states},
    ).all()
    return [
        {
            "id": str(r[0]),
            "status": r[1],
            "created_at": r[2].isoformat(),
            "data_version": r[3],
            "updated_at": r[4].isoformat() if r[4] else r[2].isoformat(),
            "applicant_ref": str(r[5])[:8],
        }
        for r in rows
    ]


@router.get("/applications/{app_id}/versions")
def application_versions(
    app_id: str,
    user: CurrentUser = Depends(officer_only),
    db: Session = Depends(get_db),
):
    """Return all immutable data versions for an application (newest first)."""
    aid = _uuid(app_id)
    _get_app(db, aid)
    rows = db.execute(
        text("""
            SELECT v.version_no, v.data, v.feature_schema_version, v.reason, v.created_at,
                   u.role AS created_by_role
            FROM application_data_versions v
            JOIN users u ON u.id = v.created_by
            WHERE v.application_id = :a
            ORDER BY v.version_no DESC
        """),
        {"a": aid},
    ).all()
    return [
        {
            "version_no": r[0],
            "data": r[1],
            "feature_schema_version": r[2],
            "reason": r[3],
            "created_at": r[4].isoformat(),
            "created_by_role": r[5],
        }
        for r in rows
    ]


@router.get("/analytics")
def queue_analytics(
    user: CurrentUser = Depends(officer_only),
    db: Session = Depends(get_db),
):
    """Aggregate portfolio & queue metrics for officer workbench charts."""
    by_ver = db.execute(
        text("SELECT current_version_no, count(*) FROM applications GROUP BY current_version_no ORDER BY current_version_no")
    ).all()
    by_status = db.execute(
        text("SELECT status, count(*) FROM applications GROUP BY status ORDER BY count(*) DESC")
    ).all()
    by_decision = db.execute(
        text("SELECT decision, count(*) FROM outcomes GROUP BY decision ORDER BY count(*) DESC")
    ).all()
    hist = db.execute(
        text("""
            SELECT
              CASE
                WHEN probability < 0.05 THEN '0–5%'
                WHEN probability < 0.12 THEN '5–12%'
                WHEN probability < 0.25 THEN '12–25%'
                ELSE '25%+'
              END AS bucket,
              count(*)
            FROM model_predictions
            GROUP BY bucket
        """)
    ).all()
    bucket_order = ["0–5%", "5–12%", "12–25%", "25%+"]
    hist_map = {r[0]: int(r[1]) for r in hist}
    return {
        "by_version": [{"version": f"v{r[0]}", "count": int(r[1])} for r in by_ver],
        "by_status": [{"status": r[0], "count": int(r[1])} for r in by_status],
        "by_decision": [{"decision": r[0], "count": int(r[1])} for r in by_decision],
        "risk_histogram": [{"bucket": b, "count": hist_map.get(b, 0)} for b in bucket_order],
    }


# ── Step A: view applicant data ───────────────────────────────────────────────

@router.get("/applications/{app_id}")
def view_application(
    app_id: str,
    user: CurrentUser = Depends(officer_only),
    db: Session = Depends(get_db),
):
    """Step A: officer views applicant raw data. Audited. No model output here."""
    aid = _uuid(app_id)
    app = _get_app(db, aid)

    # Transition to HUMAN_REVIEW_IN_PROGRESS when officer picks up the case
    if app["status"] in _QUEUE_STATES:
        try:
            apply_transition(db, aid, "HUMAN_REVIEW_IN_PROGRESS", Actor(user.id, "officer"),
                             payload={"picked_up_by": str(user.id)})
            db.flush()
            app["status"] = "HUMAN_REVIEW_IN_PROGRESS"
        except IllegalTransition:
            pass  # Already in progress — no-op

    audit.record(db, actor_id=user.id, actor_role="officer",
                 action="application.viewed", entity_type="application", entity_id=aid,
                 payload={"data_version": app["data_version"]})
    db.commit()

    asmt = db.execute(
        text("SELECT assessment_text FROM officer_assessments WHERE application_id=:a AND officer_id=:o"),
        {"a": aid, "o": user.id},
    ).first()
    viewed = db.execute(
        text("SELECT 1 FROM model_output_views WHERE application_id=:a AND officer_id=:o"),
        {"a": aid, "o": user.id},
    ).first()
    out = db.execute(
        text("SELECT decision, rationale FROM outcomes WHERE application_id=:a"),
        {"a": aid},
    ).first()

    return {
        **app,
        "review_progress": {
            "has_assessment": asmt is not None,
            "assessment_text": asmt[0] if asmt else None,
            "has_viewed_model": viewed is not None,
            "has_outcome": out is not None,
            "outcome": {"decision": out[0], "rationale": out[1]} if out else None,
        },
        "prototype_disclaimer": PROTOTYPE_NOTE,
    }


# ── Step B: submit independent assessment ────────────────────────────────────

@router.post("/applications/{app_id}/assess", status_code=201)
def submit_assessment(
    app_id: str,
    body: AssessBody,
    user: CurrentUser = Depends(officer_only),
    db: Session = Depends(get_db),
):
    """Step B: officer submits independent written assessment BEFORE model output.

    This record is immutable once written (INSERT only). A second call by the
    same officer returns 409.
    """
    aid = _uuid(app_id)
    app = _get_app(db, aid)

    if app["status"] not in ("HUMAN_REVIEW_IN_PROGRESS", "PENDING_MANUAL_ASSESSMENT"):
        raise HTTPException(
            409,
            f"Assessment can only be submitted when application is in "
            f"HUMAN_REVIEW_IN_PROGRESS or PENDING_MANUAL_ASSESSMENT (currently '{app['status']}')",
        )

    # Check for duplicate (same officer + same application)
    existing = db.execute(
        text("SELECT id FROM officer_assessments WHERE application_id=:a AND officer_id=:o"),
        {"a": aid, "o": user.id},
    ).first()
    if existing:
        raise HTTPException(
            409,
            "An assessment has already been submitted by this officer for this application. "
            "Assessments are immutable.",
        )

    assessment_id = db.execute(
        text("""
            INSERT INTO officer_assessments (application_id, officer_id, assessment_text)
            VALUES (:a, :o, :t)
            RETURNING id, submitted_at
        """),
        {"a": aid, "o": user.id, "t": body.assessment_text},
    ).first()

    audit.record(db, actor_id=user.id, actor_role="officer",
                 action="assessment.submitted", entity_type="application", entity_id=aid,
                 payload={"assessment_id": str(assessment_id[0])})
    db.commit()

    return {
        "assessment_id": str(assessment_id[0]),
        "application_id": app_id,
        "submitted_at": assessment_id[1].isoformat(),
        "message": (
            "Assessment recorded. You may now view the model output "
            "by calling GET /officer/applications/{id}/model-output."
        ),
    }


# ── Step C: view model output (only after assessment submitted) ───────────────

@router.get("/applications/{app_id}/model-output")
def get_model_output(
    app_id: str,
    user: CurrentUser = Depends(officer_only),
    db: Session = Depends(get_db),
):
    """Step C: reveal model output to officer.

    Enforces T-S3-02: 403 if no prior assessment has been submitted by this officer.
    Logs view timestamp in model_output_views (immutable; used by outcome endpoint).
    """
    aid = _uuid(app_id)
    app = _get_app(db, aid)

    # T-S3-02: must have submitted assessment first
    assessment = db.execute(
        text("SELECT id FROM officer_assessments WHERE application_id=:a AND officer_id=:o"),
        {"a": aid, "o": user.id},
    ).first()
    if not assessment:
        raise HTTPException(
            403,
            "You must submit your independent assessment before viewing the model output. "
            "POST to /officer/applications/{id}/assess first.",
        )

    # Log the view (INSERT ... ON CONFLICT DO NOTHING → idempotent)
    db.execute(
        text("""
            INSERT INTO model_output_views (application_id, officer_id)
            VALUES (:a, :o)
            ON CONFLICT (application_id, officer_id) DO NOTHING
        """),
        {"a": aid, "o": user.id},
    )

    # Fetch prediction + explanation + model release metadata (including code & banking rules)
    pred_row = db.execute(
        text("""
            SELECT p.id, p.probability, p.predicted_class, p.out_of_domain_flag,
                   p.threshold_used, p.feature_schema_version,
                   e.applicant_text, e.explanation_ok, e.shap_values,
                   e.template_version, p.created_at,
                   e.base_value, e.additivity_error,
                   mr.id, mr.version_tag, mr.model_type, mr.code_commit,
                   mr.code_provenance, mr.banking_rules
            FROM model_predictions p
            LEFT JOIN explanations e ON e.prediction_id = p.id
            LEFT JOIN model_releases mr ON mr.id = p.model_release_id
            WHERE p.application_id = :a
            ORDER BY p.created_at DESC
            LIMIT 1
        """),
        {"a": aid},
    ).first()

    audit.record(db, actor_id=user.id, actor_role="officer",
                 action="model_output.viewed", entity_type="application", entity_id=aid,
                 payload={"assessment_id": str(assessment[0])})
    db.commit()

    if not pred_row:
        # PENDING_MANUAL_ASSESSMENT — no model output exists
        return {
            "application_id": app_id,
            "model_output_available": False,
            "message": (
                "No model output is available for this application "
                "(it was routed to manual assessment). "
                "Please use your independent assessment to record an outcome."
            ),
            "prototype_disclaimer": PROTOTYPE_NOTE,
        }

    default_code_prov = {
        "entry_point": "backend/app/routers/system_pipeline.py:run_pipeline_for_application",
        "scoring_module": "ml/predict/service.py:predict",
        "feature_module": "ml/features/derived.py:compute_derived",
        "explainer_module": "ml/explain/shap_explainer.py:explain_prediction",
        "decision_rule": "predicted_class = int(probability >= threshold_used)",
    }
    default_banking_rules = {
        "rules_version": "br-operational-v1",
        "decision_threshold": pred_row[4],
        "cost_policy": "Equal FN:FP cost (1.0 : 1.0) on calibrated validation probabilities (L23)",
        "schema_version": pred_row[5],
        "excluded_attributes": ["CODE_GENDER", "DAYS_BIRTH", "EXT_SOURCE_1", "EXT_SOURCE_2", "EXT_SOURCE_3"],
        "ood_policy": "Route to PENDING_MANUAL_ASSESSMENT if >20% numeric fields outside training IQR×3",
        "shap_policy": "Route to PENDING_MANUAL_ASSESSMENT if |sum(shap) + base - log_odds| >= 1e-3",
    }

    out_row = db.execute(
        text("SELECT decision FROM outcomes WHERE application_id=:a"), {"a": aid}
    ).first()
    from .policies import get_active_policy
    from ml.policies.evaluator import evaluate_policies
    pol_ver, pol_rules = get_active_policy(db)
    policy_eval = evaluate_policies(
        app["data"],
        probability=pred_row[1],
        threshold_used=pred_row[4],
        out_of_domain_flag=bool(pred_row[3]),
        explanation_ok=pred_row[7],
        outcome_decision=out_row[0] if out_row else None,
        policy_version=pol_ver,
        rules=pol_rules,
    )

    return {
        "application_id": app_id,
        "model_output_available": True,
        "prediction": {
            "probability": pred_row[1],
            "predicted_class": pred_row[2],
            "out_of_domain_flag": pred_row[3],
            "threshold_used": pred_row[4],
            "feature_schema_version": pred_row[5],
        },
        "model_release": {
            "id": str(pred_row[13]) if pred_row[13] else None,
            "version_tag": pred_row[14],
            "model_type": pred_row[15],
            "code_commit": pred_row[16],
        },
        "code_provenance": pred_row[17] if pred_row[17] else default_code_prov,
        "banking_rules": pred_row[18] if pred_row[18] else default_banking_rules,
        "policy_evaluation": policy_eval,
        "explanation": {
            "applicant_text": pred_row[6],
            "explanation_ok": pred_row[7],
            "shap_values": pred_row[8],     # raw SHAP given to officer (not applicant)
            "template_version": pred_row[9],
            "base_value": pred_row[11],
            "additivity_error": pred_row[12],
        },
        "model_viewed_at": pred_row[10].isoformat() if pred_row[10] else None,
        "prototype_disclaimer": PROTOTYPE_NOTE,
    }


# ── Step D: record final outcome ──────────────────────────────────────────────

@router.post("/applications/{app_id}/outcome", status_code=201)
def record_outcome(
    app_id: str,
    body: OutcomeBody,
    user: CurrentUser = Depends(officer_only),
    db: Session = Depends(get_db),
):
    """Step D: record final lending outcome after model output has been viewed.

    Enforces T-S3-03: 403 if model output has not been viewed (or if manual
    assessment and no model existed — still must have submitted Step B assessment).
    """
    aid = _uuid(app_id)
    app = _get_app(db, aid)

    if app["status"] != "HUMAN_REVIEW_IN_PROGRESS":
        raise HTTPException(
            409,
            f"Outcome can only be recorded when status is HUMAN_REVIEW_IN_PROGRESS "
            f"(currently '{app['status']}')",
        )

    # T-S3-02: assessment must exist
    assessment = db.execute(
        text("SELECT id FROM officer_assessments WHERE application_id=:a AND officer_id=:o"),
        {"a": aid, "o": user.id},
    ).first()
    if not assessment:
        raise HTTPException(
            403,
            "You must submit your independent assessment before recording an outcome.",
        )

    # T-S3-03: model output must have been viewed (unless it was a manual-assessment case)
    view_row = db.execute(
        text("SELECT viewed_at FROM model_output_views WHERE application_id=:a AND officer_id=:o"),
        {"a": aid, "o": user.id},
    ).first()

    # Check whether a model prediction exists for this application
    has_prediction = db.execute(
        text("SELECT 1 FROM model_predictions WHERE application_id=:a LIMIT 1"),
        {"a": aid},
    ).first()

    if has_prediction and not view_row:
        raise HTTPException(
            403,
            "You must view the model output before recording an outcome. "
            "GET /officer/applications/{id}/model-output first.",
        )

    # Check no duplicate outcome
    existing_outcome = db.execute(
        text("SELECT id FROM outcomes WHERE application_id=:a"),
        {"a": aid},
    ).first()
    if existing_outcome:
        raise HTTPException(409, "An outcome has already been recorded for this application.")

    model_shown_at = view_row[0] if view_row else None

    outcome_id = db.execute(
        text("""
            INSERT INTO outcomes
              (application_id, officer_id, officer_assessment_id,
               decision, rationale, model_shown_at)
            VALUES (:a, :o, :asmt, :d, :r, :ms)
            RETURNING id, recorded_at
        """),
        {
            "a": aid, "o": user.id,
            "asmt": assessment[0],
            "d": body.decision, "r": body.rationale,
            "ms": model_shown_at,
        },
    ).first()

    # State machine: HUMAN_REVIEW_IN_PROGRESS → OUTCOME_RECORDED
    apply_transition(db, aid, "OUTCOME_RECORDED", Actor(user.id, "officer"),
                     payload={"decision": body.decision, "outcome_id": str(outcome_id[0])})

    # Notify the applicant
    app_owner = db.execute(
        text("SELECT applicant_id FROM applications WHERE id=:i"), {"i": aid}
    ).scalar()
    if app_owner:
        import json
        db.execute(
            text("""
                INSERT INTO notifications (user_id, application_id, event_type, payload)
                VALUES (:u, :a, 'outcome.recorded', CAST(:p AS jsonb))
            """),
            {"u": app_owner, "a": aid,
             "p": json.dumps({"decision": body.decision, "outcome_id": str(outcome_id[0])})},
        )

    audit.record(db, actor_id=user.id, actor_role="officer",
                 action="outcome.recorded", entity_type="application", entity_id=aid,
                 payload={"outcome_id": str(outcome_id[0]), "decision": body.decision,
                          "assessment_id": str(assessment[0])})
    db.commit()

    return {
        "outcome_id": str(outcome_id[0]),
        "application_id": app_id,
        "decision": body.decision,
        "recorded_at": outcome_id[1].isoformat(),
        "prototype_disclaimer": PROTOTYPE_NOTE,
    }


# ── Stage 4: Challenges, Model Releases & Rollback Proposals ──────────────────

class ChallengeReviewBody(BaseModel):
    status: str = Field(..., pattern="^(UNDER_HUMAN_REVIEW|RESOLVED_UPHELD|RESOLVED_OVERTURNED|ESCALATED_ROLLBACK)$")
    reviewer_notes: str = Field(..., min_length=10, max_length=2000)


class RollbackProposalBody(BaseModel):
    flagged_release_id: str
    target_release_id: str
    discrepancy_summary: str = Field(..., min_length=10, max_length=2000)
    challenge_id: str | None = None


@router.get("/challenges")
def list_challenges(
    user: CurrentUser = Depends(officer_only),
    db: Session = Depends(get_db),
):
    """List customer challenges with full applicant data, model conclusion, and provenance."""
    rows = db.execute(
        text("""
            SELECT c.id, c.application_id, c.challenge_reason, c.status,
                   c.reviewer_notes, c.created_at, c.resolved_at,
                   a.current_version_no, a.status AS app_status, a.applicant_id,
                   p.probability, mr.version_tag,
                   v.data, p.predicted_class, p.threshold_used, p.out_of_domain_flag,
                   e.applicant_text, e.shap_values,
                   mr.id, mr.code_commit, mr.code_provenance, mr.banking_rules,
                   o.decision, o.rationale
            FROM decision_challenges c
            JOIN applications a ON a.id = c.application_id
            JOIN application_data_versions v
              ON v.application_id = a.id AND v.version_no = a.current_version_no
            LEFT JOIN model_predictions p ON p.id = c.prediction_id
            LEFT JOIN explanations e ON e.prediction_id = p.id
            LEFT JOIN model_releases mr ON mr.id = c.model_release_id
            LEFT JOIN outcomes o ON o.application_id = a.id
            ORDER BY (c.status = 'OPEN') DESC, c.created_at DESC
        """)
    ).all()
    from .policies import get_active_policy
    from ml.policies.evaluator import evaluate_policies
    pol_ver, pol_rules = get_active_policy(db)

    return [
        {
            "id": str(r[0]),
            "application_id": str(r[1]),
            "challenge_reason": r[2],
            "status": r[3],
            "reviewer_notes": r[4],
            "created_at": r[5].isoformat(),
            "resolved_at": r[6].isoformat() if r[6] else None,
            "data_version": r[7],
            "app_status": r[8],
            "applicant_ref": str(r[9])[:8],
            "probability": r[10],
            "model_version": r[11],
            "applicant_data": r[12],
            "predicted_class": r[13],
            "threshold_used": r[14],
            "out_of_domain_flag": r[15],
            "explanation_text": r[16],
            "shap_values": r[17],
            "model_release_id": str(r[18]) if r[18] else None,
            "code_commit": r[19],
            "code_provenance": r[20],
            "banking_rules": r[21],
            "existing_outcome": {"decision": r[22], "rationale": r[23]} if r[22] else None,
            "policy_evaluation": evaluate_policies(
                r[12],
                probability=r[10],
                threshold_used=r[14],
                out_of_domain_flag=bool(r[15]),
                explanation_ok=r[16] is not None,
                outcome_decision=r[22],
                policy_version=pol_ver,
                rules=pol_rules,
            ),
        }
        for r in rows
    ]


@router.post("/challenges/{challenge_id}/review")
def review_challenge(
    challenge_id: str,
    body: ChallengeReviewBody,
    user: CurrentUser = Depends(officer_only),
    db: Session = Depends(get_db),
):
    """Officer reviews/resolves a customer's challenge and notifies the customer."""
    cid = _uuid(challenge_id)
    row = db.execute(
        text("SELECT application_id, applicant_id FROM decision_challenges WHERE id=:i"),
        {"i": cid},
    ).first()
    if not row:
        raise HTTPException(404, "Challenge not found")

    db.execute(
        text("""
            UPDATE decision_challenges
               SET status = :s,
                   reviewer_id = :o,
                   reviewer_notes = :n,
                   resolved_at = CASE WHEN :s IN ('RESOLVED_UPHELD','RESOLVED_OVERTURNED') THEN now() ELSE resolved_at END
             WHERE id = :i
        """),
        {"s": body.status, "o": user.id, "n": body.reviewer_notes.strip(), "i": cid},
    )
    import json
    db.execute(
        text("""
            INSERT INTO notifications (user_id, application_id, event_type, payload)
            VALUES (:u, :a, 'challenge.reviewed', CAST(:p AS jsonb))
        """),
        {
            "u": row[1],
            "a": row[0],
            "p": json.dumps({"challenge_id": challenge_id, "status": body.status}),
        },
    )
    audit.record(
        db, actor_id=user.id, actor_role="officer",
        action="challenge.reviewed", entity_type="application", entity_id=row[0],
        payload={"challenge_id": challenge_id, "status": body.status},
    )
    db.commit()
    return {"id": challenge_id, "status": body.status}


@router.get("/releases")
def list_model_releases(
    user: CurrentUser = Depends(officer_only),
    db: Session = Depends(get_db),
):
    """List registered model releases and their approval status."""
    rows = db.execute(
        text("""
            SELECT id, version_tag, approval_status, model_type, code_commit,
                   feature_schema_version, created_at
            FROM model_releases
            ORDER BY created_at DESC
        """)
    ).all()
    return [
        {
            "id": str(r[0]),
            "version_tag": r[1],
            "approval_status": r[2],
            "model_type": r[3],
            "code_commit": r[4],
            "feature_schema_version": r[5],
            "created_at": r[6].isoformat(),
        }
        for r in rows
    ]


@router.post("/rollbacks", status_code=201)
def propose_rollback(
    body: RollbackProposalBody,
    user: CurrentUser = Depends(officer_only),
    db: Session = Depends(get_db),
):
    """Officer escalates a discrepant model version to higher authorities and suggests rollback."""
    fid = _uuid(body.flagged_release_id)
    tid = _uuid(body.target_release_id)
    if fid == tid:
        raise HTTPException(400, "Target rollback release must differ from flagged release")
    cid = _uuid(body.challenge_id) if body.challenge_id else None

    pid = db.execute(
        text("""
            INSERT INTO rollback_proposals
              (flagged_release_id, target_release_id, proposed_by, challenge_id, discrepancy_summary)
            VALUES (:f, :t, :o, :c, :s)
            RETURNING id, created_at
        """),
        {"f": fid, "t": tid, "o": user.id, "c": cid, "s": body.discrepancy_summary.strip()},
    ).first()

    if cid:
        db.execute(
            text("UPDATE decision_challenges SET status='ESCALATED_ROLLBACK', reviewer_id=:o WHERE id=:c"),
            {"o": user.id, "c": cid},
        )

    audit.record(
        db, actor_id=user.id, actor_role="officer",
        action="rollback.proposed", entity_type="model_release", entity_id=fid,
        payload={"proposal_id": str(pid[0]), "flagged_release_id": str(fid), "target_release_id": str(tid)},
    )
    db.commit()
    return {
        "id": str(pid[0]),
        "status": "PENDING_HIGHER_APPROVAL",
        "created_at": pid[1].isoformat(),
    }


@router.get("/rollbacks")
def list_rollbacks(
    user: CurrentUser = Depends(officer_only),
    db: Session = Depends(get_db),
):
    """List rollback proposals submitted to higher authorities."""
    rows = db.execute(
        text("""
            SELECT r.id, r.status, r.discrepancy_summary, r.decision_notes,
                   r.affected_customers_count, r.reassessed_count, r.created_at, r.decided_at,
                   f.version_tag AS flagged_tag, t.version_tag AS target_tag
            FROM rollback_proposals r
            JOIN model_releases f ON f.id = r.flagged_release_id
            JOIN model_releases t ON t.id = r.target_release_id
            ORDER BY r.created_at DESC
        """)
    ).all()
    return [
        {
            "id": str(r[0]),
            "status": r[1],
            "discrepancy_summary": r[2],
            "decision_notes": r[3],
            "affected_customers_count": r[4],
            "reassessed_count": r[5],
            "created_at": r[6].isoformat(),
            "decided_at": r[7].isoformat() if r[7] else None,
            "flagged_version": r[8],
            "target_version": r[9],
        }
        for r in rows
    ]
