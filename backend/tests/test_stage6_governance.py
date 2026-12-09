"""Stage 6 governance tests:
- Server-side edit lock + structured officer-approved correction_requests
- Re-evaluation isolation (original model vs current active model)
- Privacy / GDPR inventory & retention-aware request workflows
- Persistent monitoring_batches & monitoring_alerts resolution
- Model cards, DB-grounded assistant, audit filters, and reconstruction history
"""
import json
import uuid
from pathlib import Path
from sqlalchemy import text

from ml.registry.registry import register_model


GOOD_APP = {
    "NAME_CONTRACT_TYPE": "Cash loans",
    "AMT_CREDIT": 450000,
    "AMT_ANNUITY": 22000,
    "AMT_GOODS_PRICE": 400000,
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
    email = f"s6-{role}-{uuid.uuid4().hex[:6]}@test.com"
    pw = "Stage6Password123!!"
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


def _ensure_two_releases(db_session):
    repo_root = Path(__file__).resolve().parents[2]
    res_path = repo_root / "models" / "operational" / "results_operational.json"
    art_path = repo_root / "models" / "operational" / "pipeline_operational.joblib"
    if not res_path.exists() or not art_path.exists():
        return None, None
    res = json.loads(res_path.read_text(encoding="utf-8"))
    rel_v1 = register_model(
        db_session,
        version_tag=f"s6-v1-{uuid.uuid4().hex[:6]}",
        artefact_path=art_path,
        artefact_sha256=res["artefact_sha256"],
        dataset_manifest_ref="hc-test",
        model_type="HistGradientBoosting",
        parameters={},
        metrics=res,
        code_commit="0" * 40,
        lockfile_hash="0" * 64,
        shap_background_path=None,
        reference_prediction_hash=res.get("reference_prediction_hash"),
    )
    rel_v2 = register_model(
        db_session,
        version_tag=f"s6-v2-{uuid.uuid4().hex[:6]}",
        artefact_path=art_path,
        artefact_sha256=res["artefact_sha256"],
        dataset_manifest_ref="hc-test",
        model_type="HistGradientBoosting",
        parameters={},
        metrics=res,
        code_commit="1" * 40,
        lockfile_hash="1" * 64,
        shap_background_path=None,
        reference_prediction_hash=res.get("reference_prediction_hash"),
    )
    db_session.execute(
        text("UPDATE model_releases SET approval_status='RETIRED', approved_at=now() - interval '1 hour' WHERE id=:i"),
        {"i": uuid.UUID(rel_v1)},
    )
    db_session.execute(
        text("UPDATE model_releases SET approval_status='APPROVED', approved_at=now() WHERE id=:i"),
        {"i": uuid.UUID(rel_v2)},
    )
    db_session.commit()
    return uuid.UUID(rel_v1), uuid.UUID(rel_v2)


def test_correction_request_edit_lock_and_reevaluation(client, db_session):
    h_app = _auth_headers(client, db_session, "applicant")
    h_off = _auth_headers(client, db_session, "officer")
    h_adm = _auth_headers(client, db_session, "admin")

    rel_v1, rel_v2 = _ensure_two_releases(db_session)

    # Create & submit application v1
    created = client.post("/applications", json=GOOD_APP, headers=h_app)
    assert created.status_code == 201
    app_id = created.json()["id"]
    assert client.post(f"/applications/{app_id}/submit", headers=h_app).status_code == 200

    # Direct applicant edit remains locked (403)
    direct_edit = client.post(
        f"/applications/{app_id}/versions",
        json={"data": GOOD_APP, "reason": "attempting direct applicant edit"},
        headers=h_app,
    )
    assert direct_edit.status_code == 403

    # Protected/forbidden field in correction request rejected (422)
    bad_field = client.post(
        f"/applications/{app_id}/correction-requests",
        json={"field_name": "CODE_GENDER", "proposed_value": "F", "reason": "Trying protected field"},
        headers=h_app,
    )
    assert bad_field.status_code == 422

    # Submit valid correction request for rejection path
    cr_rej_res = client.post(
        f"/applications/{app_id}/correction-requests",
        json={
            "field_name": "AMT_INCOME_TOTAL",
            "proposed_value": 240000,
            "reason": "Updated bonus income verification document uploaded",
        },
        headers=h_app,
    )
    assert cr_rej_res.status_code == 201
    cr_rej_id = cr_rej_res.json()["id"]

    # Applicant cannot approve or decide their own request
    assert (
        client.post(
            f"/officer/correction-requests/{cr_rej_id}/decide",
            json={"action": "APPROVE", "officer_notes": "Self approval must fail"},
            headers=h_app,
        ).status_code
        == 403
    )

    # Admin cannot decide officer workflow (D07 role separation)
    assert (
        client.post(
            f"/officer/correction-requests/{cr_rej_id}/decide",
            json={"action": "APPROVE", "officer_notes": "Admin cannot decide officer corrections"},
            headers=h_adm,
        ).status_code
        == 403
    )

    # Officer rejects request -> application remains at v1
    rej_out = client.post(
        f"/officer/correction-requests/{cr_rej_id}/decide",
        json={"action": "REJECT", "officer_notes": "Supporting payslip did not match bonus claim"},
        headers=h_off,
    )
    assert rej_out.status_code == 200
    assert rej_out.json()["status"] == "REJECTED"
    assert client.get(f"/applications/{app_id}", headers=h_app).json()["data_version"] == 1

    # Seed an initial prediction on v1 under rel_v1 (historical release) if artifact exists
    if rel_v1 is not None:
        dv1_id = db_session.execute(
            text("SELECT id FROM application_data_versions WHERE application_id=:a AND version_no=1"),
            {"a": uuid.UUID(app_id)},
        ).scalar()
        db_session.execute(
            text("""
                INSERT INTO model_predictions
                  (application_id, data_version_id, model_release_id,
                   probability, predicted_class, out_of_domain_flag,
                   threshold_used, feature_schema_version, preprocessing_version)
                VALUES (:a, :dv, :rel, 0.145, 1, false, 0.1198, 'operational-v1', 'hc-preproc-v1')
            """),
            {"a": uuid.UUID(app_id), "dv": dv1_id, "rel": rel_v1},
        )
        db_session.commit()

    # Submit second correction request and APPROVE it
    cr_app_res = client.post(
        f"/applications/{app_id}/correction-requests",
        json={
            "field_name": "AMT_CREDIT",
            "proposed_value": 200000,
            "reason": "Corrected requested principal amount from 450000 to 200000",
            "evidence_ref": "signed-quote-2026.pdf",
        },
        headers=h_app,
    )
    assert cr_app_res.status_code == 201
    cr_app_id = cr_app_res.json()["id"]

    # Request listed in officer queue
    q_list = client.get("/officer/correction-requests", headers=h_off)
    assert q_list.status_code == 200
    assert any(r["id"] == cr_app_id for r in q_list.json())

    # Officer approves -> creates v2, preserves v1, re-evaluates
    app_out = client.post(
        f"/officer/correction-requests/{cr_app_id}/decide",
        json={"action": "APPROVE", "officer_notes": "Verified signed loan quote for 200000 principal"},
        headers=h_off,
    )
    assert app_out.status_code == 200
    body = app_out.json()
    assert body["status"] == "APPROVED"
    assert body["new_version_no"] == 2

    # Check immutable version history preserves v1=450000 and v2=200000
    versions_list = client.get(f"/applications/{app_id}/versions", headers=h_app).json()
    by_ver = {row["version_no"]: row["data"] for row in versions_list}
    assert len(by_ver) == 2
    assert by_ver[1]["AMT_CREDIT"] == 450000
    assert by_ver[2]["AMT_CREDIT"] == 200000

    # Admin decision reconstruction includes prediction_history and current_model_comparison
    if rel_v1 is not None:
        recon = client.get(f"/admin/applications/{app_id}/reconstruct", headers=h_adm)
        assert recon.status_code == 200
        rj = recon.json()
        assert len(rj["prediction_history"]) >= 3
        eval_types = {p["evaluation_type"] for p in rj["prediction_history"]}
        assert "INITIAL" in eval_types
        assert "CORRECTION_ORIGINAL_MODEL" in eval_types
        assert "CORRECTION_CURRENT_MODEL" in eval_types
        assert rj["current_model_comparison"] is not None
        assert rj["audit_chain_valid"] is True


def test_privacy_inventory_and_retention_requests(client, db_session):
    h_app = _auth_headers(client, db_session, "applicant")
    h_adm = _auth_headers(client, db_session, "admin")

    ov = client.get("/privacy/overview", headers=h_app)
    assert ov.status_code == 200
    assert len(ov.json()["feature_inventory"]) >= 20
    assert any(c["article"] == "Article 16" for c in ov.json()["gdpr_controls"])

    # Submit deletion request -> allowed with retention policy note
    req = client.post(
        "/privacy/requests",
        json={"request_type": "DELETION", "reason": "Requesting erasure check after loan review"},
        headers=h_app,
    )
    assert req.status_code == 201
    rid = req.json()["id"]
    assert "retention" in req.json()["policy_note"].lower()

    # Applicant cannot resolve privacy requests
    assert (
        client.post(
            f"/privacy/requests/{rid}/resolve",
            json={"status": "FULFILLED", "handler_notes": "Applicants cannot self-fulfill"},
            headers=h_app,
        ).status_code
        == 403
    )

    # Admin resolves with legal evidence retention status
    res = client.post(
        f"/privacy/requests/{rid}/resolve",
        json={"status": "RETAINED_FOR_LEGAL_EVIDENCE", "handler_notes": "Decision records retained 7 years per banking policy"},
        headers=h_adm,
    )
    assert res.status_code == 200
    assert res.json()["status"] == "RETAINED_FOR_LEGAL_EVIDENCE"


def test_monitoring_alerts_models_and_admin_assistant(client, db_session):
    h_app = _auth_headers(client, db_session, "applicant")
    h_adm = _auth_headers(client, db_session, "admin")

    # Simulate drift -> persists batch & alerts
    sim = client.post("/monitoring/simulate-drift", json={"scenario": "macro_stress"}, headers=h_adm)
    assert sim.status_code == 200
    assert sim.json().get("batch_id")

    alerts_res = client.get("/monitoring/alerts", headers=h_adm)
    assert alerts_res.status_code == 200
    data = alerts_res.json()
    assert len(data["batches"]) >= 1
    assert len(data["alerts"]) >= 1

    alert_id = data["alerts"][0]["id"]
    # Applicant cannot resolve monitoring alerts
    assert (
        client.post(
            f"/monitoring/alerts/{alert_id}/resolve",
            json={"status": "RESOLVED", "reviewer_notes": "Applicant blocked"},
            headers=h_app,
        ).status_code
        == 403
    )

    resolved = client.post(
        f"/monitoring/alerts/{alert_id}/resolve",
        json={"status": "RESOLVED", "reviewer_notes": "Reviewed simulated macro shock batch; no action needed"},
        headers=h_adm,
    )
    assert resolved.status_code == 200
    assert resolved.json()["status"] == "RESOLVED"

    # Admin assistant & audit filters & model card
    assist = client.get("/admin/assistant", params={"q": "how many pending reviews"}, headers=h_adm)
    assert assist.status_code == 200
    assert "grounded_answer" in assist.json()
    assert "facts" in assist.json()

    filtered = client.get("/admin/audit/events", params={"action": "monitoring_alert"}, headers=h_adm)
    assert filtered.status_code == 200
    assert any("monitoring_alert" in ev["action"] for ev in filtered.json())

    _ensure_two_releases(db_session)
    models = client.get("/admin/models", headers=h_adm)
    assert models.status_code == 200
    assert len(models.json()) >= 1
    card = client.get(f"/admin/models/{models.json()[0]['id']}/card", headers=h_adm)
    assert card.status_code == 200
    assert len(card.json()["regulatory_controls"]) >= 5
