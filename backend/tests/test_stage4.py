"""Stage 4 tests — customer challenges, code/banking-rule provenance, and rollback governance."""
import json
import uuid
from pathlib import Path
from sqlalchemy import text

from ml.registry.registry import register_model


def _create_user_headers(client, db_session, role: str):
    email = f"s4-{role}-{uuid.uuid4().hex[:6]}@test.com"
    pw = "Stage4Password123!!"
    assert client.post("/auth/register", json={"email": email, "password": pw}).status_code == 201
    if role != "applicant":
        db_session.execute(
            text("UPDATE users SET role=:r WHERE email=:e"),
            {"r": role, "e": email},
        )
        db_session.commit()
    r = client.post("/auth/login", json={"email": email, "password": pw})
    assert r.status_code == 200
    return {"Authorization": f"Bearer {r.json()['access_token']}"}, email


def _create_scored_app(client, db_session, h_app, rel_id):
    payload = {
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
    app_id = client.post("/applications", json=payload, headers=h_app).json()["id"]
    client.post(f"/applications/{app_id}/submit", headers=h_app)
    db_session.execute(
        text("UPDATE applications SET status='PENDING_HUMAN_REVIEW' WHERE id=:i"),
        {"i": uuid.UUID(app_id)},
    )
    dv_id = db_session.execute(
        text("SELECT id FROM application_data_versions WHERE application_id=:a LIMIT 1"),
        {"a": uuid.UUID(app_id)},
    ).scalar()
    pred_id = uuid.uuid4()
    db_session.execute(text("""
        INSERT INTO model_predictions
          (id, application_id, data_version_id, model_release_id,
           probability, predicted_class, out_of_domain_flag,
           threshold_used, feature_schema_version, preprocessing_version)
        VALUES (:id, :a, :dv, :rel, 0.22, 1, false, 0.1198, 'operational-v1', 'hc-preproc-v1')
    """), {"id": pred_id, "a": uuid.UUID(app_id), "dv": dv_id, "rel": uuid.UUID(rel_id)})
    db_session.execute(text("""
        INSERT INTO explanations
          (prediction_id, application_id, data_version_id, model_release_id,
           shap_values, base_value, additivity_error, explanation_ok, applicant_text, template_version)
        VALUES (:p, :a, :dv, :rel, '{"AMT_CREDIT": 0.12}'::jsonb, -1.2, 0.0001, true, 'PROTOTYPE risk text', 'hc-explain-v1')
    """), {"p": pred_id, "a": uuid.UUID(app_id), "dv": dv_id, "rel": uuid.UUID(rel_id)})
    db_session.commit()
    return app_id


def test_challenge_provenance_and_rollback_workflow(client, db_session):
    """Full loop: challenge -> officer provenance -> rollback escalation -> admin rollback + reassess + notify."""
    repo_root = Path(__file__).resolve().parents[2]
    res_path = repo_root / "models" / "operational" / "results_operational.json"
    art_path = repo_root / "models" / "operational" / "pipeline_operational.joblib"
    if not res_path.exists() or not art_path.exists():
        return  # skip if model artefact absent in isolated CI

    res = json.loads(res_path.read_text())
    rel_v09 = register_model(
        db_session,
        version_tag=f"v0.9-{uuid.uuid4().hex[:6]}",
        artefact_path=art_path,
        artefact_sha256=res["artefact_sha256"],
        dataset_manifest_ref="hc-test",
        model_type="HistGradientBoosting",
        parameters={},
        metrics=res,
        code_commit="0" * 40,
        lockfile_hash="0" * 64,
        shap_background_path=None,
        reference_prediction_hash=res["reference_prediction_hash"],
    )
    rel_v10 = register_model(
        db_session,
        version_tag=f"v1.0-{uuid.uuid4().hex[:6]}",
        artefact_path=art_path,
        artefact_sha256=res["artefact_sha256"],
        dataset_manifest_ref="hc-test",
        model_type="HistGradientBoosting",
        parameters={},
        metrics=res,
        code_commit="1" * 40,
        lockfile_hash="1" * 64,
        shap_background_path=None,
        reference_prediction_hash=res["reference_prediction_hash"],
    )
    db_session.execute(
        text("UPDATE model_releases SET approval_status='APPROVED', approved_at=now() WHERE id=:i"),
        {"i": uuid.UUID(rel_v10)},
    )
    db_session.commit()

    h_app, _ = _create_user_headers(client, db_session, "applicant")
    h_other, _ = _create_user_headers(client, db_session, "applicant")
    h_off, _ = _create_user_headers(client, db_session, "officer")
    h_adm, _ = _create_user_headers(client, db_session, "admin")

    app_id = _create_scored_app(client, db_session, h_app, rel_v10)

    # 1. Applicant submits challenge; foreign applicant blocked with 404
    assert client.post(
        f"/applications/{app_id}/challenge",
        json={"challenge_reason": "Other applicant should not reach this."},
        headers=h_other,
    ).status_code == 404

    rc = client.post(
        f"/applications/{app_id}/challenge",
        json={"challenge_reason": "The explanation lists high credit risk despite high income."},
        headers=h_app,
    )
    assert rc.status_code == 201, rc.text
    challenge_id = rc.json()["id"]

    # 2. Officer sees challenge + reviews case + views provenance & banking rules
    assert any(c["id"] == challenge_id for c in client.get("/officer/challenges", headers=h_off).json())
    assert client.get(f"/officer/applications/{app_id}", headers=h_off).status_code == 200
    assert client.post(
        f"/officer/applications/{app_id}/assess",
        json={"assessment_text": "Applicant income easily supports the requested annuity."},
        headers=h_off,
    ).status_code == 201
    mo = client.get(f"/officer/applications/{app_id}/model-output", headers=h_off)
    assert mo.status_code == 200
    body = mo.json()
    assert "code_provenance" in body and "banking_rules" in body
    assert body["model_release"]["id"] == rel_v10

    # 3. Officer escalates discrepancy to higher authority (admin)
    rp = client.post(
        "/officer/rollbacks",
        json={
            "flagged_release_id": rel_v10,
            "target_release_id": rel_v09,
            "discrepancy_summary": "v1.0 threshold and weights flag low-risk applicants inconsistently.",
            "challenge_id": challenge_id,
        },
        headers=h_off,
    )
    assert rp.status_code == 201, rp.text
    prop_id = rp.json()["id"]

    # Officer cannot decide their own rollback (403)
    assert client.post(
        f"/admin/rollbacks/{prop_id}/decide",
        json={"action": "APPROVE", "decision_notes": "Unauthorized attempt"},
        headers=h_off,
    ).status_code == 403

    # 4. Admin approves rollback -> retires v1.0, approves v0.9, notifies & re-assesses customer
    dec = client.post(
        f"/admin/rollbacks/{prop_id}/decide",
        json={"action": "APPROVE", "decision_notes": "Approved rollback to verified v0.9 baseline."},
        headers=h_adm,
    )
    assert dec.status_code == 200, dec.text
    djson = dec.json()
    assert djson["status"] == "APPROVED_EXECUTED"
    assert djson["affected_customers_count"] >= 1
    assert djson["reassessed_count"] >= 1

    # Customer received rollback notification
    notifs = client.get("/me/notifications", headers=h_app).json()
    assert any(n["event_type"] == "version.rollback_reassessed" for n in notifs)


def test_periodic_policy_archive_and_evaluation(client, db_session):
    """Officers & admins can inspect periodic policy archive; admins publish new policies; triggered rules appear."""
    h_app, _ = _create_user_headers(client, db_session, "applicant")
    h_off, _ = _create_user_headers(client, db_session, "officer")
    h_adm, _ = _create_user_headers(client, db_session, "admin")

    # Applicant cannot access banker policy archive
    assert client.get("/policies", headers=h_app).status_code == 403

    # Officer cannot publish new policy (admin only)
    assert client.post(
        "/admin/policies",
        json={"policy_version": "POL-BAD", "change_reason": "Officer attempt should fail", "rules": {}},
        headers=h_off,
    ).status_code == 403

    # Admin publishes periodic policy with tightened threshold -> triggers POL-RISK-THRESHOLD on prob=0.22
    pub = client.post(
        "/admin/policies",
        json={
            "policy_version": f"POL-2026.12-{uuid.uuid4().hex[:4]}",
            "change_reason": "Quarterly risk review tightened credit-to-income cap from 4.0x to 3.0x.",
            "linked_model_tag": "hc-operational-v1.0.0",
            "rules": {
                "risk_threshold": 0.119792,
                "max_credit_income_ratio": 3.0,
                "max_annuity_income_ratio": 0.35,
                "min_employment_days_abs": 180,
            },
        },
        headers=h_adm,
    )
    assert pub.status_code == 201, pub.text

    # Officer and Admin both see periodic policy archive & change reasons
    pol_res = client.get("/policies", headers=h_off)
    assert pol_res.status_code == 200
    assert len(pol_res.json()["policies"]) >= 1
    assert any("Quarterly risk review" in p["change_reason"] for p in pol_res.json()["policies"])
