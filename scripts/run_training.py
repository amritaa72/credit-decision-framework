# Stage 2 training runner.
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


def _fmt(v):
    return f"{v:.4f}" if isinstance(v, float) else str(v)


def _print_summary(results: dict) -> None:
    tm = results.get("test_metrics", {})
    cal = results.get("calibration", {})
    fs = results.get("feature_selection", {})
    cv = results.get("cv_results", {})
    print(f"    Selected model : {results.get('selected_model', '?')}")
    thr = results.get("threshold")
    print(f"    Threshold      : {thr:.4f}  (policy: equal FN/FP cost)")
    cal_used = cal.get("calibrated_model_used", "?")
    b_before = cal.get("brier_before", "?")
    b_after = cal.get("brier_after_isotonic", "?")
    b_imp = cal.get("relative_improvement", 0)
    print(f"    Calibrated     : {cal_used}  (Brier before={b_before} after={b_after} d={b_imp:.1%})")
    sel_n = fs.get("selected_count", "?")
    orig_n = fs.get("original_count", "?")
    print(f"    Feature sel.   : {sel_n}/{orig_n} fields kept")
    print()
    print(f"    {'Metric':<20} {'Value':>10}  95% CI")
    for key in ["pr_auc", "roc_auc", "f1", "precision", "recall", "fpr", "fnr", "brier"]:
        val = tm.get(key, "?")
        ci = tm.get(key + "_ci")
        ci_str = f"[{ci[0]:.4f}, {ci[1]:.4f}]" if ci else ""
        print(f"    {key:<20} {_fmt(val):>10}  {ci_str}")
    print()
    for mname, cvr in cv.items():
        mean = cvr["cv_pr_auc_mean"]
        std = cvr["cv_pr_auc_std"]
        print(f"    CV PR-AUC {mname}: {mean:.4f} +/- {std:.4f}")


def main() -> None:
    print("=" * 70)
    print("Stage 2 Training Run")
    print("=" * 70)

    print("\n[1/4] Loading application_train.csv ...")
    t0 = time.time()
    df, manifest = load_application_train(data_dir=HC_DATA_DIR)
    nrows, ncols = df.shape
    pos_rate = df["TARGET"].mean()
    sha_prefix = manifest["sha256"][:16]
    elapsed = time.time() - t0
    print(f"      Shape: {nrows:,} rows x {ncols} cols  ({elapsed:.1f}s)")
    print(f"      Positive rate: {pos_rate:.4%}")
    print(f"      SHA-256: {sha_prefix}...")

    manifest_path = Path("models") / "data_manifest.json"
    save_manifest(manifest, manifest_path)
    print(f"      Manifest saved to {manifest_path}")

    print("\n[2/4] Training operational model (25 fields, no EXT_SOURCE) ...")
    print("      Feature selection ON -- expect 10-20 min on full dataset.")
    t1 = time.time()
    results_op = train(
        df,
        output_dir="models/operational",
        include_ext=False,
        run_feature_selection=True,
    )
    elapsed_op = time.time() - t1
    print(f"\n  -- Operational model summary (elapsed {elapsed_op/60:.1f} min) --")
    _print_summary(results_op)

    print("\n[3/4] Training EXT_SOURCE benchmark model (feature selection OFF) ...")
    t2 = time.time()
    results_ext = train(
        df,
        output_dir="models/benchmark_ext",
        include_ext=True,
        run_feature_selection=False,
    )
    elapsed_ext = time.time() - t2
    print(f"\n  -- EXT_SOURCE benchmark summary (elapsed {elapsed_ext/60:.1f} min) --")
    _print_summary(results_ext)

    print("\n[4/4] Model comparison")
    print("-" * 60)
    print(f"{'Metric':<30} {'Operational':>12} {'w/ EXT_SOURCE':>14}")
    print("-" * 60)
    for key in ["pr_auc", "roc_auc", "f1", "precision", "recall", "fpr", "fnr", "brier"]:
        op_val = results_op["test_metrics"].get(key, "?")
        ext_val = results_ext["test_metrics"].get(key, "?")
        print(f"{key:<30} {_fmt(op_val):>12} {_fmt(ext_val):>14}")
    print("-" * 60)

    comparison = {"operational": results_op, "benchmark_ext": results_ext}
    cmp_path = Path("models") / "comparison.json"
    cmp_path.parent.mkdir(parents=True, exist_ok=True)
    cmp_path.write_text(json.dumps(comparison, indent=2, default=str))
    print(f"\nComparison saved to {cmp_path}")
    print("\nTraining complete. Run scripts/run_fairness.py next.")


if __name__ == "__main__":
    main()
