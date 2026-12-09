import os, subprocess, sys, uuid
from pathlib import Path
import pytest
from dotenv import dotenv_values
from sqlalchemy import create_engine, text

# Auto-load .env from repo root when invoked directly in cmd.exe/PowerShell,
# targeting *_test so plain `python -m pytest tests/ -v` works safely.
_env_path = Path(__file__).resolve().parents[2] / ".env"
if _env_path.exists():
    _vals = dotenv_values(_env_path)
    for _k in ("DATABASE_URL", "OWNER_DATABASE_URL", "AUDIT_HMAC_KEY"):
        if not os.environ.get(_k) and _vals.get(_k):
            _v = _vals[_k]
            if _k in ("DATABASE_URL", "OWNER_DATABASE_URL") and _v.rstrip("/").endswith("/cdf"):
                _v = _v.rstrip("/") + "_test"
            os.environ[_k] = _v

for v in ("DATABASE_URL", "OWNER_DATABASE_URL", "AUDIT_HMAC_KEY"):
    assert os.environ.get(v), f"{v} must be set (see .env.example); tests run against real PostgreSQL"
assert os.environ["DATABASE_URL"].rstrip("/").endswith("_test"), "refusing to run tests on a non-test database"
assert os.environ["OWNER_DATABASE_URL"].rstrip("/").endswith("_test"), "refusing to run tests on a non-test database"
sys.path.insert(0, os.path.dirname(os.path.dirname(__file__)))            # backend/
sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.dirname(__file__))))  # repo root (for ml/)

from fastapi.testclient import TestClient  # noqa: E402
from app.main import app  # noqa: E402
from app.security import limiter  # noqa: E402

BACKEND = os.path.dirname(os.path.dirname(__file__))
PW = "correct-horse-battery"  # synthetic test credential

# ── Minimal valid Home Credit application (all required fields, sensible values) ──
GOOD = {
    "NAME_CONTRACT_TYPE": "Cash loans",
    "AMT_CREDIT": 250000.0,
    "AMT_INCOME_TOTAL": 135000.0,
    "AMT_ANNUITY": 15000.0,
    "AMT_GOODS_PRICE": 220000.0,
    "FLAG_OWN_CAR": "N",
    "FLAG_OWN_REALTY": "Y",
    "OWN_CAR_AGE": None,
    "CNT_CHILDREN": 0,
    "CNT_FAM_MEMBERS": 2.0,
    "NAME_FAMILY_STATUS": "Married",
    "NAME_INCOME_TYPE": "Working",
    "DAYS_EMPLOYED": -1800.0,
    "OCCUPATION_TYPE": "Laborers",
    "ORGANIZATION_TYPE": "Business Entity Type 3",
    "NAME_EDUCATION_TYPE": "Secondary / secondary special",
    "NAME_HOUSING_TYPE": "House / apartment",
    "DAYS_ID_PUBLISH": -2000.0,
    "FLAG_WORK_PHONE": 1,
    "FLAG_PHONE": 0,
    "FLAG_EMAIL": 0,
    "REGION_RATING_CLIENT": 2,
    "REG_CITY_NOT_WORK_CITY": 0,
    "LIVE_CITY_NOT_WORK_CITY": 0,
}


def alembic(*args):
    subprocess.run([sys.executable, "-m", "alembic", "-c", "alembic.ini", *args], cwd=BACKEND, check=True,
                   env=os.environ)


def fresh_db():
    owner = create_engine(os.environ["OWNER_DATABASE_URL"])
    with owner.begin() as c:
        c.execute(text("DROP TABLE IF EXISTS "
                       "monitoring_alerts, monitoring_batches, privacy_requests, correction_requests, "
                       "banking_policy_versions, rollback_proposals, decision_challenges, "
                       "model_output_views, outcomes, officer_assessments, notifications, "
                       "explanations, model_predictions, model_releases, "
                       "audit_events, application_data_versions, applications, sessions, users, "
                       "alembic_version CASCADE"))
        c.execute(text("DROP FUNCTION IF EXISTS audit_events_immutable()"))
    alembic("upgrade", "head")


@pytest.fixture(scope="session", autouse=True)
def _schema():
    fresh_db()


@pytest.fixture(autouse=True)
def _reset_limiter():
    limiter.reset()


@pytest.fixture
def client():
    return TestClient(app, raise_server_exceptions=False)


@pytest.fixture
def owner_engine():
    return create_engine(os.environ["OWNER_DATABASE_URL"])


@pytest.fixture
def app_engine():
    return create_engine(os.environ["DATABASE_URL"])


@pytest.fixture
def db_session(owner_engine):
    """SQLAlchemy Session connected to the owner role (for direct DB manipulation in tests).
    Rolls back any uncommitted work after each test so tests stay isolated.
    """
    from sqlalchemy.orm import Session
    with Session(owner_engine) as session:
        yield session
        session.rollback()


def email():
    return f"{uuid.uuid4().hex[:10]}@example.com"


def register_login(client, role="applicant", owner_engine=None):
    e = email()
    if role == "applicant":
        assert client.post("/auth/register", json={"email": e, "password": PW}).status_code == 201
    else:  # officers/admins are provisioned by an admin; tests insert via an admin account
        admin_tok = _admin_token(client, owner_engine)
        r = client.post("/admin/users", json={"email": e, "password": PW, "role": role},
                        headers={"Authorization": f"Bearer {admin_tok}"})
        assert r.status_code == 201, r.text
    r = client.post("/auth/login", json={"email": e, "password": PW})
    assert r.status_code == 200, r.text
    return {"Authorization": f"Bearer {r.json()['access_token']}"}, e


def _admin_token(client, owner_engine):
    from app.security import hash_password
    e = email()
    with owner_engine.begin() as c:  # bootstrap path = DB owner, mirrors scripts/create_admin.py
        c.execute(text("INSERT INTO users(email,password_hash,role) VALUES(:e,:p,'admin')"),
                  {"e": e, "p": hash_password(PW)})
    return client.post("/auth/login", json={"email": e, "password": PW}).json()["access_token"]
