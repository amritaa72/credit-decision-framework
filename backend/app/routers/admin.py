import json
import sys
import uuid
from pathlib import Path
from fastapi import APIRouter, Depends, HTTPException, Query
from pydantic import BaseModel, Field
from sqlalchemy import text
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session
from .. import audit
from ..db import get_db
from ..deps import CurrentUser, require_roles
from ..schemas import AdminCreateUserIn
from ..security import hash_password

router = APIRouter(prefix="/admin", tags=["admin"])
admin_only = require_roles("admin")


class RollbackDecisionBody(BaseModel):
    action: str = Field(..., pattern="^(APPROVE|REJECT)$")
    decision_notes: str = Field(..., min_length=5, max_length=2000)


@router.post("/users", status_code=201)
def create_user(body: AdminCreateUserIn, admin: CurrentUser = Depends(admin_only), db: Session = Depends(get_db)):
    try:
        uid = db.execute(text("INSERT INTO users(email,password_hash,role) VALUES(:e,:p,:r) RETURNING id"),
                         {"e": body.email, "p": hash_password(body.password), "r": body.role}).scalar()
        audit.record(db, actor_id=admin.id, actor_role="admin", action="user.created_by_admin",
                     entity_type="user", entity_id=uid, payload={"role": body.role})
        db.commit()
    except IntegrityError:
        db.rollback()
        raise HTTPException(409, "User already exists")
    return {"id": str(uid), "role": body.role}


@router.get("/audit/verify")
def verify(admin: CurrentUser = Depends(admin_only), db: Session = Depends(get_db)):
    return audit.verify(db)


@router.get("/audit/head")
def head(admin: CurrentUser = Depends(admin_only), db: Session = Depends(get_db)):
    return audit.head(db)


@router.get("/audit/events")
def events(limit: int = Query(50, ge=1, le=500), entity_id: str | None = None,
           admin: CurrentUser = Depends(admin_only), db: Session = Depends(get_db)):
    q = "SELECT chain_index,ts,actor_role,action,entity_type,entity_id,payload FROM audit_events"
    p: dict = {"l": limit}
    if entity_id:
        q += " WHERE entity_id=CAST(:e AS uuid)"; p["e"] = entity_id
    rows = db.execute(text(q + " ORDER BY chain_index DESC LIMIT :l"), p).all()
    return [{"i": r[0], "ts": r[1].isoformat(), "role": r[2], "action": r[3], "entity_type": r[4],
             "entity_id": str(r[5]) if r[5] else None, "payload": r[6]} for r in rows]


@router.get("/rollbacks")
def list_rollback_proposals(admin: CurrentUser = Depends(admin_only), db: Session = Depends(get_db)):
    """Higher authority view of all officer-escalated rollback proposals."""
    rows = db.execute(
        text("""
            SELECT r.id, r.status, r.discrepancy_summary, r.decision_notes,
                   r.affected_customers_count, r.reassessed_count, r.created_at, r.decided_at,
                   f.version_tag AS flagged_tag, t.version_tag AS target_tag,
                   r.flagged_release_id, r.target_release_id
            FROM rollback_proposals r
            JOIN model_releases f ON f.id = r.flagged_release_id
            JOIN model_releases t ON t.id = r.target_release_id
            ORDER BY (r.status = 'PENDING_HIGHER_APPROVAL') DESC, r.created_at DESC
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
            "flagged_release_id": str(r[10]),
            "target_release_id": str(r[11]),
        }
        for r in rows
    ]


@router.post("/rollbacks/{proposal_id}/decide")
def decide_rollback(
    proposal_id: str,
    body: RollbackDecisionBody,
    admin: CurrentUser = Depends(admin_only),
    db: Session = Depends(get_db),
):
    """Higher authority approves/rejects rollback; on APPROVE, notifies & re-assesses affected customers."""
    try:
        pid = uuid.UUID(proposal_id)
    except ValueError:
        raise HTTPException(404, "Proposal not found")

    prop = db.execute(
        text("""
            SELECT r.flagged_release_id, r.target_release_id, r.status, r.challenge_id,
                   f.version_tag, t.version_tag
            FROM rollback_proposals r
            JOIN model_releases f ON f.id = r.flagged_release_id
            JOIN model_releases t ON t.id = r.target_release_id
            WHERE r.id = :i
        """),
        {"i": pid},
    ).first()
    if not prop:
        raise HTTPException(404, "Proposal not found")
    if prop[2] != "PENDING_HIGHER_APPROVAL":
        raise HTTPException(409, f"Proposal already {prop[2]}")

    flagged_id, target_id, _, challenge_id, flagged_tag, target_tag = prop

    if body.action == "REJECT":
        db.execute(
            text("""
                UPDATE rollback_proposals
                   SET status='REJECTED', decided_by=:a, decision_notes=:n, decided_at=now()
                 WHERE id=:i
            """),
            {"a": admin.id, "n": body.decision_notes.strip(), "i": pid},
        )
        audit.record(db, actor_id=admin.id, actor_role="admin",
                     action="rollback.rejected", entity_type="model_release", entity_id=flagged_id,
                     payload={"proposal_id": proposal_id})
        db.commit()
        return {"id": proposal_id, "status": "REJECTED", "affected_customers_count": 0, "reassessed_count": 0}

    # 1. Execute controlled model_releases swap via SECURITY DEFINER function
    db.execute(
        text("SELECT execute_model_rollback(:f, :t, :a)"),
        {"f": flagged_id, "t": target_id, "a": admin.id},
    )
    db.flush()

    # 2. Find all applications whose latest prediction used the flagged release
    affected = db.execute(
        text("""
            SELECT DISTINCT ON (p.application_id)
                   p.application_id, a.applicant_id, v.id AS data_version_id, v.data
            FROM model_predictions p
            JOIN applications a ON a.id = p.application_id
            JOIN application_data_versions v
              ON v.application_id = a.id AND v.version_no = a.current_version_no
            WHERE p.model_release_id = :f
            ORDER BY p.application_id, p.created_at DESC
        """),
        {"f": flagged_id},
    ).all()

    repo_root = str(Path(__file__).resolve().parents[3])
    if repo_root not in sys.path:
        sys.path.insert(0, repo_root)
    from ml.predict.service import predict
    from ml.registry.registry import load_approved_model
    from ml.explain.shap_explainer import explain_prediction
    from ml.training.pipeline import NUMERIC_COLS, CATEGORICAL_COLS

    pipeline, metadata = load_approved_model(db)
    reassessed = 0

    for app_id, applicant_id, dv_id, data in affected:
        try:
            res = predict(db, data, application_id=str(app_id), data_version_id=str(dv_id))
            explain_prediction(
                db,
                prediction_id=str(res["prediction_id"]),
                application_id=str(app_id),
                data_version_id=str(dv_id),
                model_release_id=str(res["model_release_id"]),
                pipeline=pipeline,
                shap_background_path=metadata.get("shap_background_path"),
                features=data,
                probability=res["probability"],
                numeric_cols=NUMERIC_COLS,
                categorical_cols=CATEGORICAL_COLS,
            )
            reassessed += 1
        except Exception:
            pass

        db.execute(
            text("""
                INSERT INTO notifications (user_id, application_id, event_type, payload)
                VALUES (:u, :a, 'version.rollback_reassessed', CAST(:p AS jsonb))
            """),
            {
                "u": applicant_id,
                "a": app_id,
                "p": json.dumps({
                    "previous_version": flagged_tag,
                    "new_version": target_tag,
                    "message": (
                        f"Discrepancy identified in model {flagged_tag}. "
                        f"System rolled back to {target_tag} and your application was re-assessed."
                    ),
                }),
            },
        )

    db.execute(
        text("""
            UPDATE rollback_proposals
               SET status='APPROVED_EXECUTED',
                   decided_by=:a,
                   decision_notes=:n,
                   affected_customers_count=:aff,
                   reassessed_count=:rea,
                   decided_at=now()
             WHERE id=:i
        """),
        {"a": admin.id, "n": body.decision_notes.strip(), "aff": len(affected), "rea": reassessed, "i": pid},
    )
    if challenge_id:
        db.execute(
            text("""
                UPDATE decision_challenges
                   SET status='RESOLVED_OVERTURNED',
                       reviewer_notes=COALESCE(reviewer_notes, '') || ' [Resolved via model rollback]',
                       resolved_at=now()
                 WHERE id=:c
            """),
            {"c": challenge_id},
        )

    audit.record(
        db, actor_id=admin.id, actor_role="admin",
        action="rollback.executed", entity_type="model_release", entity_id=target_id,
        payload={
            "proposal_id": proposal_id,
            "flagged_version": flagged_tag,
            "target_version": target_tag,
            "affected_customers": len(affected),
            "reassessed": reassessed,
        },
    )
    db.commit()
    return {
        "id": proposal_id,
        "status": "APPROVED_EXECUTED",
        "affected_customers_count": len(affected),
        "reassessed_count": reassessed,
    }
