"""Stage 5 & logic-fix tests: queue visibility, loan_history on create/submit,
PSI/KS drift monitoring & simulation, counterfactuals, and decision reconstruction.
"""
import uuid
import numpy as np
from sqlalchemy import text

from ml.explain.counterfactual import generate_counterfactuals
from ml.monitoring.drift import apply_simulated_drift, compute_psi, evaluate_drift


GOOD_APP = {
    "NAME_CONTRACT_TYPE": "Cash loans",
    "AMT_CREDIT": 250000,
    "AMT_ANNUITY": 15000,
    "AMT_GOODS_PRICE": 220000,
    "AMT_INCOME_TOTAL": 180000,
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
    "FLAG_WORK_PHONE": 1,
    "FLAG_PHONE": 1,
    "FLAG_EMAIL": 1,
    "DAYS_EMPLOYED": -1800,
    "DAYS_ID_PUBLISH": -1200,
    "REG_CITY_NOT_WORK_CITY": 0,
    "LIVE_CITY_NOT_WORK_CITY": 0,
    "OWN_CAR_AGE": 0,
}


def _auth_headers(client, db_session, role: str):
    email = f"s5-{role}-{uuid.uuid4().hex[:6]}@test.com"
    pw = "Stage5Password123!!"
    assert client.post("/auth/register", json={"email": email, "password": pw}).status_code == 201
    if role != "applicant":
        db_session.execute(
            text("UPDATE users SET role=:r WHERE email=:e"),
            {"r": role, "e": email},
        )
        db_session.commit()
    r = client.post("/auth/login", json={"email": email, "password": pw})
    assert r.status_code == 200
    return {"Authorization": f"Bearer {r.json()['access_token']}"}


def test_loan_history_returned_on_create_and_submit(client, db_session):
    h_app = _auth_headers(client, db_session, "applicant")
    r1 = client.post("/applications", json=GOOD_APP, headers=h_app)
    assert r1.status_code == 201
    assert "loan_history" in r1.json()
    assert r1.json()["loan_history"]["has_prior_applications"] is False

    app1_id = r1.json()["id"]
    sub1 = client.post(f"/applications/{app1_id}/submit", headers=h_app)
    assert sub1.status_code == 200
    assert "loan_history" in sub1.json()

    r2 = client.post("/applications", json=GOOD_APP, headers=h_app)
    assert r2.status_code == 201
    assert r2.json()["loan_history"]["has_prior_applications"] is True
    assert r2.json()["loan_history"]["prior_applications_count"] == 1


def test_in_progress_review_remains_in_officer_queue(client, db_session):
    h_app = _auth_headers(client, db_session, "applicant")
    h_off = _auth_headers(client, db_session, "officer")

    app_id = client.post("/applications", json=GOOD_APP, headers=h_app).json()["id"]
    client.post(f"/applications/{app_id}/submit", headers=h_app)
    db_session.execute(
        text("UPDATE applications SET status='PENDING_HUMAN_REVIEW' WHERE id=:i"),
        {"i": uuid.UUID(app_id)},
    )
    db_session.commit()

    # Opening app moves it to HUMAN_REVIEW_IN_PROGRESS
    view_res = client.get(f"/officer/applications/{app_id}", headers=h_off)
    assert view_res.status_code == 200
    assert view_res.json()["status"] == "HUMAN_REVIEW_IN_PROGRESS"

    # Must remain listed in default officer queue until final outcome is recorded
    q_res = client.get("/officer/applications", headers=h_off)
    assert q_res.status_code == 200
    ids = {row["id"]: row["status"] for row in q_res.json()}
    assert ids.get(app_id) == "HUMAN_REVIEW_IN_PROGRESS"


def test_drift_psi_and_monitoring_endpoints(client, db_session):
    h_app = _auth_headers(client, db_session, "applicant")
    h_off = _auth_headers(client, db_session, "officer")
    h_adm = _auth_headers(client, db_session, "admin")

    # Access control: applicant denied
    assert client.get("/monitoring/summary", headers=h_app).status_code == 403
    assert (
        client.post("/monitoring/simulate-drift", json={"scenario": "macro_stress"}, headers=h_app).status_code
        == 403
    )

    # Pure unit drift & simulated drift verification
    base = np.linspace(100_000, 400_000, 100)
    assert compute_psi(base, base) == 0.0
    shifted = apply_simulated_drift([GOOD_APP] * 40, scenario="macro_stress")
    drift_res = evaluate_drift(
        [GOOD_APP] * 40,
        shifted,
        baseline_scores=[0.08] * 40,
        current_scores=[0.28] * 40,
        simulated=True,
        scenario="macro_stress",
    )
    assert drift_res["simulated"] is True
    assert drift_res["overall_status"] == "ALERT"
    assert len(drift_res["alerts"]) >= 1

    # API summary + simulated drift endpoint
    sum_res = client.get("/monitoring/summary", headers=h_off)
    assert sum_res.status_code == 200
    assert "drift" in sum_res.json()

    sim_res = client.post("/monitoring/simulate-drift", json={"scenario": "income_drop"}, headers=h_adm)
    assert sim_res.status_code == 200
    assert sim_res.json()["simulated"] is True
    assert "SIMULATED" in sim_res.json()["disclaimer"]


def test_counterfactuals_helper_and_admin_reconstruction(client, db_session):
    h_app = _auth_headers(client, db_session, "applicant")
    h_adm = _auth_headers(client, db_session, "admin")

    class _DummyModel:
        def predict_proba(self, df):
            credit = float(df["AMT_CREDIT"].iloc[0])
            income = float(df["AMT_INCOME_TOTAL"].iloc[0])
            prob = min(0.85, max(0.02, 0.05 * (credit / max(income, 1))))
            return np.array([[1.0 - prob, prob]])

    cf = generate_counterfactuals(_DummyModel(), GOOD_APP, threshold=0.06, baseline_probability=0.07)
    assert len(cf["suggestions"]) > 0
    assert cf["suggestions"][0]["probability_delta"] < 0

    app_id = client.post("/applications", json=GOOD_APP, headers=h_app).json()["id"]
    # Applicant cannot call admin reconstruction
    assert client.get(f"/admin/applications/{app_id}/reconstruct", headers=h_app).status_code == 403

    rec = client.get(f"/admin/applications/{app_id}/reconstruct", headers=h_adm)
    assert rec.status_code == 200
    body = rec.json()
    assert body["application_id"] == app_id
    assert body["audit_chain_valid"] is True
    assert body["audit_events_for_application"] >= 1
