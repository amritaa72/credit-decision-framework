# Stage 2 fairness report runner.
# Run AFTER scripts/run_training.py has completed.
# Reloads data, re-applies the same 60/20/20 split (random_state=42),
# runs generate_fairness_report() on the held-out test slice.
#
# Usage (from repo root):
#   set HC_DATA_DIR=<path-to-home-credit-data>
#   python scripts/run_fairness.py
from __future__ import annotations
import json
import os
import sys
from pathlib import Path

REPO_ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(REPO_ROOT))

import joblib
import numpy as np
from sklearn.model_selection import StratifiedShuffleSplit

from ml.data.loader import load_application_train
from ml.training.pipeline import (
    _preprocess_df_vectorised,
    NUMERIC_COLS,
    CATEGORICAL_COLS,
    EXT_SOURCE_NUMERIC,
)
from ml.fairness.report import generate_fairness_report

HC_DATA_DIR = os.environ.get("HC_DATA_DIR") or os.path.join(
    os.path.expanduser("~"), "OneDrive", "Desktop", "credit_ai", "home-credit-default-risk"
)


def main() -> None:
    print("=" * 70)
    print("Stage 2 Fairness Report")
    print("=" * 70)

    # Load data (same seed as training)
    print("\n[1/3] Loading data ...")
    df, _ = load_application_train(data_dir=HC_DATA_DIR)

    # Preprocess (vectorised; drops protected from feature set)
    df_work = _preprocess_df_vectorised(df, include_ext=False)
    y = df_work["TARGET"].astype(int)
    X = df_work.drop(columns=["TARGET", "SK_ID_CURR"], errors="ignore")

    # Keep protected columns from ORIGINAL df (aligned by index)
    protected = df[["CODE_GENDER", "DAYS_BIRTH"]].copy()

    # Reproduce same test split (must match training random_state=42)
    sss = StratifiedShuffleSplit(n_splits=1, test_size=0.20, random_state=42)
    _, test_idx = next(sss.split(X, y))

    X_test = X.iloc[test_idx].reset_index(drop=True)
    y_test = y.iloc[test_idx].values
    protected_test = protected.iloc[test_idx].reset_index(drop=True)

    print(f"      Test set: {len(X_test):,} rows, positive rate: {y_test.mean():.4%}")

    # Load model and threshold
    model_path = Path("models/operational/pipeline_operational.joblib")
    if not model_path.exists():
        print(f"ERROR: model not found at {model_path}")
        print("Run scripts/run_training.py first.")
        sys.exit(1)

    print(f"\n[2/3] Loading model from {model_path} ...")
    pipe = joblib.load(model_path)
    test_prob = pipe.predict_proba(X_test)[:, 1]

    results_path = Path("models/operational/results_operational.json")
    threshold = 0.5
    if results_path.exists():
        results = json.loads(results_path.read_text())
        threshold = results.get("threshold", 0.5)
    print(f"      Threshold: {threshold:.4f}")
    print(f"      Predicted positive rate: {(test_prob >= threshold).mean():.4%}")

    # Build df_test for fairness report (needs CODE_GENDER + DAYS_BIRTH)
    df_test_fairness = X_test.copy()
    df_test_fairness["CODE_GENDER"] = protected_test["CODE_GENDER"].values
    df_test_fairness["DAYS_BIRTH"] = protected_test["DAYS_BIRTH"].values

    num_cols = [c for c in NUMERIC_COLS if c in X_test.columns]
    cat_cols = [c for c in CATEGORICAL_COLS if c in X_test.columns]

    print("\n[3/3] Generating fairness report ...")
    report = generate_fairness_report(
        df_test=df_test_fairness,
        y_true=y_test,
        y_prob=test_prob,
        threshold=threshold,
        X_operational=X_test,
        numeric_cols=num_cols,
        categorical_cols=cat_cols,
        output_path=Path("models") / "fairness_report.json",
    )

    # Print summary
    print("\n-- Gender breakdown --")
    for grp, metrics in report.get("gender_groups", {}).items():
        fpr = metrics.get("fpr")
        fnr = metrics.get("fnr")
        n = metrics.get("n", "?")
        fpr_s = f"{fpr:.4f}" if fpr is not None else "n/a"
        fnr_s = f"{fnr:.4f}" if fnr is not None else "n/a"
        print(f"  {grp:<6}: n={n:>6,}  FPR={fpr_s}  FNR={fnr_s}")

    print("\n-- Age band breakdown --")
    for grp, metrics in report.get("age_groups", {}).items():
        fpr = metrics.get("fpr")
        fnr = metrics.get("fnr")
        n = metrics.get("n", "?")
        fpr_s = f"{fpr:.4f}" if fpr is not None else "n/a"
        fnr_s = f"{fnr:.4f}" if fnr is not None else "n/a"
        print(f"  {grp:<10}: n={n:>6,}  FPR={fpr_s}  FNR={fnr_s}")

    di = report.get("disparate_impact_ratio")
    proxy = report.get("proxy_leakage", {}).get("gender", {}).get("auc")
    di_s = f"{di:.4f}" if di is not None else "n/a"
    p_s = f"{proxy:.4f}" if proxy is not None else "n/a"
    di_flag = " (WARN < 0.8)" if di is not None and di < 0.8 else " (OK >= 0.8)"
    p_flag = " (WARN > 0.65)" if proxy is not None and proxy > 0.65 else " (OK <= 0.65)"
    print(f"\n  Disparate impact ratio : {di_s}{di_flag}")
    print(f"  Gender proxy AUC       : {p_s}{p_flag}")

    for w in report.get("warnings", []):
        print(f"  WARN: {w}")

    print(f"\nFairness report saved to models/fairness_report.json")
    print("Fairness report complete.")


if __name__ == "__main__":
    main()
