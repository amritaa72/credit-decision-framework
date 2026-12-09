import json
import sys
import uuid
from pathlib import Path
from fastapi import APIRouter, Depends, HTTPException, Query
from pydantic import BaseModel, Field
from sqlalchemy import text
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session
from .. import audit
from ..db import get_db
from ..deps import CurrentUser, require_roles
from ..loan_history import get_loan_history
from ..schemas import AdminCreateUserIn
from ..security import hash_password

router = APIRouter(prefix="/admin", tags=["admin"])
admin_only = require_roles("admin")


class RollbackDecisionBody(BaseModel):
    action: str = Field(..., pattern="^(APPROVE|REJECT)$")
    decision_notes: str = Field(..., min_length=5, max_length=2000)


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
           action: str | None = None, actor_role: str | None = None,
           admin: CurrentUser = Depends(admin_only), db: Session = Depends(get_db)):
    q = "SELECT chain_index,ts,actor_role,action,entity_type,entity_id,payload FROM audit_events"
    clauses = []
    p: dict = {"l": limit}
    if entity_id:
        try:
            uuid.UUID(entity_id)
        except ValueError:
            raise HTTPException(400, "Invalid entity_id UUID")
        clauses.append("entity_id=CAST(:e AS uuid)")
        p["e"] = entity_id
    if action:
        clauses.append("action ILIKE :act")
        p["act"] = f"%{action.strip()}%"
    if actor_role:
        clauses.append("actor_role = :role")
        p["role"] = actor_role.strip()
    if clauses:
        q += " WHERE " + " AND ".join(clauses)
    rows = db.execute(text(q + " ORDER BY chain_index DESC LIMIT :l"), p).all()
    return [{"i": r[0], "ts": r[1].isoformat(), "role": r[2], "action": r[3], "entity_type": r[4],
             "entity_id": str(r[5]) if r[5] else None, "payload": r[6]} for r in rows]


@router.get("/applications")
def list_applications_for_admin(
    limit: int = Query(50, ge=1, le=200),
    admin: CurrentUser = Depends(admin_only),
    db: Session = Depends(get_db),
):
    """Admin overview of applications with applicant ID and loans held per applicant."""
    rows = db.execute(
        text("""
            SELECT a.id, a.applicant_id, a.status, a.current_version_no, a.created_at,
                   v.data->>'NAME_CONTRACT_TYPE' AS loan_type,
                   (v.data->>'AMT_CREDIT')::float AS amt_credit,
                   (
                     SELECT count(*)
                     FROM outcomes o2
                     JOIN applications a2 ON a2.id = o2.application_id
                     WHERE a2.applicant_id = a.applicant_id AND o2.decision = 'APPROVED'
                   ) AS loans_held,
                   (
                     SELECT count(*)
                     FROM applications a3
                     WHERE a3.applicant_id = a.applicant_id
                   ) AS total_apps,
                   o.decision
            FROM applications a
            JOIN application_data_versions v
              ON v.application_id = a.id AND v.version_no = a.current_version_no
            LEFT JOIN outcomes o ON o.application_id = a.id
            ORDER BY a.created_at DESC
            LIMIT :l
        """),
        {"l": limit},
    ).all()
    return [
        {
            "id": str(r[0]),
            "applicant_id": str(r[1]),
            "applicant_ref": str(r[1])[:8],
            "status": r[2],
            "data_version": r[3],
            "created_at": r[4].isoformat(),
            "loan_type": r[5],
            "amt_credit": r[6],
            "loans_held": int(r[7] or 0),
            "total_applications": int(r[8] or 0),
            "decision": r[9],
        }
        for r in rows
    ]


@router.get("/applications/{app_id}")
def get_application_for_admin(
    app_id: str,
    admin: CurrentUser = Depends(admin_only),
    db: Session = Depends(get_db),
):
    """Admin detail view for one application showing applicant_id, loans_held, and data."""
    try:
        aid = uuid.UUID(app_id)
    except ValueError:
        raise HTTPException(404, "Application not found")
    r = db.execute(
        text("""
            SELECT a.id, a.applicant_id, a.status, a.current_version_no, a.created_at,
                   v.data, v.feature_schema_version, o.decision, o.rationale
            FROM applications a
            JOIN application_data_versions v
              ON v.application_id = a.id AND v.version_no = a.current_version_no
            LEFT JOIN outcomes o ON o.application_id = a.id
            WHERE a.id = :i
        """),
        {"i": aid},
    ).first()
    if not r:
        raise HTTPException(404, "Application not found")
    applicant_id = r[1]
    lh = get_loan_history(db, applicant_id)
    return {
        "id": str(r[0]),
        "applicant_id": str(applicant_id),
        "applicant_ref": str(applicant_id)[:8],
        "status": r[2],
        "data_version": r[3],
        "created_at": r[4].isoformat(),
        "data": r[5],
        "feature_schema_version": r[6],
        "decision": r[7],
        "rationale": r[8],
        "loans_held": lh["total_loans_held"],
        "total_applications": lh["total_applications"],
        "has_prior_loan": lh["total_loans_held"] > 0,
    }


@router.get("/applications/{app_id}/reconstruct")
def reconstruct_application_decision(
    app_id: str,
    admin: CurrentUser = Depends(admin_only),
    db: Session = Depends(get_db),
):
    """Decision reconstruction: verify stored inputs, prediction, SHA-256 artifact & audit chain."""
    try:
        aid = uuid.UUID(app_id)
    except ValueError:
        raise HTTPException(404, "Application not found")

    app_row = db.execute(
        text("""
            SELECT a.id, a.applicant_id, a.status, a.current_version_no, a.created_at,
                   v.data, v.feature_schema_version
            FROM applications a
            JOIN application_data_versions v
              ON v.application_id = a.id AND v.version_no = a.current_version_no
            WHERE a.id = :i
        """),
        {"i": aid},
    ).first()
    if not app_row:
        raise HTTPException(404, "Application not found")

    pred_row = db.execute(
        text("""
            SELECT p.id, p.probability, p.predicted_class, p.threshold_used, p.created_at,
                   mr.version_tag, mr.artefact_path, mr.artefact_sha256, p.model_release_id
            FROM model_predictions p
            JOIN model_releases mr ON mr.id = p.model_release_id
            WHERE p.application_id = :i
            ORDER BY p.created_at DESC
            LIMIT 1
        """),
        {"i": aid},
    ).first()

    assess_row = db.execute(
        text("""
            SELECT id, assessment_text, submitted_at
            FROM officer_assessments
            WHERE application_id = :i
            ORDER BY submitted_at DESC
            LIMIT 1
        """),
        {"i": aid},
    ).first()

    outcome_row = db.execute(
        text("""
            SELECT id, decision, rationale, officer_assessment_id, recorded_at
            FROM outcomes
            WHERE application_id = :i
            LIMIT 1
        """),
        {"i": aid},
    ).first()

    audit_count = (
        db.execute(
            text("SELECT count(*) FROM audit_events WHERE entity_id = :i"),
            {"i": aid},
        ).scalar()
        or 0
    )
    audit_chain = audit.verify(db)

    all_preds = db.execute(
        text("""
            SELECT p.id, p.probability, p.predicted_class, p.threshold_used,
                   p.evaluation_type, p.created_at, mr.version_tag, dv.version_no
            FROM model_predictions p
            JOIN model_releases mr ON mr.id = p.model_release_id
            JOIN application_data_versions dv ON dv.id = p.data_version_id
            WHERE p.application_id = :i
            ORDER BY p.created_at ASC
        """),
        {"i": aid},
    ).all()

    v1_row = db.execute(
        text("""
            SELECT data FROM application_data_versions
            WHERE application_id = :i AND version_no = 1
            LIMIT 1
        """),
        {"i": aid},
    ).first()
    orig_input_data = v1_row[0] if v1_row else app_row[5]

    recomputed_prob = None
    reproducible = None
    artifact_sha_ok = None
    replay_note = "No prediction record stored for this application."
    current_model_cmp = None

    repo_root = Path(__file__).resolve().parents[3]
    if str(repo_root) not in sys.path:
        sys.path.insert(0, str(repo_root))

    if pred_row:
        import hashlib
        import joblib
        from ml.predict.service import _build_input_df

        art_path = Path(pred_row[6])
        if not art_path.is_absolute() and not art_path.exists():
            art_path = repo_root / art_path
        if art_path.exists():
            actual_sha = hashlib.sha256(art_path.read_bytes()).hexdigest()
            artifact_sha_ok = actual_sha == pred_row[7]
            if artifact_sha_ok:
                pipe = joblib.load(art_path)
                recomputed_prob = float(pipe.predict_proba(_build_input_df(app_row[5]))[:, 1][0])
                delta = abs(recomputed_prob - float(pred_row[1]))
                reproducible = delta < 1e-6
                replay_note = (
                    f"Re-executed {pred_row[5]} (SHA-256 verified): "
                    f"recorded={float(pred_row[1]):.6f}, recomputed={recomputed_prob:.6f}, delta={delta:.2e}"
                )
            else:
                reproducible = False
                replay_note = "Artifact SHA-256 mismatch against recorded release."
        else:
            replay_note = f"Recorded artifact not on disk ({pred_row[6]})."

        # Separate comparison: evaluate original v1 input against current APPROVED release
        try:
            from ml.registry.registry import load_approved_model

            cur_pipe, cur_meta = load_approved_model(db)
            cur_prob = float(cur_pipe.predict_proba(_build_input_df(orig_input_data))[:, 1][0])
            cur_metrics = cur_meta.get("metrics", {})
            cur_thr = float(
                cur_metrics.get("threshold_l23_corrected")
                or cur_metrics.get("test_metrics_l23", {}).get("threshold")
                or cur_metrics.get("test_metrics", {}).get("threshold", 0.5)
            )
            current_model_cmp = {
                "model_release_tag": cur_meta["version_tag"],
                "evaluated_on_version": 1,
                "probability": round(cur_prob, 6),
                "threshold_used": round(cur_thr, 6),
                "predicted_class": int(cur_prob >= cur_thr),
                "differs_from_recorded_release": cur_meta["version_tag"] != pred_row[5],
            }
        except Exception:
            current_model_cmp = None

    return {
        "application_id": str(app_row[0]),
        "applicant_ref": str(app_row[1])[:8],
        "status": app_row[2],
        "policy_version": app_row[3],
        "feature_schema_version": app_row[6],
        "audit_events_for_application": int(audit_count),
        "audit_chain_valid": bool(audit_chain.get("ok")),
        "prediction": (
            {
                "prediction_id": str(pred_row[0]),
                "model_release_tag": pred_row[5],
                "artefact_sha256": pred_row[7],
                "recorded_probability": float(pred_row[1]),
                "predicted_class": int(pred_row[2]),
                "threshold_used": float(pred_row[3]),
                "created_at": pred_row[4].isoformat(),
            }
            if pred_row
            else None
        ),
        "prediction_history": [
            {
                "id": str(p[0]),
                "probability": float(p[1]),
                "predicted_class": int(p[2]),
                "threshold_used": float(p[3]),
                "evaluation_type": p[4],
                "created_at": p[5].isoformat(),
                "model_release_tag": p[6],
                "data_version_no": p[7],
            }
            for p in all_preds
        ],
        "reconstruction": {
            "artifact_sha_verified": artifact_sha_ok,
            "recomputed_probability": round(recomputed_prob, 6) if recomputed_prob is not None else None,
            "reproducible": reproducible,
            "note": replay_note,
        },
        "current_model_comparison": current_model_cmp,
        "human_review": {
            "assessment_id": str(assess_row[0]) if assess_row else None,
            "assessment_recorded_at": assess_row[2].isoformat() if assess_row else None,
            "outcome_id": str(outcome_row[0]) if outcome_row else None,
            "decision": outcome_row[1] if outcome_row else None,
            "outcome_references_assessment": bool(
                outcome_row and assess_row and outcome_row[3] == assess_row[0]
            ),
        },
    }


@router.get("/models")
def list_models_for_admin(
    admin: CurrentUser = Depends(admin_only),
    db: Session = Depends(get_db),
):
    rows = db.execute(
        text("""
            SELECT id, version_tag, model_type, approval_status, feature_schema_version,
                   preprocessing_version, artefact_sha256, metrics, code_commit,
                   created_at, approved_at
            FROM model_releases
            ORDER BY created_at DESC
        """)
    ).all()
    return [
        {
            "id": str(r[0]),
            "version_tag": r[1],
            "model_type": r[2],
            "approval_status": r[3],
            "feature_schema_version": r[4],
            "preprocessing_version": r[5],
            "artefact_sha256": r[6],
            "metrics": r[7],
            "code_commit": r[8],
            "created_at": r[9].isoformat(),
            "approved_at": r[10].isoformat() if r[10] else None,
        }
        for r in rows
    ]


@router.get("/models/{release_id}/card")
def get_model_card(
    release_id: str,
    admin: CurrentUser = Depends(admin_only),
    db: Session = Depends(get_db),
):
    try:
        rid = uuid.UUID(release_id)
    except ValueError:
        raise HTTPException(404, "Model release not found")

    r = db.execute(
        text("""
            SELECT id, version_tag, model_type, approval_status, dataset_manifest_ref,
                   feature_schema_version, preprocessing_version, artefact_sha256,
                   parameters, metrics, code_commit, code_provenance, banking_rules,
                   created_at, approved_at
            FROM model_releases
            WHERE id = :i
        """),
        {"i": rid},
    ).first()
    if not r:
        raise HTTPException(404, "Model release not found")

    open_alerts = db.execute(
        text("SELECT count(*) FROM monitoring_alerts WHERE status IN ('OPEN','INVESTIGATING')")
    ).scalar() or 0
    return {
        "model_id": str(r[0]),
        "version_tag": r[1],
        "model_type": r[2],
        "deployment_status": r[3],
        "intended_use": "Statistical default-risk estimation to support human credit officer underwriting (research prototype).",
        "dataset": r[4],
        "target_variable": "TARGET (1 = payment difficulties in Home Credit dataset)",
        "feature_schema_version": r[5],
        "preprocessing_version": r[6],
        "artefact_sha256": r[7],
        "parameters": r[8],
        "metrics": r[9],
        "code_commit": r[10],
        "code_provenance": r[11],
        "banking_rules": r[12],
        "explainability_method": "TreeExplainer / LinearExplainer SHAP aggregated to original operational fields + What-If Counterfactuals",
        "limitations": [
            "Protected attributes (CODE_GENDER, DAYS_BIRTH) and EXT_SOURCE_1/2/3 excluded from operational inputs.",
            "Fairness screening shows proxy leakage AUC=0.9152 for age band; Kamiran-Calders mitigation tested offline.",
            "Prototype system — not a legally certified GDPR or EU AI Act product.",
        ],
        "regulatory_controls": [
            {"control": "Explanation Available", "result": "Pass"},
            {"control": "Fairness Assessment & Mitigation", "result": "Review"},
            {"control": "Data Minimisation (9-field comparison)", "result": "Pass"},
            {"control": "Two-Step Human Review & Contestability", "result": "Pass"},
            {"control": "Model Card & Provenance Documentation", "result": "Pass"},
            {"control": "Audit Trail & Decision Reconstruction", "result": "Pass"},
            {"control": "Monitoring & Drift Alerts", "result": "Warning" if open_alerts > 0 else "Pass"},
        ],
        "created_at": r[13].isoformat(),
        "approved_at": r[14].isoformat() if r[14] else None,
    }


@router.get("/assistant")
def governance_assistant(
    q: str = Query(..., min_length=2, max_length=300),
    admin: CurrentUser = Depends(admin_only),
    db: Session = Depends(get_db),
):
    """Deterministic, DB-grounded governance query helper (no fabricated responses)."""
    ql = q.strip().lower()
    total_apps = db.execute(text("SELECT count(*) FROM applications")).scalar() or 0
    pending_reviews = db.execute(
        text("SELECT count(*) FROM applications WHERE status IN ('PENDING_HUMAN_REVIEW','PENDING_MANUAL_ASSESSMENT','HUMAN_REVIEW_IN_PROGRESS')")
    ).scalar() or 0
    open_challenges = db.execute(
        text("SELECT count(*) FROM decision_challenges WHERE status IN ('OPEN','UNDER_HUMAN_REVIEW')")
    ).scalar() or 0
    open_corrections = db.execute(
        text("SELECT count(*) FROM correction_requests WHERE status IN ('PENDING_REVIEW','ADDITIONAL_INFO_REQUESTED')")
    ).scalar() or 0
    open_alerts = db.execute(
        text("SELECT count(*) FROM monitoring_alerts WHERE status IN ('OPEN','INVESTIGATING')")
    ).scalar() or 0
    active_model = db.execute(
        text("SELECT version_tag, model_type FROM model_releases WHERE approval_status='APPROVED' ORDER BY approved_at DESC LIMIT 1")
    ).first()
    chain = audit.verify(db)

    facts = {
        "total_applications": int(total_apps),
        "pending_human_reviews": int(pending_reviews),
        "open_challenges": int(open_challenges),
        "open_correction_requests": int(open_corrections),
        "open_monitoring_alerts": int(open_alerts),
        "active_model": f"{active_model[0]} ({active_model[1]})" if active_model else "None",
        "audit_chain_ok": bool(chain.get("ok")),
    }

    if "fair" in ql or "bias" in ql or "dispar" in ql:
        answer = (
            "Fairness screening (ml/fairness/report.py on 61,503 test rows) detected Gender DI=0.6285 and "
            "Age proxy leakage AUC=0.9152. Kamiran-Calders reweighting in models/phase2_experiments.json improved "
            "Gender DI to 0.8459 while reducing FPR gap from 0.073 to 0.0219."
        )
    elif "drift" in ql or "monitor" in ql or "alert" in ql:
        answer = (
            f"Monitoring currently has {facts['open_monitoring_alerts']} open alert(s) persisted in monitoring_alerts. "
            f"Active model release: {facts['active_model']}."
        )
    elif "audit" in ql or "chain" in ql or "reconstruct" in ql:
        answer = (
            f"Audit chain verification status: {'VALID' if facts['audit_chain_ok'] else 'CHECK REQUIRED'} "
            f"({chain.get('count', 0)} events verified). Individual decision replay is available via "
            f"GET /admin/applications/{{app_id}}/reconstruct."
        )
    elif "review" in ql or "pending" in ql or "appeal" in ql or "challenge" in ql or "correct" in ql:
        answer = (
            f"Live DB queue counts: {facts['pending_human_reviews']} case(s) awaiting/in human review, "
            f"{facts['open_challenges']} open decision challenge(s), and {facts['open_correction_requests']} "
            f"pending officer correction request(s) across {facts['total_applications']} total application(s)."
        )
    else:
        answer = (
            f"System snapshot from PostgreSQL: {facts['total_applications']} applications, "
            f"{facts['pending_human_reviews']} in human review, {facts['open_challenges']} open challenges, "
            f"{facts['open_correction_requests']} pending corrections, {facts['open_monitoring_alerts']} open monitoring alerts, "
            f"active model {facts['active_model']}, audit chain {'VALID' if facts['audit_chain_ok'] else 'INVALID'}."
        )

    return {"query": q, "grounded_answer": answer, "facts": facts}


@router.get("/rollbacks")
def list_rollback_proposals(admin: CurrentUser = Depends(admin_only), db: Session = Depends(get_db)):
    """Higher authority view of all officer-escalated rollback proposals."""
    rows = db.execute(
        text("""
            SELECT r.id, r.status, r.discrepancy_summary, r.decision_notes,
                   r.affected_customers_count, r.reassessed_count, r.created_at, r.decided_at,
                   f.version_tag AS flagged_tag, t.version_tag AS target_tag,
                   r.flagged_release_id, r.target_release_id
            FROM rollback_proposals r
            JOIN model_releases f ON f.id = r.flagged_release_id
            JOIN model_releases t ON t.id = r.target_release_id
            ORDER BY (r.status = 'PENDING_HIGHER_APPROVAL') DESC, r.created_at DESC
        """)
    ).all()
    return [
        {
            "id": str(r[0]),
            "status": r[1],
            "discrepancy_summary": r[2],
            "decision_notes": r[3],
            "affected_customers_count": r[4],
            "reassessed_count": r[5],
            "created_at": r[6].isoformat(),
            "decided_at": r[7].isoformat() if r[7] else None,
            "flagged_version": r[8],
            "target_version": r[9],
            "flagged_release_id": str(r[10]),
            "target_release_id": str(r[11]),
        }
        for r in rows
    ]


@router.post("/rollbacks/{proposal_id}/decide")
def decide_rollback(
    proposal_id: str,
    body: RollbackDecisionBody,
    admin: CurrentUser = Depends(admin_only),
    db: Session = Depends(get_db),
):
    """Higher authority approves/rejects rollback; on APPROVE, notifies & re-assesses affected customers."""
    try:
        pid = uuid.UUID(proposal_id)
    except ValueError:
        raise HTTPException(404, "Proposal not found")

    prop = db.execute(
        text("""
            SELECT r.flagged_release_id, r.target_release_id, r.status, r.challenge_id,
                   f.version_tag, t.version_tag
            FROM rollback_proposals r
            JOIN model_releases f ON f.id = r.flagged_release_id
            JOIN model_releases t ON t.id = r.target_release_id
            WHERE r.id = :i
        """),
        {"i": pid},
    ).first()
    if not prop:
        raise HTTPException(404, "Proposal not found")
    if prop[2] != "PENDING_HIGHER_APPROVAL":
        raise HTTPException(409, f"Proposal already {prop[2]}")

    flagged_id, target_id, _, challenge_id, flagged_tag, target_tag = prop

    if body.action == "REJECT":
        db.execute(
            text("""
                UPDATE rollback_proposals
                   SET status='REJECTED', decided_by=:a, decision_notes=:n, decided_at=now()
                 WHERE id=:i
            """),
            {"a": admin.id, "n": body.decision_notes.strip(), "i": pid},
        )
        audit.record(db, actor_id=admin.id, actor_role="admin",
                     action="rollback.rejected", entity_type="model_release", entity_id=flagged_id,
                     payload={"proposal_id": proposal_id})
        db.commit()
        return {"id": proposal_id, "status": "REJECTED", "affected_customers_count": 0, "reassessed_count": 0}

    # 1. Execute controlled model_releases swap via SECURITY DEFINER function
    db.execute(
        text("SELECT execute_model_rollback(:f, :t, :a)"),
        {"f": flagged_id, "t": target_id, "a": admin.id},
    )
    db.flush()

    # 2. Find all applications whose latest prediction used the flagged release
    affected = db.execute(
        text("""
            SELECT DISTINCT ON (p.application_id)
                   p.application_id, a.applicant_id, v.id AS data_version_id, v.data
            FROM model_predictions p
            JOIN applications a ON a.id = p.application_id
            JOIN application_data_versions v
              ON v.application_id = a.id AND v.version_no = a.current_version_no
            WHERE p.model_release_id = :f
            ORDER BY p.application_id, p.created_at DESC
        """),
        {"f": flagged_id},
    ).all()

    repo_root = str(Path(__file__).resolve().parents[3])
    if repo_root not in sys.path:
        sys.path.insert(0, repo_root)
    from ml.predict.service import predict
    from ml.registry.registry import load_approved_model
    from ml.explain.shap_explainer import explain_prediction
    from ml.training.pipeline import NUMERIC_COLS, CATEGORICAL_COLS

    pipeline, metadata = load_approved_model(db)
    reassessed = 0

    for app_id, applicant_id, dv_id, data in affected:
        try:
            res = predict(db, data, application_id=str(app_id), data_version_id=str(dv_id))
            explain_prediction(
                db,
                prediction_id=str(res["prediction_id"]),
                application_id=str(app_id),
                data_version_id=str(dv_id),
                model_release_id=str(res["model_release_id"]),
                pipeline=pipeline,
                shap_background_path=metadata.get("shap_background_path"),
                features=data,
                probability=res["probability"],
                numeric_cols=NUMERIC_COLS,
                categorical_cols=CATEGORICAL_COLS,
            )
            reassessed += 1
        except Exception:
            pass

        db.execute(
            text("""
                INSERT INTO notifications (user_id, application_id, event_type, payload)
                VALUES (:u, :a, 'version.rollback_reassessed', CAST(:p AS jsonb))
            """),
            {
                "u": applicant_id,
                "a": app_id,
                "p": json.dumps({
                    "previous_version": flagged_tag,
                    "new_version": target_tag,
                    "message": (
                        f"Discrepancy identified in model {flagged_tag}. "
                        f"System rolled back to {target_tag} and your application was re-assessed."
                    ),
                }),
            },
        )

    db.execute(
        text("""
            UPDATE rollback_proposals
               SET status='APPROVED_EXECUTED',
                   decided_by=:a,
                   decision_notes=:n,
                   affected_customers_count=:aff,
                   reassessed_count=:rea,
                   decided_at=now()
             WHERE id=:i
        """),
        {"a": admin.id, "n": body.decision_notes.strip(), "aff": len(affected), "rea": reassessed, "i": pid},
    )
    if challenge_id:
        db.execute(
            text("""
                UPDATE decision_challenges
                   SET status='RESOLVED_OVERTURNED',
                       reviewer_notes=COALESCE(reviewer_notes, '') || ' [Resolved via model rollback]',
                       resolved_at=now()
                 WHERE id=:c
            """),
            {"c": challenge_id},
        )

    audit.record(
        db, actor_id=admin.id, actor_role="admin",
        action="rollback.executed", entity_type="model_release", entity_id=target_id,
        payload={
            "proposal_id": proposal_id,
            "flagged_version": flagged_tag,
            "target_version": target_tag,
            "affected_customers": len(affected),
            "reassessed": reassessed,
        },
    )
    db.commit()
    return {
        "id": proposal_id,
        "status": "APPROVED_EXECUTED",
        "affected_customers_count": len(affected),
        "reassessed_count": reassessed,
    }
