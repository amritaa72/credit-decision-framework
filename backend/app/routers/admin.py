from fastapi import APIRouter, Depends, HTTPException, Query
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
