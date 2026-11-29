from datetime import datetime, timezone
from fastapi import Depends, Header, HTTPException
from sqlalchemy import text
from sqlalchemy.orm import Session
from .db import get_db
from .security import token_hash
from .state_machine import Actor


class CurrentUser(Actor):
    pass


def current_user(authorization: str | None = Header(default=None), db: Session = Depends(get_db)) -> CurrentUser:
    if not authorization or not authorization.lower().startswith("bearer "):
        raise HTTPException(401, "Authentication required")
    r = db.execute(text("""SELECT u.id,u.role,u.is_active,s.expires_at,s.revoked_at,s.id FROM sessions s
                           JOIN users u ON u.id=s.user_id WHERE s.token_hash=:h"""),
                   {"h": token_hash(authorization[7:].strip())}).first()
    if not r or r[4] is not None or r[3] <= datetime.now(timezone.utc) or not r[2]:
        raise HTTPException(401, "Invalid or expired session")
    u = CurrentUser(id=r[0], role=r[1])
    u.session_id = r[5]
    return u


def require_roles(*roles: str):
    """Authorisation is enforced here, on the backend, on every protected route."""
    def dep(u: CurrentUser = Depends(current_user)) -> CurrentUser:
        if u.role not in roles:
            raise HTTPException(403, "Insufficient permissions")
        return u
    return dep
