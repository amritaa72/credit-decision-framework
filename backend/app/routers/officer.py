import uuid
from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy import text
from sqlalchemy.orm import Session
from .. import audit
from ..db import get_db
from ..deps import CurrentUser, require_roles

router = APIRouter(prefix="/officer", tags=["officer"])
officer_only = require_roles("officer")  # admin is intentionally NOT a reviewer: separation of duties


@router.get("/applications")
def queue(status: str = "SUBMITTED", user: CurrentUser = Depends(officer_only), db: Session = Depends(get_db)):
    rows = db.execute(text("SELECT id,status,created_at FROM applications WHERE status=:s ORDER BY created_at"),
                      {"s": status}).all()
    return [{"id": str(r[0]), "status": r[1], "created_at": r[2].isoformat()} for r in rows]


@router.get("/applications/{app_id}")
def detail(app_id: str, user: CurrentUser = Depends(officer_only), db: Session = Depends(get_db)):
    try:
        aid = uuid.UUID(app_id)
    except ValueError:
        raise HTTPException(404, "Application not found")
    r = db.execute(text("""SELECT a.id,a.status,v.version_no,v.data,v.feature_schema_version FROM applications a
                           JOIN application_data_versions v ON v.application_id=a.id AND v.version_no=a.current_version_no
                           WHERE a.id=:i"""), {"i": aid}).first()
    if not r:
        raise HTTPException(404, "Application not found")
    # Reading applicant data is itself an auditable act (who looked at what, when).
    audit.record(db, actor_id=user.id, actor_role="officer", action="application.viewed",
                 entity_type="application", entity_id=aid, payload={"data_version": r[2]})
    db.commit()
    return {"id": str(r[0]), "status": r[1], "data_version": r[2], "data": r[3], "feature_schema_version": r[4]}
