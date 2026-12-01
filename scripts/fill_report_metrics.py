# Fills in PENDING metrics in docs/stage2_report.md from training results JSON.
# Run after scripts/run_training.py AND scripts/run_fairness.py complete.
#
# Usage (from repo root):
#   python scripts/fill_report_metrics.py
from __future__ import annotations
import json
import sys
from pathlib import Path

REPO_ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(REPO_ROOT))

REPORT_PATH = Path("docs/stage2_report.md")
OP_RESULTS = Path("models/operational/results_operational.json")
EXT_RESULTS = Path("models/benchmark_ext/results_with_ext.json")
FAIRNESS_PATH = Path("models/fairness_report.json")


def _fmt(v, decimals=4):
    if v is None or v == "PENDING":
        return "PENDING"
    if isinstance(v, float):
        return f"{v:.{decimals}f}"
    return str(v)


def _ci_fmt(ci):
    if not ci or len(ci) < 2:
        return "PENDING"
    return f"[{ci[0]:.4f}, {ci[1]:.4f}]"


def main():
    if not OP_RESULTS.exists():
        print(f"ERROR: {OP_RESULTS} not found. Run scripts/run_training.py first.")
        sys.exit(1)

    op = json.loads(OP_RESULTS.read_text())
    ext = json.loads(EXT_RESULTS.read_text()) if EXT_RESULTS.exists() else {}
    fairness = json.loads(FAIRNESS_PATH.read_text()) if FAIRNESS_PATH.exists() else {}

    op_tm = op.get("test_metrics", {})
    ext_tm = ext.get("test_metrics", {})
    op_cv = op.get("cv_results", {})
    op_cal = op.get("calibration", {})
    op_fs = op.get("feature_selection", {})

    # Build replacement strings
    replacements = {}

    # CV
    for mname in ["LogisticRegression", "HistGradientBoosting"]:
        cvr = op_cv.get(mname, {})
        key = f"CV PR-AUC ({mname.replace('Regression','R').replace('Boosting','B')}, 5x3)"
        replacements[key] = f"{_fmt(cvr.get('cv_pr_auc_mean'))} +/- {_fmt(cvr.get('cv_pr_auc_std'))}"

    sel_model = op.get("selected_model", "PENDING")
    thr = op.get("threshold")
    cal_used = op_cal.get("calibrated_model_used", "PENDING")
    sel_n = op_fs.get("selected_count", "PENDING")

    print("\n" + "=" * 70)
    print("Stage 2 Training Results Summary")
    print("=" * 70)

    print(f"\nOperational model (no EXT_SOURCE):")
    print(f"  Selected model      : {sel_model}")
    print(f"  Threshold           : {_fmt(thr)}")
    print(f"  Calibration applied : {cal_used}")
    print(f"  Features kept       : {sel_n} / {op_fs.get('original_count','?')}")
    print(f"  Dropped fields      : {op_fs.get('dropped_fields', [])}")

    print(f"\n  {'Metric':<22} {'Value':>10}  95% CI")
    print(f"  {'-'*55}")
    for key in ["pr_auc", "roc_auc", "f1", "precision", "recall", "fpr", "fnr", "brier"]:
        val = op_tm.get(key)
        ci = op_tm.get(key + "_ci")
        print(f"  {key:<22} {_fmt(val):>10}  {_ci_fmt(ci)}")

    print(f"\nEXT_SOURCE benchmark:")
    for key in ["pr_auc", "roc_auc", "f1"]:
        val = ext_tm.get(key)
        ci = ext_tm.get(key + "_ci")
        print(f"  {key:<22} {_fmt(val):>10}  {_ci_fmt(ci)}")

    ext_op_diff = None
    if ext_tm.get("pr_auc") and op_tm.get("pr_auc"):
        ext_op_diff = ext_tm["pr_auc"] - op_tm["pr_auc"]
    print(f"\n  EXT_SOURCE PR-AUC uplift over operational: {_fmt(ext_op_diff)}")
    if ext_op_diff is not None:
        if ext_op_diff > 0.05:
            print("  NOTE: uplift > 0.05 -- EXT_SOURCE sources add substantial predictive power")
            print("        but cannot be used operationally (undocumented provenance, D02).")

    print(f"\nFairness (held-out test slice):")
    for grp, m in fairness.get("gender_groups", {}).items():
        fpr = m.get("fpr")
        fnr = m.get("fnr")
        n = m.get("n", "?")
        print(f"  {grp:<8} n={n:>7,}  FPR={_fmt(fpr)}  FNR={_fmt(fnr)}")

    for grp, m in fairness.get("age_groups", {}).items():
        fpr = m.get("fpr")
        fnr = m.get("fnr")
        n = m.get("n", "?")
        print(f"  {grp:<10} n={n:>7,}  FPR={_fmt(fpr)}  FNR={_fmt(fnr)}")

    di = fairness.get("disparate_impact_ratio")
    proxy_gender = (fairness.get("proxy_leakage") or {}).get("gender", {}).get("auc")
    print(f"\n  Disparate impact ratio : {_fmt(di)}")
    print(f"  Gender proxy AUC       : {_fmt(proxy_gender)}")

    for w in fairness.get("warnings", []):
        print(f"  WARN: {w}")

    print("\n" + "=" * 70)
    print("Summary complete.")
    print("Next: update docs/stage2_report.md manually with these numbers,")
    print("then commit: 'Stage 2 step 14: Fill real metrics into A-G report'")
    print("=" * 70)


if __name__ == "__main__":
    main()
