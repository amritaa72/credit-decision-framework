import json
from fastapi import APIRouter, Depends, Header, HTTPException
from pydantic import BaseModel, Field
from sqlalchemy import text
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session
from .. import audit
from ..db import get_db
from ..deps import CurrentUser, require_roles
from ..schemas import ApplicationData, FEATURE_SCHEMA_VERSION
from ..state_machine import Actor, IllegalTransition, apply_transition

router = APIRouter(prefix="/applications", tags=["applicant"])
applicant_only = require_roles("applicant")


class NewVersionIn(BaseModel):
    data: ApplicationData
    reason: str = Field(min_length=3, max_length=500)


_COLS = """a.id,a.status,a.current_version_no,a.created_at,v.data,v.feature_schema_version,a.applicant_id"""
_JOIN = """FROM applications a JOIN application_data_versions v
           ON v.application_id=a.id AND v.version_no=a.current_version_no"""


def _out(r, db: Session | None = None):
    out = {
        "id": str(r[0]), "status": r[1], "data_version": r[2], "created_at": r[3].isoformat(),
        "data": r[4], "feature_schema_version": r[5],
        "note": "Prototype: a model risk estimate, not a lending decision.",
    }
    if db is not None:
        applicant_id = r[6]
        prior_apps = db.execute(
            text("SELECT count(*) FROM applications WHERE applicant_id=:u AND id<>:a"),
            {"u": applicant_id, "a": r[0]},
        ).scalar() or 0
        prior_loans = db.execute(
            text("""
                SELECT count(*)
                FROM outcomes o
                JOIN applications a ON a.id = o.application_id
                WHERE a.applicant_id = :u AND a.id <> :a AND o.decision = 'APPROVED'
            """),
            {"u": applicant_id, "a": r[0]},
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
        out["loan_history"] = {
            "has_prior_applications": prior_apps > 0,
            "has_prior_loan": prior_loans > 0,
            "prior_applications_count": int(prior_apps),
            "prior_approved_loans_count": int(prior_loans),
            "total_loans_held": int(total_loans),
        }
        pred = db.execute(
            text("""
                SELECT probability, predicted_class, threshold_used, out_of_domain_flag, created_at
                FROM model_predictions
                WHERE application_id = :a
                ORDER BY created_at DESC
                LIMIT 1
            """),
            {"a": r[0]},
        ).first()
        if pred:
            out["model_assessment"] = {
                "probability": pred[0],
                "predicted_class": pred[1],
                "threshold_used": pred[2],
                "out_of_domain_flag": pred[3],
                "assessed_at": pred[4].isoformat(),
            }
        outcome = db.execute(
            text("""
                SELECT decision, rationale, recorded_at
                FROM outcomes
                WHERE application_id = :a
                LIMIT 1
            """),
            {"a": r[0]},
        ).first()
        if outcome:
            out["outcome"] = {
                "decision": outcome[0],
                "rationale": outcome[1],
                "recorded_at": outcome[2].isoformat(),
            }
    return out


def _own(db, app_id, user):
    # 404 (not 403) for someone else's record: do not reveal that the id exists.
    r = db.execute(text(f"SELECT {_COLS} {_JOIN} WHERE a.id=:i AND a.applicant_id=:u"),
                   {"i": app_id, "u": user.id}).first()
    if not r:
        raise HTTPException(404, "Application not found")
    return r


@router.post("", status_code=201)
def create(data: ApplicationData, idempotency_key: str | None = Header(default=None, max_length=100),
           user: CurrentUser = Depends(applicant_only), db: Session = Depends(get_db)):
    if idempotency_key:  # replayed request returns the original, never a duplicate
        r = db.execute(text(f"SELECT {_COLS} {_JOIN} WHERE a.applicant_id=:u AND a.idempotency_key=:k"),
                       {"u": user.id, "k": idempotency_key}).first()
        if r:
            return _out(r)
    try:
        aid = db.execute(text("INSERT INTO applications(applicant_id,status,idempotency_key) "
                              "VALUES(:u,'DRAFT',:k) RETURNING id"), {"u": user.id, "k": idempotency_key}).scalar()
        db.execute(text("""INSERT INTO application_data_versions(application_id,version_no,data,
                           feature_schema_version,created_by,reason)
                           VALUES(:a,1,CAST(:d AS jsonb),:f,:u,'initial submission')"""),
                   {"a": aid, "d": json.dumps(data.model_dump()), "f": FEATURE_SCHEMA_VERSION, "u": user.id})
        audit.record(db, actor_id=user.id, actor_role="applicant", action="application.created",
                     entity_type="application", entity_id=aid,
                     payload={"data_version": 1, "feature_schema": FEATURE_SCHEMA_VERSION})
        db.commit()
    except IntegrityError:  # concurrent duplicate with same idempotency key
        db.rollback()
        r = db.execute(text(f"SELECT {_COLS} {_JOIN} WHERE a.applicant_id=:u AND a.idempotency_key=:k"),
                       {"u": user.id, "k": idempotency_key}).first()
        if r:
            return _out(r)
        raise
    return _out(_own(db, aid, user))


@router.get("")
def list_own(user: CurrentUser = Depends(applicant_only), db: Session = Depends(get_db)):
    rows = db.execute(text(f"SELECT {_COLS} {_JOIN} WHERE a.applicant_id=:u ORDER BY a.created_at DESC"),
                      {"u": user.id}).all()
    return [_out(r, db) for r in rows]


@router.get("/{app_id}")
def get_own(app_id: str, user: CurrentUser = Depends(applicant_only), db: Session = Depends(get_db)):
    return _out(_own(db, _uuid(app_id), user), db)


@router.get("/{app_id}/versions")
def list_versions(app_id: str, user: CurrentUser = Depends(applicant_only), db: Session = Depends(get_db)):
    """Return all immutable data versions for an application (newest first)."""
    aid = _uuid(app_id)
    _own(db, aid, user)
    rows = db.execute(
        text("""
            SELECT version_no, data, feature_schema_version, reason, created_at
            FROM application_data_versions
            WHERE application_id = :a
            ORDER BY version_no DESC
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
        }
        for r in rows
    ]


@router.post("/{app_id}/versions", status_code=403)
def create_version(
    app_id: str,
    body: NewVersionIn,
    user: CurrentUser = Depends(applicant_only),
    db: Session = Depends(get_db),
):
    """Applicants cannot edit an existing submission; they must submit a new loan application."""
    _own(db, _uuid(app_id), user)
    raise HTTPException(
        403,
        "Applications cannot be edited once created. Please submit a new loan application instead.",
    )


@router.post("/{app_id}/submit")
def submit(app_id: str, user: CurrentUser = Depends(applicant_only), db: Session = Depends(get_db)):
    aid = _uuid(app_id)
    _own(db, aid, user)  # ownership check BEFORE any state change
    try:
        apply_transition(db, aid, "SUBMITTED", Actor(user.id, "applicant"))
        db.commit()
    except IllegalTransition as e:
        db.rollback()
        raise HTTPException(409, str(e))
    return _out(_own(db, aid, user))


def _uuid(v: str):
    import uuid
    try:
        return uuid.UUID(v)
    except ValueError:
        raise HTTPException(404, "Application not found")
