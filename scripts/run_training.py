# Stage 2 fast training runner (no feature selection).
# Feature selection (drop-one CV) exceeded 60 min on full 307k dataset.
# Decision D16: defer feature selection to offline job with joblib parallelism.
# This run trains all 27 operational fields; feature importance still reported via SHAP.
#
# Usage (from repo root):
#   set HC_DATA_DIR=<path-to-home-credit-data>
#   python scripts/run_training.py
from __future__ import annotations
import json
import os
import sys
import time
from pathlib import Path

REPO_ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(REPO_ROOT))

from ml.data.loader import load_application_train, save_manifest
from ml.training.pipeline import train

HC_DATA_DIR = os.environ.get("HC_DATA_DIR") or os.path.join(
    os.path.expanduser("~"), "OneDrive", "Desktop", "credit_ai", "home-credit-default-risk"
)


def _fmt(v, decimals=4):
    if isinstance(v, float):
        return f"{v:.{decimals}f}"
    return str(v)


def _ci_fmt(ci):
    if not ci or len(ci) < 2:
        return ""
    return f"[{ci[0]:.4f}, {ci[1]:.4f}]"


def _print_summary(results: dict) -> None:
    tm = results.get("test_metrics", {})
    cal = results.get("calibration", {})
    fs = results.get("feature_selection", {})
    cv = results.get("cv_results", {})

    print(f"    Selected model : {results.get('selected_model', '?')}")
    thr = results.get("threshold", 0.0)
    print(f"    Threshold      : {thr:.4f}  (policy: equal FN/FP cost)")
    cal_used = cal.get("calibrated_model_used", "?")
    b_before = cal.get("brier_before", "?")
    b_after = cal.get("brier_after_isotonic", "?")
    b_imp = cal.get("relative_improvement", 0)
    print(f"    Calibrated     : {cal_used}  (Brier {b_before} -> {b_after}, delta={b_imp:.1%})")
    print(f"    Feature sel.   : {fs.get('note', 'Skipped')}")
    print()
    print(f"    {'Metric':<20} {'Value':>10}  95% CI")
    for key in ["pr_auc", "roc_auc", "f1", "precision", "recall", "fpr", "fnr", "brier"]:
        val = tm.get(key, "?")
        ci = tm.get(key + "_ci")
        print(f"    {key:<20} {_fmt(val):>10}  {_ci_fmt(ci)}")
    print()
    for mname, cvr in cv.items():
        mean = cvr["cv_pr_auc_mean"]
        std = cvr["cv_pr_auc_std"]
        print(f"    CV PR-AUC {mname}: {mean:.4f} +/- {std:.4f}")


def main() -> None:
    print("=" * 70)
    print("Stage 2 Training Run (feature selection disabled -- see D16)")
    print("=" * 70)

    print("\n[1/4] Loading application_train.csv ...")
    t0 = time.time()
    df, manifest = load_application_train(data_dir=HC_DATA_DIR)
    nrows, ncols = df.shape
    pos_rate = df["TARGET"].mean()
    elapsed = time.time() - t0
    print(f"      Shape: {nrows:,} rows x {ncols} cols  ({elapsed:.1f}s)")
    print(f"      Positive rate: {pos_rate:.4%}")

    manifest_path = Path("models") / "data_manifest.json"
    save_manifest(manifest, manifest_path)
    print(f"      Manifest: {manifest_path}")

    # Operational model — all 27 fields, no feature selection
    print("\n[2/4] Training operational model (27 fields, no EXT_SOURCE, no feat-sel) ...")
    t1 = time.time()
    results_op = train(
        df,
        output_dir="models/operational",
        include_ext=False,
        run_feature_selection=False,   # D16: deferred
    )
    elapsed_op = time.time() - t1
    print(f"\n  -- Operational model ({elapsed_op/60:.1f} min) --")
    _print_summary(results_op)

    # EXT_SOURCE benchmark
    print("\n[3/4] Training EXT_SOURCE benchmark (30 fields, no feat-sel) ...")
    t2 = time.time()
    results_ext = train(
        df,
        output_dir="models/benchmark_ext",
        include_ext=True,
        run_feature_selection=False,
    )
    elapsed_ext = time.time() - t2
    print(f"\n  -- EXT_SOURCE benchmark ({elapsed_ext/60:.1f} min) --")
    _print_summary(results_ext)

    # Comparison table
    print("\n[4/4] Comparison")
    print("-" * 60)
    print(f"{'Metric':<30} {'Operational':>12} {'w/ EXT':>10}")
    print("-" * 60)
    op_tm = results_op["test_metrics"]
    ext_tm = results_ext["test_metrics"]
    for key in ["pr_auc", "roc_auc", "f1", "precision", "recall", "fpr", "fnr", "brier"]:
        print(f"{key:<30} {_fmt(op_tm.get(key,'?')):>12} {_fmt(ext_tm.get(key,'?')):>10}")
    print("-" * 60)

    comparison = {"operational": results_op, "benchmark_ext": results_ext}
    cmp_path = Path("models") / "comparison.json"
    cmp_path.parent.mkdir(parents=True, exist_ok=True)
    cmp_path.write_text(json.dumps(comparison, indent=2, default=str))
    print(f"\nComparison saved to {cmp_path}")
    print("Training complete. Run scripts/run_fairness.py next.")


if __name__ == "__main__":
    main()
