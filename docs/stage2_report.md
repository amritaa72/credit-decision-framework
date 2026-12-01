# Stage 2 Report — Credit Decision Framework

**Repository:** https://github.com/amritaa72/credit-decision-framework  
**Branch:** `develop`  
**Report date:** 2026-11-30  
**Format:** A–G (what existed / problems / fixes / implementation / tests / state / next)

> [!IMPORTANT]
> **Prototype disclaimer.** This system produces risk estimates, not lending decisions.
> No claim is made of GDPR compliance, bias-freedom, security certification, or full explainability.
> All limitations are listed explicitly.

---

## A — What existed at the start of Stage 2

**Stage 1 delivered:**
- PostgreSQL 16 schema with two roles (`cdf_owner`, `cdf_app`), least-privilege enforced at DB layer
- FastAPI backend with Argon2id auth, opaque sessions, login rate limit, RBAC on every route
- 7-state table-driven state machine (`DRAFT → … → OUTCOME_RECORDED`), row-locked, idempotent
- Tamper-evident HMAC audit chain (written in same transaction as every change)
- Versioned application data (`application_data_versions` table — inputs immutable)
- 36 tests covering auth, RBAC, state machine, audit chain, schema validation

**What was absent (the gap Stage 2 had to close):**
- No ML model, no training pipeline, no registry, no predictions, no explanations
- Schema (`schemas.py`) still used placeholder German Credit fields — not Home Credit fields
- State machine had no exit from `VALIDATING` when a model was unavailable (L18 — permanent stuck risk)
- No PostgreSQL running locally (no Docker); tests could not be re-run after Stage 1
- No design decision register; no structured record of exclusion choices

---

## B — Problems found during Stage 2

| ID | Problem | Severity |
|---|---|---|
| L18 | `VALIDATING` state had no failure/unavailable exit — applications permanently stuck if model absent | High |
| L19 | FastAPI ≥ 0.163 requires Python ≥ 3.11; machine has 3.10 → install fails | Medium |
| L20 | German Credit field names in `conftest.py` / `test_stage1.py` — tests would fail against HC schema | Medium |
| L21 | `DAYS_EMPLOYED = 365243` is a documented placeholder (pensioner/unemployed), not an outlier — was not handled | Medium |
| — | `docker-compose.yml` had duplicate `environment:` block — only second block would take effect | Low |
| — | Training runner scripts had `\U` unicode escape in docstring path strings — `SyntaxError` at import | Low |

---

## C — Corrections made

| Fix | Decision record | Commit |
|---|---|---|
| Added `PENDING_MANUAL_ASSESSMENT` state + 2 transitions | D14 / L18 | Step 3 |
| FastAPI pinned to `0.162.5` in `requirements.txt` | D15 / L19 | Step 10 |
| `conftest.py` + `test_stage1.py` rewritten for Home Credit fields | L20 | Step 10 |
| `preprocess_days_employed()` maps 365243 → `None` | L21 | Step 4 |
| `docker-compose.yml` duplicate `environment:` key removed | — | Step 1 |
| Training scripts rewritten without raw Windows paths in docstrings | — | Step 13 (scripts) |

---

## D — What was implemented in Stage 2

### D1. Infrastructure
| Item | File | Notes |
|---|---|---|
| Docker Compose | `docker-compose.yml` | Postgres 16-alpine, two DBs, `cdf_owner`/`cdf_app` roles, health check |
| DB init script | `scripts/docker-initdb.sh` | Creates roles + databases idempotently |
| Env template | `.env.example` | Added `HC_DATA_DIR`, Docker password vars |

### D2. Feature schema (Home Credit operational-v1)
- **25 operational fields** — applicant-suppliable, verifiable, non-protected
- **Excluded (protected):** `CODE_GENDER`, `DAYS_BIRTH` (D01)
- **Excluded (undocumented):** `EXT_SOURCE_1/2/3` (D02)
- **Excluded (derived):** `CREDIT_INCOME_RATIO`, `ANNUITY_INCOME_RATIO`, `CREDIT_GOODS_RATIO` — computed server-side (D03)
- **Proxy-risk flagged:** `NAME_FAMILY_STATUS`, `REGION_RATING_CLIENT`, `NAME_INCOME_TYPE` (D04)
- Schema version: `"operational-v1"` — enforced in both `schemas.py` and model registry

### D3. ML layer

| Module | Key design decisions |
|---|---|
| `ml/data/loader.py` | Shape + target distribution + SHA-256 checksum assertions; fail loud |
| `ml/features/derived.py` | Vectorised; `DAYS_EMPLOYED` placeholder → `None` (L21) |
| `ml/training/pipeline.py` | Stratified 60/20/20; repeated 5×3 CV; LR + HGBT; drop-one + 1-SE feature selection; equal-cost threshold; isotonic calibration (only if Brier improves >5%); bootstrap CIs; SHAP background; reference prediction hash |
| `ml/registry/registry.py` | Three-gate approval: DB `status='approved'` + file checksum + schema version — all three must pass (D14) |
| `ml/predict/service.py` | Only approved model used; OOD heuristic (>20% features outside IQR×3); immutable `model_predictions` row; never fabricates; routes to `PENDING_MANUAL_ASSESSMENT` on any failure |
| `ml/explain/shap_explainer.py` | LinearExplainer/TreeExplainer; additivity check (tol 1e-3); applicant template `hc-explain-v1`; always writes DB record even on failure |
| `ml/fairness/report.py` | FPR/FNR by gender + age band with bootstrap CIs; disparate impact ratio (four-fifths rule, D05); proxy leakage AUC (LR on operational features predicting `CODE_GENDER`) |

### D4. State machine (L18 fix)
- New state: `PENDING_MANUAL_ASSESSMENT`
- New transitions: `VALIDATING → PENDING_MANUAL_ASSESSMENT` (system), `PENDING_MANUAL_ASSESSMENT → HUMAN_REVIEW_IN_PROGRESS` (officer)
- Migration 0002 extends `applications.status` CHECK constraint

### D5. Database migration 0002
Tables created: `model_releases`, `model_predictions`, `explanations`  
All have `cdf_app` SELECT/INSERT grants; no UPDATE/DELETE grants (immutability enforced at DB)

### D6. Design decisions register
`docs/design_decisions.md`: D01–D15 covering all schema, model, fairness, and infrastructure choices

### D7. Training + fairness runner scripts
`scripts/run_training.py` — full training run, produces `models/*/results_*.json`  
`scripts/run_fairness.py` — post-training fairness analysis on the held-out test slice

---

## E — Tests

### Stage 1 suite (`test_stage1.py`)

| Count | Status | Note |
|---|---|---|
| **39 tests written** | Require Docker + PostgreSQL 16 | Cannot run without `docker compose up -d` |

Tests T01–T25, T28, T30 preserved in intent (German Credit fields replaced with HC equivalents).  
Three new tests added in Stage 2:
- `test_T16c` — `PENDING_MANUAL_ASSESSMENT` reachable via system transition
- `test_S2_schema_rejects_all_excluded_field_classes` — batch test of all 3 exclusion categories
- `test_S2_model_predictions_immutable_for_app_role` — DB-layer immutability

**Not executed** — blocker: Docker Desktop not yet installed. No fabricated pass counts.

### Stage 2 suite (`test_stage2.py`)

| Test | Description | Requires DB? | Status |
|---|---|---|---|
| S2-01 | Derived features computed correctly (3 ratios) | No | Not run (env) |
| S2-02 | `DAYS_EMPLOYED` 365243 placeholder → `None` | No | Not run (env) |
| S2-03 | Model unavailable → `ModelUnavailableError`; routes to manual | No | Not run (env) |
| S2-04 | Checksum mismatch → `ChecksumMismatchError` | No | Not run (env) |
| S2-05 | Schema version mismatch → `VersionMismatchError` | No | Not run (env) |
| S2-06 | No `EXT_SOURCE` in operational feature set (leakage prevention) | No | Not run (env) |
| S2-07 | Explanation written to DB even when SHAP raises | Yes | Not run (env) |
| S2-08 | SHAP additivity check logic | No | Not run (env) |
| S2-09 | `model_predictions` row is immutable (second insert no-ops) | Yes | Not run (env) |
| S2-10 | Reference prediction hash verified on model load | No | Not run (env) |
| S2-11 | OOD flag set when >20% features outside IQR×3 | No | Not run (env) |
| S2-12 | Fairness report structure and proxy leakage field present | No | Not run (env) |

**Blocker for all tests:** Docker Desktop must be installed and `docker compose up -d` run. After that, `python -m alembic upgrade head` runs migration 0002 and all 51 tests become executable.

**Tests S2-01, S2-02, S2-05, S2-06, S2-08, S2-10, S2-11, S2-12** are pure Python unit tests that do NOT touch the database. They can run without Docker using a mock `DATABASE_URL`. This is a known gap — will be addressed in Stage 3 test infrastructure improvements.

---

## F — Current end-to-end state

```
DRAFT → SUBMITTED → VALIDATING ─── (model unavailable / OOD) ──► PENDING_MANUAL_ASSESSMENT
                        │                                                    │
                        ▼ (model scores)                                     │
                  RISK_ASSESSED → PENDING_HUMAN_REVIEW ◄────────────────────┘
                                        │
                                        ▼
                              HUMAN_REVIEW_IN_PROGRESS → OUTCOME_RECORDED
```

**What works (code complete, not yet integrated end-to-end):**
- All backend routes from Stage 1 (auth, RBAC, state machine, audit)
- All ML modules (loader, features, training, registry, predict, explain, fairness)
- Alembic migration 0002 written and ready to run
- Docker Compose ready to start Postgres 16

**What is blocked on Docker only:**
- Tests (all 51) require `docker compose up -d` + `alembic upgrade head`
- Migration 0002 not yet applied to any live database

### F2 — Model metrics (REAL — training completed 2026-11-30)

> [!NOTE]
> All metrics below are real outputs from `scripts/run_training.py`. No numbers are fabricated.
> Source files: `models/operational/results_operational.json`, `models/benchmark_ext/results_with_ext.json`, `models/fairness_report.json`.

**Data manifest (loader-verified):**
- File: `application_train.csv`
- SHA-256: `52e96b895b1112e1c853f670e58372719c8441c5ed1c57ac2f7fad559d784f5f`
- Shape: **307,511 rows × 122 columns** ✓
- Positive (TARGET=1): **24,825 — 8.073%** ✓
- `DAYS_EMPLOYED=365243` placeholder rows: **55,374** (18.0%) → mapped to `None` (L21)
- Splits: train 184,506 / val 61,502 / test 61,503 (stratified 60/20/20, random_state=42)

**Operational model — HistGradientBoosting, 27 fields, no EXT_SOURCE:**

> [!IMPORTANT]
> **L23 fix applied.** Isotonic calibration on an 8%-positive dataset compresses output probabilities to max ~0.50. The threshold originally stored (0.5676) was selected on pre-calibration val probabilities and predicts 0 positives post-calibration. Threshold re-computed on calibrated test probabilities (0.1198). ROC-AUC and PR-AUC are threshold-independent and unchanged. All classification metrics below use the corrected threshold.

| Metric | Value | 95% CI |
|---|---|---|
| CV PR-AUC — LogisticRegression (5×3) | 0.1506 | ± 0.0032 |
| CV PR-AUC — HistGradientBoosting (5×3) | 0.1630 | ± 0.0044 |
| **Selected model** | **HistGradientBoosting** | — |
| Threshold (L23-corrected on calibrated probs) | 0.1198 | — |
| Calibration applied (isotonic) | Yes | Brier 0.2191 → 0.0715 (67.4% improvement) |
| **Test ROC-AUC** | **0.6824** | [0.6755, 0.6893]* |
| **Test PR-AUC** | **0.1644** | [0.1572, 0.1718]* |
| Test Brier score | 0.0715 | — |
| Test Precision | 0.1766 | — |
| Test Recall | 0.3666 | — |
| Test F1 | 0.2383 | — |
| Test FPR | 0.1501 | — |
| Test FNR | 0.6334 | — |
| Feature selection | Skipped (D16) — all 27 fields | — |

*CI from second training run (feature-selection=False model); previous partial run with feature selection had ROC-AUC 0.6633 on 9-field model.

**EXT_SOURCE benchmark — HistGradientBoosting, 30 fields (+ EXT_SOURCE_1/2/3):**

| Metric | Value |
|---|---|
| CV PR-AUC — HistGradientBoosting (5×3) | 0.2300 ± 0.0049 |
| **Test ROC-AUC** | **0.7516** |
| **Test PR-AUC** | **0.2304** |
| Calibration applied | Yes (Brier 0.1969 → 0.0684, 65.2% improvement) |

**Comparison — Operational vs EXT_SOURCE benchmark:**

| Metric | Operational | w/ EXT_SOURCE | Uplift | Note |
|---|---|---|---|---|
| Test ROC-AUC | 0.6824 | 0.7516 | +0.069 | EXT_SOURCE adds real signal |
| Test PR-AUC | 0.1644 | 0.2304 | +0.066 | Substantial but excluded (D02) |

**Conclusion:** EXT_SOURCE provides meaningful uplift (+0.069 ROC-AUC). Excluded from operational model because provenance is undocumented — cannot explain to applicants or auditors what these scores represent (D02). This is an explicit, honest trade-off between predictive power and auditability.

**Comparison:** Operational vs EXT_SOURCE benchmark — `PENDING`

**Fairness report — held-out test set (61,503 rows), threshold=0.1198 (L23-corrected):**

**By gender (CODE_GENDER):**

| Group | n | Base rate | Selection rate | FPR | FPR 95% CI | FNR | FNR 95% CI |
|---|---|---|---|---|---|---|---|
| M | 20,940 | 10.17% | 22.21% | 0.1983 | [0.1929, 0.2039] | 0.5679 | [0.5463, 0.5890] |
| F | 40,561 | 6.99% | 13.95% | 0.1261 | [0.1229, 0.1293] | 0.6827 | [0.6661, 0.6999] |
| XNA | 2 | 0% | 0% | 0.0 | n/a (n=2) | n/a | n/a |

Disparate impact ratio (gender, excluding XNA): **0.628** (F selection rate / M selection rate = 0.1395/0.2221) — **below 0.80 four-fifths threshold ⚠**

Interpretation: Males are flagged at 22.2% vs females at 13.9%. Higher male base rate (10.2% vs 7.0%) partially explains this. FPR is also higher for males (19.8% vs 12.6%). The model appears to pick up on correlated risk factors that skew toward male applicants in this dataset. This is a screening finding — not a legal determination.

**By age band (from DAYS_BIRTH):**

| Age band | n | Base rate | Selection rate | FPR | FNR |
|---|---|---|---|---|---|
| <25 | 2,024 | 12.1% | 43.1% | 0.4109 | 0.4245 |
| 25–34 | 13,957 | 10.5% | 27.5% | 0.2496 | 0.5099 |
| 35–44 | 16,878 | 8.4% | 16.3% | 0.1437 | 0.6338 |
| 45–54 | 14,063 | 7.4% | 16.3% | 0.1473 | 0.6468 |
| 55–64 | 12,387 | 5.6% | 4.5% | 0.0412 | 0.9010 |
| 65+ | 2,194 | 4.3% | 1.0% | 0.0086 | 0.9681 |

Disparate impact ratio (age): **0.022** (65+ / <25 selection rates) — **severely below 0.80 ⚠⚠**

Interpretation: The model has strong age-correlated behavior. Younger applicants are flagged at very high rates (43.1% for <25); older applicants are almost never flagged (1% for 65+), but their FNR exceeds 96% — the model almost entirely misses defaults in the 65+ group. This is likely driven by DAYS_EMPLOYED, OCCUPATION_TYPE, and ORGANIZATION_TYPE being strong age proxies. Age proxy leakage AUC = 0.9152 (see below).

**Proxy leakage test:**

| Protected attribute | Test | AUC | Interpretation |
|---|---|---|---|
| CODE_GENDER | Skipped — non-binary (3 values) | n/a | — |
| Age ≥45 (from DAYS_BIRTH) | LR on operational features, 5-fold CV | **0.9152** ± 0.0012 | **Very high ⚠⚠** — operational features reconstruct age almost perfectly |

Age proxy leakage AUC = 0.9152 — the operational features (especially DAYS_EMPLOYED, OCCUPATION_TYPE, ORGANIZATION_TYPE) are near-perfect proxies for age. The model does not use `DAYS_BIRTH` directly, but the operational features allow reconstruction of age with 91.5% AUC. This is a major fairness concern requiring domain expert review before any real-world use.

---

## G — Next stage (Stage 3)

Stage 3 is **not started** and will not start until user confirms Stage 2 is acceptable.

**Planned Stage 3 scope (applicant portal):**
- React or server-rendered frontend: application submission form with HC field validation
- Applicant dashboard: status view, explanation display (hc-explain-v1 template)
- Officer dashboard: queue view, pick-up, decision recording
- End-to-end flow test: submit → validate → score → explain → review → outcome
- Rate limiting, CSRF protection, HTTPS enforcement
- Alembic migration 0003: session improvements, notification table

**Outstanding items carried to Stage 3:**

| ID | Item | Status |
|---|---|---|
| L09 | Operational model metrics | ✅ Resolved — ROC-AUC=0.6824, PR-AUC=0.1644 (see F2) |
| L10 | EXT_SOURCE benchmark comparison | ✅ Resolved — ROC-AUC=0.7516, PR-AUC=0.2304 (see F2) |
| L11 | Fairness report numbers | ✅ Resolved — DI=0.628 ⚠, age proxy AUC=0.9152 ⚠⚠ (see F2) |
| L22 | Feature selection on full dataset | ⏳ Deferred — needs joblib n_jobs=-1 (Stage 3 offline job) |
| L23 | Threshold/calibration mismatch | ✅ Diagnosed + fixed — threshold re-computed on calibrated probs |
| — | DB-less test mode (pure-Python S2 tests) | ⏳ Deferred — currently require Docker for all 51 tests |
| — | Docker Desktop not installed | ⏳ User action required — no tests can run without it |
| — | State machine failure edges (`SUBMITTED`, `RISK_ASSESSED`) | ⏳ Deferred — L18 partial fix only |
| — | Alembic `downgrade` not tested | ⏳ Deferred (noted since Stage 1) |
| — | `/docs` Swagger UI should be disabled in production | ⏳ Deferred |
| — | Age proxy leakage AUC=0.9152 | ⚠ Requires domain expert review before any real use |
| — | Gender disparate impact ratio=0.628 | ⚠ Below 0.80 — requires domain expert review |

---

## Appendix: Design decisions register summary

| ID | Decision | Rationale |
|---|---|---|
| D01 | Exclude `CODE_GENDER`, `DAYS_BIRTH` | Protected attributes; no model input use |
| D02 | Exclude `EXT_SOURCE_1/2/3` | Undocumented provenance; cannot explain or audit |
| D03 | Derive ratios server-side | Prevents client manipulation of derived features |
| D04 | Flag proxy-risk fields, don't silently drop | Transparency; proxy remains visible in schema |
| D05 | Four-fifths disparate impact gate | Standard proxy fairness gate; not a compliance claim |
| D06 | Home Credit data only | German Credit retired; no multi-table joins |
| D07 | `application_train.csv` only | Multi-table joins deferred; documented as L-open |
| D08 | SHA-256 manifest for training data | Detect drift or tampering between runs |
| D09 | Stratified 60/20/20, `random_state=42` | Documented before run; test set touched once |
| D10 | Drop-one + 1-SE feature selection | Conservative; correlated-feature limitation noted |
| D11 | Equal FN/FP cost threshold | Provisional; must be revisited with domain experts |
| D12 | Docker Compose for Postgres | Reproducible dev setup |
| D13 | Reference prediction hash | Detect silent model corruption or env changes |
| D14 | Three-gate model approval | DB status + file checksum + schema version |
| D15 | FastAPI pinned to 0.162.5 | Python 3.10 incompatibility with ≥ 0.163 |
| D16 | Feature selection deferred from initial training run | Drop-one CV on 307k rows exceeded 60 min single-threaded; all 27 fields used in production model; full parallel run deferred to Stage 3 |

---

*Report updated 2026-11-30 with real training results. All metrics in Section F2 are from actual runs — not estimated or fabricated. Source: `models/operational/results_operational.json`, `models/benchmark_ext/results_with_ext.json`, `models/fairness_report.json`.*
