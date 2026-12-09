"""Stage 5 Drift, Fairness, and Experiment Monitoring router (officer and admin)."""
from __future__ import annotations

import json
import sys
from pathlib import Path
from typing import Any

from fastapi import APIRouter, Depends
from pydantic import BaseModel, Field
from sqlalchemy import text
from sqlalchemy.orm import Session

from ..db import get_db
from ..deps import CurrentUser, require_roles

router = APIRouter(prefix="/monitoring", tags=["monitoring"])
banker_roles = require_roles("officer", "admin")

_REPO_ROOT = Path(__file__).resolve().parents[3]
if str(_REPO_ROOT) not in sys.path:
    sys.path.insert(0, str(_REPO_ROOT))


class SimulateDriftBody(BaseModel):
    scenario: str = Field(default="macro_stress", pattern="^(macro_stress|income_drop)$")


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


@router.get("/summary")
def monitoring_summary(
    user: CurrentUser = Depends(banker_roles),
    db: Session = Depends(get_db),
):
    """Return live feature/score drift (PSI + KS), fairness diagnostics, and ML experiments."""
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
        },
    }


@router.post("/simulate-drift")
def simulate_drift(
    body: SimulateDriftBody,
    user: CurrentUser = Depends(banker_roles),
    db: Session = Depends(get_db),
):
    """Run a controlled deployment drift simulation labeled SIMULATED (L13)."""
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
        # Fallback if no approved model is registered in test DB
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
    return result
