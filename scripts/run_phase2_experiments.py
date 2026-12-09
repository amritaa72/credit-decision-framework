"""Run real Phase-II compliance experiments (minimised model, fairness mitigation,
explanation stability, and drift baseline reference stats) on Home Credit data.

Usage (from repo root):
    python scripts/run_phase2_experiments.py
"""
from __future__ import annotations

import json
import sys
from pathlib import Path

from dotenv import dotenv_values

REPO_ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(REPO_ROOT))

from ml.data.loader import load_application_train  # noqa: E402
from ml.monitoring.experiments import run_all_phase2_experiments  # noqa: E402


def main():
    env = dotenv_values(REPO_ROOT / ".env")
    hc_dir = env.get("HC_DATA_DIR")
    if hc_dir:
        import os
        os.environ.setdefault("HC_DATA_DIR", hc_dir)

    df, _ = load_application_train()
    results = run_all_phase2_experiments(df, models_dir=REPO_ROOT / "models")
    print(json.dumps(results, indent=2))


if __name__ == "__main__":
    main()
