"""Stage 5/6 Drift, Fairness, and Experiment Monitoring router (officer and admin)."""
from __future__ import annotations

import json
import sys
import uuid
from pathlib import Path
from typing import Any

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field
from sqlalchemy import text
from sqlalchemy.orm import Session

from .. import audit
from ..db import get_db
from ..deps import CurrentUser, require_roles

router = APIRouter(prefix="/monitoring", tags=["monitoring"])
banker_roles = require_roles("officer", "admin")

_REPO_ROOT = Path(__file__).resolve().parents[3]
if str(_REPO_ROOT) not in sys.path:
    sys.path.insert(0, str(_REPO_ROOT))


class SimulateDriftBody(BaseModel):
    scenario: str = Field(default="macro_stress", pattern="^(macro_stress|income_drop)$")


class ResolveAlertBody(BaseModel):
    status: str = Field(..., pattern="^(INVESTIGATING|RESOLVED|REMEDIATION_REQUIRED)$")
    reviewer_notes: str = Field(..., min_length=5, max_length=2000)


def _load_json(path: Path) -> dict | list | None:
    if path.exists():
        try:
            return json.loads(path.read_text(encoding="utf-8"))
        except Exception:
            return None
    return None


def _live_app_samples(db: Session, limit: int = 500) -> tuple[list[dict[str, Any]], list[float]]:
    rows = db.execute(
        text("""
            SELECT v.data, p.probability
            FROM applications a
            JOIN application_data_versions v
              ON v.application_id = a.id AND v.version_no = a.current_version_no
            LEFT JOIN LATERAL (
                SELECT probability
                FROM model_predictions mp
                WHERE mp.application_id = a.id
                ORDER BY mp.created_at DESC
                LIMIT 1
            ) p ON true
            ORDER BY a.created_at DESC
            LIMIT :l
        """),
        {"l": limit},
    ).all()
    features = [r[0] for r in rows if isinstance(r[0], dict)]
    scores = [float(r[1]) for r in rows if r[1] is not None]
    return features, scores


def _persist_monitoring_run(
    db: Session,
    *,
    user_id: uuid.UUID,
    batch_label: str,
    result: dict[str, Any],
) -> str:
    active_rel = db.execute(
        text("SELECT id FROM model_releases WHERE approval_status='APPROVED' ORDER BY approved_at DESC LIMIT 1")
    ).scalar()

    batch_id = db.execute(
        text("""
            INSERT INTO monitoring_batches (
                model_release_id, batch_label, simulated, overall_status,
                n_baseline, n_current, results, created_by
            ) VALUES (
                :mr, :lbl, :sim, :st, :nb, :nc, CAST(:res AS jsonb), :u
            ) RETURNING id
        """),
        {
            "mr": active_rel,
            "lbl": batch_label,
            "sim": bool(result.get("simulated")),
            "st": result.get("overall_status", "OK"),
            "nb": int(result.get("n_baseline_rows", 0)),
            "nc": int(result.get("n_current_rows", 0)),
            "res": json.dumps(result),
            "u": user_id,
        },
    ).scalar()

    for alert in result.get("alerts", []):
        sev = alert.get("severity")
        if sev not in ("WARN", "ALERT"):
            continue
        metric_name = alert.get("metric", "UNKNOWN")
        obs = None
        if metric_name == "PREDICTION_SCORE" and result.get("score_drift"):
            obs = result["score_drift"].get("psi")
        else:
            for f in result.get("features", []):
                if f["feature"] == metric_name:
                    obs = f.get("psi")
                    break
        thr = 0.25 if sev == "ALERT" else 0.10
        db.execute(
            text("""
                INSERT INTO monitoring_alerts (
                    batch_id, model_release_id, severity, metric_name,
                    observed_value, threshold_value, message, status
                ) VALUES (
                    :bid, :mr, :sev, :m, :obs, :thr, :msg, 'OPEN'
                )
            """),
            {
                "bid": batch_id,
                "mr": active_rel,
                "sev": sev,
                "m": metric_name,
                "obs": float(obs) if obs is not None else None,
                "thr": thr,
                "msg": alert.get("message", "Monitoring threshold breached."),
            },
        )
    db.commit()
    return str(batch_id)


@router.get("/summary")
def monitoring_summary(
    user: CurrentUser = Depends(banker_roles),
    db: Session = Depends(get_db),
):
    """Return live feature/score drift (PSI + KS), fairness diagnostics, alerts, and experiments."""
    from ml.monitoring.drift import evaluate_drift

    models_dir = _REPO_ROOT / "models"
    ref_data = _load_json(models_dir / "operational" / "reference_stats.json")
    fairness_report = _load_json(models_dir / "fairness_report.json")
    comparison = _load_json(models_dir / "comparison.json")
    experiments = _load_json(models_dir / "phase2_experiments.json")

    live_features, live_scores = _live_app_samples(db, limit=500)

    if isinstance(ref_data, dict) and ref_data.get("rows"):
        base_rows = ref_data["rows"]
        base_scores = ref_data.get("scores", [])
        baseline_source = ref_data.get("source", "Validation baseline")
    else:
        mid = max(len(live_features) // 2, 1)
        base_rows = live_features[mid:] or live_features
        base_scores = live_scores[mid:] or live_scores
        baseline_source = "Earliest live cohort (reference_stats.json not generated)"

    drift = evaluate_drift(
        base_rows,
        live_features,
        baseline_scores=base_scores,
        current_scores=live_scores,
        simulated=False,
    )
    drift["baseline_source"] = baseline_source

    outcome_counts = {
        r[0]: int(r[1])
        for r in db.execute(text("SELECT decision, count(*) FROM outcomes GROUP BY decision")).all()
    }
    challenge_counts = {
        r[0]: int(r[1])
        for r in db.execute(text("SELECT status, count(*) FROM decision_challenges GROUP BY status")).all()
    }
    open_alerts = db.execute(
        text("SELECT count(*) FROM monitoring_alerts WHERE status IN ('OPEN','INVESTIGATING')")
    ).scalar() or 0

    return {
        "drift": drift,
        "fairness_report": fairness_report,
        "experiments": experiments,
        "model_comparison": {
            "operational": (comparison or {}).get("operational", {}).get("test_metrics"),
            "benchmark_ext": (comparison or {}).get("benchmark_ext", {}).get("test_metrics"),
        },
        "live_portfolio": {
            "total_applications": len(live_features),
            "scored_applications": len(live_scores),
            "outcomes": outcome_counts,
            "challenges": challenge_counts,
            "open_alerts": int(open_alerts),
        },
    }


@router.post("/simulate-drift")
def simulate_drift(
    body: SimulateDriftBody,
    user: CurrentUser = Depends(banker_roles),
    db: Session = Depends(get_db),
):
    """Run and persist a controlled deployment drift simulation labeled SIMULATED (L13)."""
    from ml.monitoring.drift import apply_simulated_drift, evaluate_drift

    models_dir = _REPO_ROOT / "models"
    ref_data = _load_json(models_dir / "operational" / "reference_stats.json")
    live_features, live_scores = _live_app_samples(db, limit=200)

    if isinstance(ref_data, dict) and ref_data.get("rows"):
        base_rows = ref_data["rows"]
        base_scores = ref_data.get("scores", [])
    else:
        base_rows = live_features
        base_scores = live_scores

    shifted_rows = apply_simulated_drift(base_rows[:100], scenario=body.scenario)
    shifted_scores: list[float] = []
    try:
        from ml.predict.service import _build_input_df
        from ml.registry.registry import load_approved_model

        pipeline, _ = load_approved_model(db)
        for row in shifted_rows[:50]:
            shifted_scores.append(float(pipeline.predict_proba(_build_input_df(row))[:, 1][0]))
    except Exception:
        shifted_scores = [min(0.95, s * 1.6 + 0.08) for s in base_scores[:50]]

    result = evaluate_drift(
        base_rows,
        shifted_rows,
        baseline_scores=base_scores,
        current_scores=shifted_scores,
        simulated=True,
        scenario=body.scenario,
    )
    result["disclaimer"] = (
        "SIMULATED DEPLOYMENT DRIFT: controlled synthetic covariate shift injected "
        "against baseline data to verify threshold-based monitoring alerts (L13)."
    )
    batch_id = _persist_monitoring_run(
        db, user_id=user.id, batch_label=f"SIMULATED:{body.scenario}", result=result
    )
    result["batch_id"] = batch_id
    return result


@router.get("/alerts")
def list_monitoring_alerts(
    user: CurrentUser = Depends(banker_roles),
    db: Session = Depends(get_db),
):
    alerts = db.execute(
        text("""
            SELECT ma.id, ma.batch_id, ma.severity, ma.metric_name, ma.observed_value,
                   ma.threshold_value, ma.message, ma.status, ma.reviewer_notes,
                   ma.created_at, ma.resolved_at, mb.batch_label, mb.simulated,
                   mr.version_tag
            FROM monitoring_alerts ma
            JOIN monitoring_batches mb ON mb.id = ma.batch_id
            LEFT JOIN model_releases mr ON mr.id = ma.model_release_id
            ORDER BY (ma.status = 'OPEN') DESC, ma.created_at DESC
            LIMIT 100
        """)
    ).all()
    batches = db.execute(
        text("""
            SELECT id, batch_label, simulated, overall_status, n_baseline, n_current, created_at
            FROM monitoring_batches
            ORDER BY created_at DESC
            LIMIT 25
        """)
    ).all()
    return {
        "alerts": [
            {
                "id": str(r[0]),
                "batch_id": str(r[1]),
                "severity": r[2],
                "metric_name": r[3],
                "observed_value": r[4],
                "threshold_value": r[5],
                "message": r[6],
                "status": r[7],
                "reviewer_notes": r[8],
                "created_at": r[9].isoformat(),
                "resolved_at": r[10].isoformat() if r[10] else None,
                "batch_label": r[11],
                "simulated": bool(r[12]),
                "model_version": r[13],
            }
            for r in alerts
        ],
        "batches": [
            {
                "id": str(b[0]),
                "batch_label": b[1],
                "simulated": bool(b[2]),
                "overall_status": b[3],
                "n_baseline": b[4],
                "n_current": b[5],
                "created_at": b[6].isoformat(),
            }
            for b in batches
        ],
    }


@router.post("/alerts/{alert_id}/resolve")
def resolve_monitoring_alert(
    alert_id: str,
    body: ResolveAlertBody,
    user: CurrentUser = Depends(banker_roles),
    db: Session = Depends(get_db),
):
    try:
        aid = uuid.UUID(alert_id)
    except ValueError:
        raise HTTPException(404, "Alert not found")

    row = db.execute(text("SELECT id, batch_id FROM monitoring_alerts WHERE id=:i"), {"i": aid}).first()
    if not row:
        raise HTTPException(404, "Alert not found")

    db.execute(
        text("""
            UPDATE monitoring_alerts
               SET status = :s,
                   reviewer_id = :u,
                   reviewer_notes = :n,
                   resolved_at = CASE WHEN :s IN ('RESOLVED','REMEDIATION_REQUIRED') THEN now() ELSE resolved_at END
             WHERE id = :i
        """),
        {"s": body.status, "u": user.id, "n": body.reviewer_notes.strip(), "i": aid},
    )
    audit.record(
        db,
        actor_id=user.id,
        actor_role=user.role,
        action="monitoring_alert.updated",
        entity_type="monitoring_alert",
        entity_id=aid,
        payload={"status": body.status},
    )
    db.commit()
    return {"id": alert_id, "status": body.status}
