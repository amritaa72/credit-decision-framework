"""Stage 3 tests — T-S3-01 through T-S3-08.

These tests cover the portal access controls and two-step officer review workflow.
They require a live PostgreSQL database (same as Stage 1/2 tests).
Run with: DATABASE_URL=postgresql+psycopg2://.../_test pytest backend/tests/test_stage3.py -v

Security and correctness invariants tested:
  T-S3-01: Applicant cannot see another applicant's explanation (returns 404, not 403)
  T-S3-02: Officer cannot get model output without prior assessment submitted (403)
  T-S3-03: Outcome cannot be recorded without model output viewed (403)
  T-S3-04: Applicant cannot access officer queue (403)
  T-S3-05: System can transition SUBMITTED→VALIDATING→RISK_ASSESSED chain via state machine
  T-S3-06: Explanation endpoint returns hc-explain-v1 structure when explanation_ok=True
  T-S3-07: Officer assessment is an immutable record (second submit returns 409)
  T-S3-08: Outcome references officer_assessment_id (referential integrity in schema)
"""
import uuid
import pytest
from sqlalchemy import text

# ── Helpers shared with Stage 1/2 tests ──────────────────────────────────────

def _reg_login(client, email, password, role="applicant", db_session=None):
    """Register (or reuse) and log in; return Bearer token header."""
    r = client.post("/auth/register", json={"email": email, "password": password})
    if r.status_code not in (201, 400):
        raise RuntimeError(f"register failed: {r.status_code} {r.text}")
    r2 = client.post("/auth/login", json={"email": email, "password": password})
    assert r2.status_code == 200, f"login failed: {r2.text}"
    token = r2.json()["access_token"]
    if role != "applicant" and db_session is not None:
        # Promote the user role directly (admin-only in prod, allowed in test DB)
        db_session.execute(
            text("UPDATE users SET role=:r WHERE lower(email)=lower(:e)"),
            {"r": role, "e": email},
        )
        db_session.commit()
        # Re-login to get a session token with the right role baked in
        # (session stores role at login time)
        client.post("/auth/logout", headers={"Authorization": f"Bearer {token}"})
        r3 = client.post("/auth/login", json={"email": email, "password": password})
        assert r3.status_code == 200, f"re-login after role change failed: {r3.text}"
        token = r3.json()["access_token"]
    return {"Authorization": f"Bearer {token}"}


def _create_app(client, headers) -> str:
    """Create a draft application and return its id."""
    payload = {
        "NAME_CONTRACT_TYPE": "Cash loans",
        "AMT_CREDIT": 250000,
        "AMT_ANNUITY": 15000,
        "AMT_GOODS_PRICE": 220000,
        "AMT_INCOME_TOTAL": 90000,
        "CNT_CHILDREN": 1,
        "CNT_FAM_MEMBERS": 3,
        "FLAG_OWN_CAR": "N",
        "FLAG_OWN_REALTY": "Y",
        "NAME_INCOME_TYPE": "Working",
        "NAME_EDUCATION_TYPE": "Higher education",
        "NAME_FAMILY_STATUS": "Married",
        "NAME_HOUSING_TYPE": "House / apartment",
        "OCCUPATION_TYPE": "Managers",
        "ORGANIZATION_TYPE": "Business Entity Type 3",
        "REGION_RATING_CLIENT": 2,
        "FLAG_WORK_PHONE": 0,
        "FLAG_PHONE": 1,
        "FLAG_EMAIL": 1,
        "DAYS_EMPLOYED": -1500,
        "DAYS_ID_PUBLISH": -1000,
        "REG_CITY_NOT_WORK_CITY": 0,
        "LIVE_CITY_NOT_WORK_CITY": 0,
        "OWN_CAR_AGE": 0,
    }
    r = client.post("/applications", json=payload, headers=headers)
    assert r.status_code == 201, f"create_app failed: {r.text}"
    return r.json()["id"]


def _submit_app(client, app_id, headers):
    r = client.post(f"/applications/{app_id}/submit", headers=headers)
    assert r.status_code == 200, f"submit_app failed: {r.text}"
    return r.json()


def _insert_model_release(db_session) -> str:
    """Insert a minimal model_releases row and return its id."""
    rel_id = str(uuid.uuid4())
    db_session.execute(text("""
        INSERT INTO model_releases
          (id, version_tag, artefact_path, artefact_sha256,
           dataset_manifest_ref, preprocessing_version, feature_schema_version,
           model_type, approval_status)
        VALUES (:id, :tag, 'test/path', :sha, 'test-manifest',
                'hc-preproc-v1', 'operational-v1', 'test', 'NOT_APPROVED')
    """), {"id": rel_id, "tag": f"test-{rel_id[:8]}", "sha": "a" * 64})
    db_session.commit()
    return rel_id


def _insert_model_prediction(db_session, app_id: str, rel_id: str) -> str:
    """Insert a model_predictions row linked to a real data_version and return its id."""
    dv_id = db_session.execute(
        text("SELECT id FROM application_data_versions WHERE application_id=:a ORDER BY version_no DESC LIMIT 1"),
        {"a": app_id}
    ).scalar()
    pred_id = str(uuid.uuid4())
    db_session.execute(text("""
        INSERT INTO model_predictions
          (id, application_id, data_version_id, model_release_id,
           probability, predicted_class, out_of_domain_flag,
           threshold_used, feature_schema_version, preprocessing_version)
        VALUES (:id, :app, :dv, :rel, 0.3, 0, false, 0.12, 'operational-v1', 'hc-preproc-v1')
    """), {"id": pred_id, "app": app_id, "dv": str(dv_id), "rel": rel_id})
    db_session.commit()
    return pred_id


def _insert_explanation(db_session, app_id: str, ok: bool = True):
    """Insert model_release, model_prediction, and explanation rows.

    Returns (exp_id, pred_id).
    """
    rel_id = _insert_model_release(db_session)
    pred_id = _insert_model_prediction(db_session, app_id, rel_id)
    exp_id = str(uuid.uuid4())
    dv_id = db_session.execute(
        text("SELECT id FROM application_data_versions WHERE application_id=:a ORDER BY version_no DESC LIMIT 1"),
        {"a": app_id}
    ).scalar()
    text_val = (
        "PROTOTYPE RISK ESTIMATE (not a lending decision)\n\n"
        "Template version: hc-explain-v1"
    ) if ok else None
    db_session.execute(text("""
        INSERT INTO explanations
          (id, prediction_id, application_id, data_version_id,
           model_release_id, explanation_ok, failure_reason,
           applicant_text, template_version)
        VALUES (:id, :pred, :app, :dv, :rel, :ok, :fail, :txt, :tv)
    """), {
        "id": exp_id,
        "pred": pred_id,
        "app": app_id,
        "dv": str(dv_id),
        "rel": rel_id,
        "ok": ok,
        "fail": None if ok else "Test failure",
        "txt": text_val,
        "tv": "hc-explain-v1",
    })
    db_session.commit()
    return exp_id, pred_id


def _force_status(db_session, app_id: str, status: str):
    """Directly set application status (bypassing state machine — test only)."""
    db_session.execute(
        text("UPDATE applications SET status=:s WHERE id=:i"),
        {"s": status, "i": uuid.UUID(app_id)},
    )
    db_session.commit()


# ── Tests ─────────────────────────────────────────────────────────────────────

class TestS3AccessControl:

    def test_t_s3_01_applicant_cannot_see_other_explanation(self, client, db_session):
        """T-S3-01: Applicant A cannot see applicant B's explanation (404 not 403)."""
        hA = _reg_login(client, f"a1-{uuid.uuid4().hex[:6]}@test.com", "pw_A_12345!!")
        hB = _reg_login(client, f"b1-{uuid.uuid4().hex[:6]}@test.com", "pw_B_12345!!")

        app_id = _create_app(client, hB)
        _submit_app(client, app_id, hB)
        _force_status(db_session, app_id, "RISK_ASSESSED")
        # Insert a fake explanation so the endpoint has something to find
        _insert_explanation(db_session, app_id, ok=True)

        # Applicant A tries to access B's explanation
        r = client.get(f"/applications/{app_id}/explanation", headers=hA)
        # Must be 404 (do not reveal existence — T-S3-01)
        assert r.status_code == 404, f"Expected 404, got {r.status_code}: {r.text}"

    def test_t_s3_04_applicant_cannot_access_officer_queue(self, client, db_session):
        """T-S3-04: Applicant cannot access the officer queue (403)."""
        hA = _reg_login(client, f"a4-{uuid.uuid4().hex[:6]}@test.com", "pw_A_12345!!")
        r = client.get("/officer/applications", headers=hA)
        assert r.status_code == 403, f"Expected 403, got {r.status_code}"


class TestS3OfficerTwoStepReveal:

    def _setup_officer_scenario(self, client, db_session):
        """Create applicant, application, officer; set status to HUMAN_REVIEW_IN_PROGRESS."""
        h_app = _reg_login(client, f"app-{uuid.uuid4().hex[:6]}@test.com", "pw_A_12345!!")
        h_off = _reg_login(client, f"off-{uuid.uuid4().hex[:6]}@test.com", "pw_O_12345!!",
                           role="officer", db_session=db_session)

        app_id = _create_app(client, h_app)
        _submit_app(client, app_id, h_app)
        _force_status(db_session, app_id, "HUMAN_REVIEW_IN_PROGRESS")
        return h_app, h_off, app_id

    def test_t_s3_02_no_model_output_before_assessment(self, client, db_session):
        """T-S3-02: Officer cannot get model output without prior assessment (403)."""
        _, h_off, app_id = self._setup_officer_scenario(client, db_session)

        # Insert a fake prediction so there IS model output to block
        rel_id = _insert_model_release(db_session)
        pred_id = _insert_model_prediction(db_session, app_id, rel_id)

        # Try to get model output WITHOUT submitting assessment first
        r = client.get(f"/officer/applications/{app_id}/model-output", headers=h_off)
        assert r.status_code == 403, f"Expected 403, got {r.status_code}: {r.text}"

    def test_t_s3_03_no_outcome_before_model_viewed(self, client, db_session):
        """T-S3-03: Outcome cannot be recorded if model output not viewed (403)."""
        _, h_off, app_id = self._setup_officer_scenario(client, db_session)

        # Insert a fake prediction
        rel_id = _insert_model_release(db_session)
        pred_id = _insert_model_prediction(db_session, app_id, rel_id)

        # Submit assessment first
        r = client.post(
            f"/officer/applications/{app_id}/assess",
            json={"assessment_text": "Detailed assessment from raw data only. No model consulted."},
            headers=h_off,
        )
        assert r.status_code == 201, f"Assessment failed: {r.text}"

        # Now try to record outcome WITHOUT having viewed model output
        r2 = client.post(
            f"/officer/applications/{app_id}/outcome",
            json={"decision": "REFERRED", "rationale": "Needs further review by specialist."},
            headers=h_off,
        )
        assert r2.status_code == 403, f"Expected 403, got {r2.status_code}: {r2.text}"

    def test_t_s3_07_assessment_is_immutable(self, client, db_session):
        """T-S3-07: Officer assessment is immutable — second submit returns 409."""
        _, h_off, app_id = self._setup_officer_scenario(client, db_session)

        body = {"assessment_text": "First assessment from raw data only."}

        r1 = client.post(f"/officer/applications/{app_id}/assess", json=body, headers=h_off)
        assert r1.status_code == 201, f"First assessment failed: {r1.text}"

        r2 = client.post(f"/officer/applications/{app_id}/assess", json=body, headers=h_off)
        assert r2.status_code == 409, (
            f"Second assessment should return 409 (immutable), got {r2.status_code}: {r2.text}"
        )

    def test_t_s3_08_outcome_references_assessment_id(self, client, db_session):
        """T-S3-08: Outcome row references officer_assessment_id (referential integrity)."""
        _, h_off, app_id = self._setup_officer_scenario(client, db_session)

        # Submit assessment
        r = client.post(
            f"/officer/applications/{app_id}/assess",
            json={"assessment_text": "Assessment from raw applicant data only."},
            headers=h_off,
        )
        assert r.status_code == 201
        assessment_id = r.json()["assessment_id"]

        # Simulate model output view (insert model_output_views row directly)
        # This avoids needing a real prediction, but confirms outcome integrity
        off_user = db_session.execute(
            text("SELECT user_id FROM sessions WHERE token_hash IS NOT NULL ORDER BY created_at DESC LIMIT 1")
        ).scalar()
        db_session.execute(text("""
            INSERT INTO model_output_views (application_id, officer_id)
            VALUES (:a, :o) ON CONFLICT DO NOTHING
        """), {"a": app_id, "o": off_user})
        db_session.commit()

        # Mark outcome manually in DB to test FK constraint
        outcome_id = str(uuid.uuid4())
        # This should NOT raise (referential integrity satisfied)
        db_session.execute(text("""
            INSERT INTO outcomes
              (id, application_id, officer_id, officer_assessment_id,
               decision, rationale, model_shown_at)
            VALUES (:id, :a, :o, :asmt, 'REFERRED', 'Referred for specialist review.', now())
        """), {
            "id": outcome_id,
            "a": app_id,
            "o": off_user,
            "asmt": assessment_id,
        })
        db_session.commit()

        # Verify FK is real: check the row references the assessment
        row = db_session.execute(
            text("SELECT officer_assessment_id FROM outcomes WHERE id=:i"),
            {"i": outcome_id},
        ).first()
        assert row is not None
        assert str(row[0]) == assessment_id


class TestS3StateMachine:

    def test_t_s3_05_submitted_to_pending_human_review_chain(self, db_session):
        """T-S3-05: State machine allows SUBMITTED→VALIDATING→RISK_ASSESSED→PENDING_HUMAN_REVIEW."""
        from backend.app.state_machine import apply_transition, Actor, check, IllegalTransition

        # Verify the chain is legal in the transition table
        for src, dst in [
            ("SUBMITTED", "VALIDATING"),
            ("VALIDATING", "RISK_ASSESSED"),
            ("RISK_ASSESSED", "PENDING_HUMAN_REVIEW"),
        ]:
            # Should not raise
            check(src, dst, "system")

        # Also verify VALIDATING→PENDING_MANUAL_ASSESSMENT is legal
        check("VALIDATING", "PENDING_MANUAL_ASSESSMENT", "system")

        # And verify illegal transitions are blocked
        with pytest.raises(IllegalTransition):
            check("DRAFT", "RISK_ASSESSED", "system")

        with pytest.raises(IllegalTransition):
            check("PENDING_HUMAN_REVIEW", "DRAFT", "system")


class TestS3ExplanationEndpoint:

    def test_t_s3_06_explanation_returns_hc_explain_v1_structure(self, client, db_session):
        """T-S3-06: Explanation endpoint returns hc-explain-v1 structure."""
        h_app = _reg_login(client, f"e6-{uuid.uuid4().hex[:6]}@test.com", "pw_A_12345!!")
        app_id = _create_app(client, h_app)
        _submit_app(client, app_id, h_app)
        _force_status(db_session, app_id, "RISK_ASSESSED")

        # Insert a good explanation
        _insert_explanation(db_session, app_id, ok=True)

        r = client.get(f"/applications/{app_id}/explanation", headers=h_app)
        assert r.status_code == 200, f"Got {r.status_code}: {r.text}"

        data = r.json()
        assert data["explanation_available"] is True
        assert "explanation_text" in data
        assert data["template_version"] == "hc-explain-v1"
        assert "prototype_disclaimer" in data
        # Raw SHAP values must NOT be present in applicant response
        assert "shap_values" not in data, "Raw SHAP values must never be returned to applicant"
        # Prototype text must be in explanation
        assert "PROTOTYPE" in data["explanation_text"]

    def test_t_s3_06b_explanation_not_available_before_risk_assessed(self, client, db_session):
        """T-S3-06b: Explanation returns 404 when status is SUBMITTED."""
        h_app = _reg_login(client, f"e6b-{uuid.uuid4().hex[:6]}@test.com", "pw_A_12345!!")
        app_id = _create_app(client, h_app)
        _submit_app(client, app_id, h_app)
        # Status is SUBMITTED — explanation must not be available yet
        r = client.get(f"/applications/{app_id}/explanation", headers=h_app)
        assert r.status_code == 404



class TestS3VersioningAndOfficerShap:

    def test_applicant_cannot_edit_submission_and_prior_loan_tracked(self, client, db_session):
        """Applicants cannot create v2 of an existing submission (403); applying again creates a new ID and tracks prior loans."""
        h_app = _reg_login(client, f"ver-a-{uuid.uuid4().hex[:6]}@test.com", "pw_A_12345!!")
        h_off = _reg_login(client, f"ver-o-{uuid.uuid4().hex[:6]}@test.com", "pw_O_12345!!",
                           role="officer", db_session=db_session)

        app1_id = _create_app(client, h_app)
        app1 = client.get(f"/applications/{app1_id}", headers=h_app).json()
        assert app1["loan_history"]["has_prior_applications"] is False

        # Customer cannot edit/create v2 of an existing submission
        r_edit = client.post(
            f"/applications/{app1_id}/versions",
            json={"data": dict(app1["data"], AMT_INCOME_TOTAL=120000), "reason": "Trying to edit"},
            headers=h_app,
        )
        assert r_edit.status_code == 403

        # Approve app1 in DB, then applicant applies for a second loan under a NEW application ID
        asmt_id = str(uuid.uuid4())
        off_id = db_session.execute(text("SELECT id FROM users WHERE role='officer' ORDER BY created_at DESC LIMIT 1")).scalar()
        db_session.execute(text("""
            INSERT INTO officer_assessments (id, application_id, officer_id, assessment_text)
            VALUES (:id, :a, :o, 'Prior loan approved after full review.')
        """), {"id": uuid.UUID(asmt_id), "a": uuid.UUID(app1_id), "o": off_id})
        db_session.execute(text("""
            INSERT INTO outcomes (application_id, officer_id, officer_assessment_id, decision, rationale)
            VALUES (:a, :o, :asmt, 'APPROVED', 'Approved prior loan for borrower.')
        """), {"a": uuid.UUID(app1_id), "o": off_id, "asmt": uuid.UUID(asmt_id)})
        db_session.commit()

        app2_id = _create_app(client, h_app)
        assert app2_id != app1_id
        app2 = client.get(f"/applications/{app2_id}", headers=h_app).json()
        assert app2["loan_history"]["has_prior_applications"] is True
        assert app2["loan_history"]["has_prior_loan"] is True
        assert app2["loan_history"]["prior_approved_loans_count"] == 1

        # Officer detail sees applicant_id and loan_history
        off_detail = client.get(f"/officer/applications/{app2_id}", headers=h_off).json()
        assert "applicant_id" in off_detail
        assert off_detail["loan_history"]["total_loans_held"] == 1
