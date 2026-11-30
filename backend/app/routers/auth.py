from datetime import datetime, timedelta, timezone
from fastapi import APIRouter, Depends, HTTPException, Request
from sqlalchemy import text
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session
from .. import audit
from ..config import get_settings
from ..db import get_db
from ..deps import CurrentUser, current_user
from ..schemas import LoginIn, RegisterIn
from ..security import hash_password, limiter, new_token, verify_password

router = APIRouter(prefix="/auth", tags=["auth"])


@router.post("/register", status_code=201)
def register(body: RegisterIn, db: Session = Depends(get_db)):
    """Self-registration ALWAYS creates an applicant. Officers/admins are created only by an admin."""
    try:
        uid = db.execute(text("INSERT INTO users(email,password_hash,role) VALUES(:e,:p,'applicant') RETURNING id"),
                         {"e": body.email, "p": hash_password(body.password)}).scalar()
        audit.record(db, actor_id=uid, actor_role="applicant", action="user.registered",
                     entity_type="user", entity_id=uid)
        db.commit()
    except IntegrityError:
        db.rollback()
        # Generic message: do not confirm to a stranger that an e-mail is already registered.
        raise HTTPException(400, "Registration could not be completed")
    return {"id": str(uid), "role": "applicant"}


@router.post("/login")
def login(body: LoginIn, request: Request, db: Session = Depends(get_db)):
    st = get_settings()
    key = f"{request.client.host if request.client else '?'}|{body.email.lower()}"
    if limiter.blocked(key, st.login_max_failures, st.login_window_seconds):
        raise HTTPException(429, "Too many attempts; try again later")
    u = db.execute(text("SELECT id,password_hash,role,is_active FROM users WHERE lower(email)=lower(:e)"),
                   {"e": body.email}).first()
    ok = verify_password(body.password, u[1] if u else None) and bool(u and u[3])
    if not ok:
        limiter.fail(key, st.login_window_seconds)
        # Failure event carries no e-mail (would be personal data in an immutable log).
        audit.record(db, actor_id=None, actor_role="anonymous", action="auth.login_failed", entity_type="session")
        db.commit()
        raise HTTPException(401, "Invalid credentials")
    token, th = new_token()
    exp = datetime.now(timezone.utc) + timedelta(minutes=st.session_ttl_minutes)
    sid = db.execute(text("INSERT INTO sessions(user_id,token_hash,expires_at) VALUES(:u,:h,:x) RETURNING id"),
                     {"u": u[0], "h": th, "x": exp}).scalar()
    audit.record(db, actor_id=u[0], actor_role=u[2], action="auth.login", entity_type="session", entity_id=sid)
    db.commit()
    return {"access_token": token, "token_type": "bearer", "expires_at": exp.isoformat(),
            "role": u[2], "user_id": str(u[0])}


@router.post("/logout")
def logout(user: CurrentUser = Depends(current_user), db: Session = Depends(get_db)):
    db.execute(text("UPDATE sessions SET revoked_at=now() WHERE id=:i"), {"i": user.session_id})
    audit.record(db, actor_id=user.id, actor_role=user.role, action="auth.logout",
                 entity_type="session", entity_id=user.session_id)
    db.commit()
    return {"status": "logged_out"}


@router.get("/me")
def me(user: CurrentUser = Depends(current_user)):
    return {"id": str(user.id), "role": user.role}
