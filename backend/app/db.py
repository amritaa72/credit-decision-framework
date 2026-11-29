from sqlalchemy import create_engine
from sqlalchemy.orm import Session, sessionmaker
from .config import get_settings

_engine = None
_Session = None


def engine():
    global _engine, _Session
    if _engine is None:
        _engine = create_engine(get_settings().database_url, pool_pre_ping=True)
        _Session = sessionmaker(_engine, expire_on_commit=False)
    return _engine


def get_db():
    """One transaction per request. Handlers commit explicitly; anything else rolls back,
    so an error can never leave a half-applied change (and never a false success)."""
    engine()
    with _Session() as s:
        try:
            yield s
        except Exception:
            s.rollback()
            raise
