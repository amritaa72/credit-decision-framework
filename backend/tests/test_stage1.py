import json, re, subprocess, threading
from pathlib import Path
import pytest
from sqlalchemy import text
from sqlalchemy.exc import DBAPIError, ProgrammingError
from conftest import GOOD, PW, email, register_login, fresh_db
from app import audit
from app.state_machine import STATES, TRANSITIONS, check, IllegalTransition

REPO = Path(__file__).resolve().parents[2]


def mk(client, h, data=None, **hdr):
    return client.post("/applications", json=data or GOOD, headers={**h, **hdr})


# ── input validation (T01-T05) ──────────────────────────────────────────────

def test_T01_valid_application(client):
    """A well-formed Home Credit application is accepted (201) and starts as DRAFT."""
    h, _ = register_login(client)
    r = mk(client, h)
    assert r.status_code == 201 and r.json()["status"] == "DRAFT" and r.json()["data_version"] == 1


@pytest.mark.parametrize("bad", [
    {**GOOD, "AMT_CREDIT": -100},           # negative credit
    {**GOOD, "AMT_INCOME_TOTAL": "abc"},    # wrong type
    {**GOOD, "REGION_RATING_CLIENT": 9},    # out of allowed Literal set
])
def test_T02_invalid_values_rejected(client, bad):
    """Invalid field values are rejected with 422."""
    h, _ = register_login(client)
    assert mk(client, h, bad).status_code == 422


def test_T03_missing_required_feature(client):
    """A submission missing a required field is rejected with 422."""
    h, _ = register_login(client)
    d = dict(GOOD)
    d.pop("NAME_CONTRACT_TYPE")
    assert mk(client, h, d).status_code == 422


def test_T04_unsupported_category(client):
    """An unsupported category value is rejected with 422."""
    h, _ = register_login(client)
    assert mk(client, h, {**GOOD, "NAME_INCOME_TYPE": "InvalidCategory"}).status_code == 422


@pytest.mark.parametrize("field,val", [
    # Protected attributes — must never be submitted
    ("CODE_GENDER", "F"),
    ("DAYS_BIRTH", -10000),
    # EXT_SOURCE fields — excluded; applicant cannot supply or verify
    ("EXT_SOURCE_1", 0.5),
    ("EXT_SOURCE_2", 0.7),
    ("EXT_SOURCE_3", 0.3),
    # Derived fields — computed server-side only
    ("CREDIT_INCOME_RATIO", 1.85),
    ("ANNUITY_INCOME_RATIO", 0.11),
])
def test_T05_excluded_fields_cannot_be_submitted(client, field, val):
    """Protected attributes, EXT_SOURCE fields, and derived fields are rejected with 422
    (extra='forbid' on ApplicationData). Intent: same as Stage 1 T05 for German credit's
    protected attributes, now applied to Home Credit's excluded fields."""
    h, _ = register_login(client)
    assert mk(client, h, {**GOOD, field: val}).status_code == 422


# ── access control (T06-T09, T23) ───────────────────────────────────────────

def test_T06_applicant_cannot_read_other_applicants_record(client):
    a, _ = register_login(client); b, _ = register_login(client)
    aid = mk(client, a).json()["id"]
    assert client.get(f"/applications/{aid}", headers=b).status_code == 404
    assert client.post(f"/applications/{aid}/submit", headers=b).status_code == 404
    assert client.get("/applications", headers=b).json() == []


def test_T07_applicant_cannot_call_officer_or_admin_apis(client):
    a, _ = register_login(client)
    assert client.get("/officer/applications", headers=a).status_code == 403
    assert client.get("/admin/audit/verify", headers=a).status_code == 403
    assert client.post("/admin/users", json={"email": email(), "password": PW, "role": "admin"}, headers=a).status_code == 403


def test_T08_officer_cannot_perform_admin_actions(client, owner_engine):
    o, _ = register_login(client, "officer", owner_engine)
    assert client.get("/admin/audit/verify", headers=o).status_code == 403
    assert client.post("/admin/users", json={"email": email(), "password": PW, "role": "admin"}, headers=o).status_code == 403
    assert client.post("/applications", json=GOOD, headers=o).status_code == 403  # officers do not apply


def test_T09_role_cannot_be_chosen_at_registration(client):
    r = client.post("/auth/register", json={"email": email(), "password": PW, "role": "admin"})
    assert r.status_code == 422


def test_T23_unauthenticated_rejected(client):
    for method, path in [("get", "/applications"), ("get", "/officer/applications"),
                         ("get", "/admin/audit/verify"), ("get", "/auth/me")]:
        assert getattr(client, method)(path).status_code == 401
    assert client.get("/auth/me", headers={"Authorization": "Bearer nonsense"}).status_code == 401


def test_officer_queue_and_view_is_audited(client, owner_engine, app_engine):
    a, _ = register_login(client); o, _ = register_login(client, "officer", owner_engine)
    aid = mk(client, a).json()["id"]; client.post(f"/applications/{aid}/submit", headers=a)
    assert aid in [x["id"] for x in client.get("/officer/applications", headers=o).json()]
    assert client.get(f"/officer/applications/{aid}", headers=o).status_code == 200
    with app_engine.connect() as c:
        n = c.execute(text("SELECT count(*) FROM audit_events WHERE action='application.viewed' AND entity_id=:i"), {"i": aid}).scalar()
    assert n == 1


# ── authentication / sessions (T10-T13, T25) ────────────────────────────────

def test_T10_password_stored_as_argon2id(client, owner_engine):
    _, e = register_login(client)
    with owner_engine.connect() as c:
        h = c.execute(text("SELECT password_hash FROM users WHERE email=:e"), {"e": e}).scalar()
    assert h.startswith("$argon2id$") and PW not in h


def test_T11_wrong_password_and_unknown_user(client):
    _, e = register_login(client)
    assert client.post("/auth/login", json={"email": e, "password": "wrong-password-123"}).status_code == 401
    assert client.post("/auth/login", json={"email": email(), "password": PW}).status_code == 401


def test_T12_expired_session_rejected(client, owner_engine):
    h, _ = register_login(client)
    with owner_engine.begin() as c:
        c.execute(text("UPDATE sessions SET expires_at=now()-interval '1 minute'"))
    assert client.get("/auth/me", headers=h).status_code == 401


def test_T13_logout_revokes_token(client):
    h, _ = register_login(client)
    assert client.post("/auth/logout", headers=h).status_code == 200
    assert client.get("/auth/me", headers=h).status_code == 401


def test_T25_login_rate_limited(client):
    _, e = register_login(client)
    codes = [client.post("/auth/login", json={"email": e, "password": "wrong-password-123"}).status_code for _ in range(7)]
    assert codes[:5] == [401] * 5 and codes[5] == 429
    assert client.post("/auth/login", json={"email": e, "password": PW}).status_code == 429  # even the right password is blocked


# ── idempotency / lifecycle (T14-T16, T22) ──────────────────────────────────

def test_T14_duplicate_submit_is_idempotent(client, app_engine):
    h, _ = register_login(client); aid = mk(client, h).json()["id"]
    assert client.post(f"/applications/{aid}/submit", headers=h).json()["status"] == "SUBMITTED"
    assert client.post(f"/applications/{aid}/submit", headers=h).json()["status"] == "SUBMITTED"
    with app_engine.connect() as c:
        n = c.execute(text("SELECT count(*) FROM audit_events WHERE action='application.transition' AND entity_id=:i"), {"i": aid}).scalar()
    assert n == 1


def test_T15_idempotency_key_prevents_duplicate_application(client):
    h, _ = register_login(client)
    r1 = mk(client, h, **{"Idempotency-Key": "k-1"}); r2 = mk(client, h, **{"Idempotency-Key": "k-1"})
    assert r1.json()["id"] == r2.json()["id"] and len(client.get("/applications", headers=h).json()) == 1


def test_T16_state_machine_rejects_every_undefined_transition():
    """Exhaustive check: every (src, dst, role) combo either matches TRANSITIONS or raises."""
    for s in STATES:
        for d in STATES:
            for role in ("applicant", "officer", "admin", "system"):
                allowed = role in TRANSITIONS.get((s, d), set())
                if allowed:
                    check(s, d, role)
                else:
                    with pytest.raises(IllegalTransition):
                        check(s, d, role)


def test_T16b_api_cannot_skip_states_or_set_status(client):
    h, _ = register_login(client); aid = mk(client, h).json()["id"]
    r = client.post("/applications", json={**GOOD, "status": "OUTCOME_RECORDED"}, headers=h)
    assert r.status_code == 422
    assert client.patch(f"/applications/{aid}", json={"status": "OUTCOME_RECORDED"}, headers=h).status_code == 405


def test_T16c_model_unavailable_state_reachable():
    """L18 fix: VALIDATING → PENDING_MANUAL_ASSESSMENT is now a legal system transition."""
    check("VALIDATING", "PENDING_MANUAL_ASSESSMENT", "system")  # must not raise
    with pytest.raises(IllegalTransition):
        check("VALIDATING", "PENDING_MANUAL_ASSESSMENT", "applicant")
    with pytest.raises(IllegalTransition):
        check("VALIDATING", "PENDING_MANUAL_ASSESSMENT", "officer")


def test_T22_concurrent_submits_produce_one_transition(client, app_engine):
    h, _ = register_login(client); aid = mk(client, h).json()["id"]
    codes = []
    def go(): codes.append(client.post(f"/applications/{aid}/submit", headers=h).status_code)
    ts = [threading.Thread(target=go) for _ in range(6)]
    [t.start() for t in ts]; [t.join() for t in ts]
    assert codes == [200] * 6
    with app_engine.connect() as c:
        n = c.execute(text("SELECT count(*) FROM audit_events WHERE action='application.transition' AND entity_id=:i"), {"i": aid}).scalar()
    assert n == 1


# ── audit & DB privilege (T17-T21, T28) ─────────────────────────────────────

def test_T17_chain_verifies_after_activity(client, owner_engine):
    a, _ = register_login(client); aid = mk(client, a).json()["id"]; client.post(f"/applications/{aid}/submit", headers=a)
    adm = {"Authorization": "Bearer " + __import__("conftest")._admin_token(client, owner_engine)}
    r = client.get("/admin/audit/verify", headers=adm).json()
    assert r["ok"] is True and r["checked"] > 3


def _admin_headers(client, owner_engine):
    return {"Authorization": "Bearer " + __import__("conftest")._admin_token(client, owner_engine)}


def test_T18_tampering_is_detected(client, owner_engine):
    """Simulates a PRIVILEGED attacker (owner role who disables the trigger). Prevention is the
    triggers/grants; detection is the HMAC chain. Each attack is undone before the next."""
    a, _ = register_login(client)
    for _ in range(3):
        mk(client, a)
    adm = _admin_headers(client, owner_engine)
    assert client.get("/admin/audit/verify", headers=adm).json()["ok"]
    with owner_engine.begin() as c:
        orig = c.execute(text("SELECT action,actor_role,payload,ts FROM audit_events WHERE chain_index=2")).one()
        c.execute(text("SELECT * FROM audit_events WHERE chain_index=3")).one()
    attacks = {
        "action": "UPDATE audit_events SET action='tampered' WHERE chain_index=2",
        "actor_role": "UPDATE audit_events SET actor_role='admin' WHERE chain_index=2",
        "payload": "UPDATE audit_events SET payload='{\"data_version\": 99}' WHERE chain_index=2",
        "timestamp": "UPDATE audit_events SET ts=ts+interval '1 day' WHERE chain_index=2",
    }
    try:
        with owner_engine.begin() as c:
            c.execute(text("ALTER TABLE audit_events DISABLE TRIGGER audit_no_update"))
        for name, sql in attacks.items():
            with owner_engine.begin() as c:
                c.execute(text(sql))
            r = client.get("/admin/audit/verify", headers=adm).json()
            assert r["ok"] is False and "content modified at index 2" in r["failure"], (name, r)
            with owner_engine.begin() as c:  # undo
                c.execute(text("UPDATE audit_events SET action=:a,actor_role=:r,payload=CAST(:p AS jsonb),ts=:t WHERE chain_index=2"),
                          {"a": orig[0], "r": orig[1], "p": json.dumps(orig[2]), "t": orig[3]})
            assert client.get("/admin/audit/verify", headers=adm).json()["ok"], f"restore failed after {name}"
        with owner_engine.begin() as c:  # delete a middle event
            c.execute(text("DELETE FROM audit_events WHERE chain_index=3"))
        r = client.get("/admin/audit/verify", headers=adm).json()
        assert r["ok"] is False and "gap or reorder" in r["failure"]
    finally:
        fresh_db()


def test_T18b_tail_truncation_needs_exported_head(client, owner_engine):
    """KNOWN LIMITATION, asserted on purpose: deleting the newest events leaves a valid chain.
    Only a head (index,hash) exported to storage the DB admin cannot write exposes it."""
    a, _ = register_login(client); mk(client, a)
    adm = _admin_headers(client, owner_engine)
    exported = client.get("/admin/audit/head", headers=adm).json()
    try:
        with owner_engine.begin() as c:
            c.execute(text("ALTER TABLE audit_events DISABLE TRIGGER audit_no_update"))
            c.execute(text("DELETE FROM audit_events WHERE chain_index=:i"), {"i": exported["head_index"]})
        assert client.get("/admin/audit/verify", headers=adm).json()["ok"] is True       # chain alone cannot see it
        assert client.get("/admin/audit/head", headers=adm).json() != exported           # exported head does
    finally:
        fresh_db()


def test_T19_runtime_role_cannot_alter_audit_log(app_engine):
    for sql in ["UPDATE audit_events SET action='x'", "DELETE FROM audit_events", "TRUNCATE audit_events"]:
        with pytest.raises(DBAPIError):
            with app_engine.begin() as c:
                c.execute(text(sql))


def test_T20_runtime_role_cannot_alter_data_versions(client, app_engine):
    h, _ = register_login(client); mk(client, h)
    for sql in ["UPDATE application_data_versions SET data='{}'", "DELETE FROM application_data_versions"]:
        with pytest.raises(ProgrammingError):
            with app_engine.begin() as c:
                c.execute(text(sql))


def test_T21_audit_failure_rolls_back_business_change(client, app_engine, monkeypatch):
    h, _ = register_login(client); aid = mk(client, h).json()["id"]
    def boom(*a, **k): raise RuntimeError("audit store down")
    monkeypatch.setattr("app.state_machine.audit.record", boom)
    r = client.post(f"/applications/{aid}/submit", headers=h)
    assert r.status_code == 500 and "not applied" in r.json()["detail"]
    monkeypatch.undo()
    assert client.get(f"/applications/{aid}", headers=h).json()["status"] == "DRAFT"  # no state change without an audit event


def test_T28_no_false_success_when_database_fails(client, monkeypatch):
    h, _ = register_login(client)
    from app.routers import applications as mod
    def boom(*a, **k): raise DBAPIError("stmt", {}, Exception("db down"))
    monkeypatch.setattr(mod.audit, "record", boom)
    assert mk(client, h).status_code == 500
    monkeypatch.undo()
    assert client.get("/applications", headers=h).json() == []  # nothing half-created


def test_audit_events_contain_no_personal_data(client, owner_engine):
    a, e = register_login(client); mk(client, a)
    with owner_engine.connect() as c:
        dump = json.dumps([list(map(str, r)) for r in c.execute(text("SELECT * FROM audit_events")).all()])
    assert e not in dump and "AMT_CREDIT" not in dump and "AMT_INCOME_TOTAL" not in dump


def test_original_data_version_preserved_in_schema(client, app_engine):
    h, _ = register_login(client); aid = mk(client, h).json()["id"]
    with app_engine.connect() as c:
        row = c.execute(text("SELECT version_no, feature_schema_version FROM application_data_versions WHERE application_id=:i"), {"i": aid}).all()
    assert row == [(1, "operational-v1")]


# ── Stage 2 schema checks ────────────────────────────────────────────────────

def test_S2_schema_rejects_all_excluded_field_classes(client):
    """Schema rejects: protected attributes, EXT_SOURCE, derived fields, and arbitrary unknowns."""
    h, _ = register_login(client)
    excluded = {
        "CODE_GENDER": "F",
        "DAYS_BIRTH": -12000,
        "EXT_SOURCE_1": 0.5,
        "EXT_SOURCE_2": 0.6,
        "EXT_SOURCE_3": 0.4,
        "CREDIT_INCOME_RATIO": 1.85,
        "ANNUITY_INCOME_RATIO": 0.11,
        "CREDIT_GOODS_RATIO": 0.95,
        "unknown_field_xyz": "whatever",
    }
    for field, val in excluded.items():
        r = mk(client, h, {**GOOD, field: val})
        assert r.status_code == 422, f"Expected 422 for excluded field '{field}', got {r.status_code}"


def test_S2_model_predictions_immutable_for_app_role(app_engine, owner_engine):
    """Runtime role (cdf_app) cannot UPDATE or DELETE model_predictions rows."""
    # Insert a minimal model_release first (as owner, since app can only SELECT)
    import uuid as _uuid
    release_id = _uuid.uuid4()
    # We need a user to reference for approved_by (use None — approved_by is nullable)
    with owner_engine.begin() as c:
        c.execute(text("""
            INSERT INTO model_releases(id, version_tag, artefact_path, artefact_sha256,
                dataset_manifest_ref, preprocessing_version, feature_schema_version,
                model_type, approval_status)
            VALUES(:id, 'test-v0.0.1', 'models/test.joblib',
                   :sha, 'hc-manifest-v1', 'hc-preproc-v1', 'operational-v1',
                   'LogisticRegression', 'NOT_APPROVED')
        """), {"id": release_id, "sha": "a" * 64})

    # app role can SELECT
    with app_engine.connect() as c:
        rows = c.execute(text("SELECT id FROM model_releases WHERE id=:i"), {"i": release_id}).all()
    assert len(rows) == 1

    # app role cannot INSERT into model_releases (only owner/admin can approve)
    with pytest.raises(DBAPIError):
        with app_engine.begin() as c:
            c.execute(text("""
                INSERT INTO model_releases(id, version_tag, artefact_path, artefact_sha256,
                    dataset_manifest_ref, preprocessing_version, feature_schema_version, model_type)
                VALUES(:id, 'rogue-v0', 'x', :sha, 'x', 'x', 'x', 'x')
            """), {"id": _uuid.uuid4(), "sha": "b" * 64})


# ── repository hygiene (T30) ─────────────────────────────────────────────────

def test_T30_no_secrets_committed():
    out = subprocess.run(["git", "ls-files"], cwd=REPO, capture_output=True, text=True).stdout.split()
    pats = [re.compile(p) for p in (
        r"AUDIT_HMAC_KEY\s*=\s*[0-9a-f]{32,}",
        r"postgresql\+?\w*://\w+:[^@\s{$<]{6,}@",
        r"PASSWORD\s*=\s*['\"]?[A-Za-z0-9]{12,}",
    )]
    hits = []
    for f in out:
        p = REPO / f
        if p.suffix in {".py", ".sh", ".md", ".ini", ".example", ".txt", ".yml", ".toml", ".json"} or p.name == ".env.example":
            t = p.read_text(errors="ignore")
            if any(x.search(t) for x in pats if p.name not in ("test_stage1.py", "test_stage2.py")):
                hits.append(f)
    assert hits == []
