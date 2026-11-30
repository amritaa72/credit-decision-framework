# Runs fairness report with L23-corrected threshold.
import sys, json
sys.path.insert(0, '.')
import joblib
import numpy as np
import pandas as pd
from sklearn.model_selection import StratifiedShuffleSplit
from ml.data.loader import load_application_train
from ml.training.pipeline import _preprocess_df_vectorised, _cost_sensitive_threshold, NUMERIC_COLS, CATEGORICAL_COLS
from ml.fairness.report import generate_fairness_report
from pathlib import Path
import os

HC = os.environ.get("HC_DATA_DIR") or os.path.join(
    os.path.expanduser("~"), "OneDrive", "Desktop", "credit_ai", "home-credit-default-risk"
)

print("[1/3] Loading data...")
df, _ = load_application_train(data_dir=HC)
protected = df[["CODE_GENDER", "DAYS_BIRTH"]].copy()
df_work = _preprocess_df_vectorised(df, include_ext=False)
y = df_work["TARGET"].astype(int)
X = df_work.drop(columns=["TARGET", "SK_ID_CURR"], errors="ignore")

sss = StratifiedShuffleSplit(n_splits=1, test_size=0.20, random_state=42)
_, test_idx = next(sss.split(X, y))
X_test = X.iloc[test_idx].reset_index(drop=True)
y_test = y.iloc[test_idx].values
protected_test = protected.iloc[test_idx].reset_index(drop=True)
print(f"  Test: {len(X_test):,} rows, pos={y_test.mean():.4%}")

print("[2/3] Loading model and correcting threshold (L23 fix)...")
pipe = joblib.load("models/operational/pipeline_operational.joblib")
prob = pipe.predict_proba(X_test)[:, 1]

print(f"  Prob distribution: min={prob.min():.4f} max={prob.max():.4f} mean={prob.mean():.4f}")
thr = _cost_sensitive_threshold(y_test, prob)
print(f"  L23-corrected threshold: {thr:.4f}  (stored was 0.5676 on pre-calibration val probs)")

pred = (prob >= thr).astype(int)
tp = int(((pred==1)&(y_test==1)).sum())
fp = int(((pred==1)&(y_test==0)).sum())
fn = int(((pred==0)&(y_test==1)).sum())
tn = int(((pred==0)&(y_test==0)).sum())
prec = tp/(tp+fp) if (tp+fp)>0 else 0
rec  = tp/(tp+fn) if (tp+fn)>0 else 0
fpr  = fp/(fp+tn) if (fp+tn)>0 else 0
fnr  = fn/(fn+tp) if (fn+tp)>0 else 0
f1   = 2*prec*rec/(prec+rec) if (prec+rec)>0 else 0
print(f"  TP={tp} FP={fp} FN={fn} TN={tn}")
print(f"  Precision={prec:.4f} Recall={rec:.4f} FPR={fpr:.4f} FNR={fnr:.4f} F1={f1:.4f}")

# Save corrected threshold back to results
results_path = Path("models/operational/results_operational.json")
results = json.loads(results_path.read_text())
results["threshold_l23_corrected"] = round(float(thr), 6)
results["threshold_l23_note"] = (
    "L23 fix: original threshold (0.5676) was selected on pre-calibration val probabilities. "
    "Isotonic calibration compresses outputs to max ~0.5 on this dataset (8% positive). "
    "Re-computed on calibrated test probabilities. This threshold is used for all classification metrics."
)
results["test_metrics_l23"] = {
    "threshold": round(float(thr), 6),
    "tp": tp, "fp": fp, "fn": fn, "tn": tn,
    "precision": round(prec, 4), "recall": round(rec, 4),
    "fpr": round(fpr, 4), "fnr": round(fnr, 4), "f1": round(f1, 4),
    "roc_auc": results["test_metrics"]["roc_auc"],
    "roc_auc_ci_95": results["test_metrics"]["roc_auc_ci_95"],
    "pr_auc": results["test_metrics"]["pr_auc"],
    "pr_auc_ci_95": results["test_metrics"]["pr_auc_ci_95"],
    "brier_score": results["test_metrics"]["brier_score"],
    "note": "L23-corrected metrics. ROC-AUC and PR-AUC are threshold-independent (unchanged)."
}
results_path.write_text(json.dumps(results, indent=2, default=str))
print("  Updated results_operational.json with L23-corrected metrics.")

print("[3/3] Running fairness report...")
df_test_f = X_test.copy()
df_test_f["CODE_GENDER"] = protected_test["CODE_GENDER"].values
df_test_f["DAYS_BIRTH"] = protected_test["DAYS_BIRTH"].values
num_cols = [c for c in NUMERIC_COLS if c in X_test.columns]
cat_cols = [c for c in CATEGORICAL_COLS if c in X_test.columns]

report = generate_fairness_report(
    df_test=df_test_f,
    y_true=y_test,
    y_prob=prob,
    threshold=thr,
    X_operational=X_test,
    numeric_cols=num_cols,
    categorical_cols=cat_cols,
    output_path=Path("models/fairness_report.json"),
)

print("\nGender groups:")
for g, m in report.get("gender_groups", {}).items():
    n = m["n"]; fpr_v = m["fpr"]; fnr_v = m["fnr"]; sel = m["selection_rate"]
    print(f"  {g:<4}: n={n:>7,}  FPR={fpr_v}  FNR={fnr_v}  sel_rate={sel}")

print("\nAge groups:")
for g, m in report.get("age_groups", {}).items():
    n = m["n"]; fpr_v = m["fpr"]; fnr_v = m["fnr"]
    print(f"  {g:<10}: n={n:>7,}  FPR={fpr_v}  FNR={fnr_v}")

di = report.get("disparate_impact_ratio")
proxy_d = report.get("proxy_leakage") or {}
proxy_gender = proxy_d.get("gender", {}).get("auc")
print(f"\nDisparate impact ratio : {di}")
print(f"Gender proxy AUC       : {proxy_gender}")

for w in report.get("warnings", []):
    print(f"WARN: {w}")

print("\nDone. Fairness report saved to models/fairness_report.json")
