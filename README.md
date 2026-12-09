# credit-decision-framework

A version-aware, explainable, and auditable AI credit decision **prototype** built with FastAPI, PostgreSQL 16, scikit-learn/SHAP, and React + TypeScript.

> [!IMPORTANT]
> **Prototype Disclaimer:** This is a research prototype demonstrating AI-assisted credit decision governance. It is **not** a production banking system, **not** GDPR-certified, and **not** a legally approved lending engine. Model predictions are statistical risk estimates; every lending outcome requires human officer review.

---

## Stage Overview & Implementation Status

| Stage | Scope | Status |
|---|---|---|
| **Stage 0** | Design review & loophole register (`docs/loophole_register.md`) | Completed |
| **Stage 1** | Least-privilege PostgreSQL roles, Argon2id auth, RBAC, 8-state machine, HMAC audit log (`test_stage1.py` — 42 tests) | Implemented & tested |
| **Stage 2** | Home Credit operational schema (`operational-v1`), ML training pipeline, model checksum registry, SHAP explainer, fairness diagnostics (`test_stage2.py` — 19 tests) | Implemented, trained & tested |
| **Stage 3** | Applicant & Officer portals, two-step anti-bias review, background scoring worker, `hc-explain-v1` explanations, React + Vite UI (`test_stage3.py` — 10 tests) | Implemented & tested |
| **Stage 4** | Customer decision challenges, code/policy provenance, Higher-Authority rollback governance with affected-customer re-assessment (`test_stage4.py` — 2 tests) | Implemented & tested |
| **Stage 4b** | Periodic Banking Policy Registry, per-application policy rule evaluation, git change log, Admin Borrower Oversight, immutable submissions & prior-loan tracking | Implemented & tested |
| **Stage 5** | Drift & fairness monitoring (`/monitoring`), PSI/KS alerts, controlled deployment drift simulation (`SIMULATED`), counterfactual guidance, before/after fairness mitigation, 9-field minimisation & SHAP stability experiments, decision reconstruction (`test_stage5_compliance.py` — 4 tests) | Implemented, run & tested |

---

## Key Capabilities

### 1. Security, RBAC & Tamper-Evident Audit
- **Two PostgreSQL Roles:** Migrations (`0001`–`0005`) run as `cdf_owner`; the FastAPI app connects as `cdf_app` with `UPDATE`/`DELETE` restricted on immutable tables (`audit_events`, `application_data_versions`, `model_predictions`).
- **Authentication (`backend/app/security.py`):** Argon2id password hashing, opaque server-side tokens stored in `sessions`, configurable expiry (`SESSION_TTL_MINUTES=30`), and login rate limiting.
- **8-State Table-Driven State Machine (`backend/app/state_machine.py`):** Row-locked, actor-checked, idempotent transitions (`DRAFT` → `SUBMITTED` → `VALIDATING` → `RISK_ASSESSED` → `PENDING_HUMAN_REVIEW` / `PENDING_MANUAL_ASSESSMENT` → `HUMAN_REVIEW_IN_PROGRESS` → `OUTCOME_RECORDED`).
- **HMAC Audit Chain (`backend/app/audit.py`):** Every mutation appends a hash-chained row inside the same DB transaction (`GET /admin/audit/verify`, `GET /admin/audit/head`).

### 2. Two-Step Anti-Bias Officer Review (`officer_portal.py`)
1. **Step A (`GET /officer/applications/{id}`):** Officer inspects applicant financial profile charts, submitted inputs, **Applicant ID**, and **Loans Held** (with prior-loan alerts). Model score and SHAP values remain hidden.
2. **Step B (`POST /officer/applications/{id}/assess`):** Officer records an immutable independent written assessment (`officer_assessments`).
3. **Step C (`GET /officer/applications/{id}/model-output`):** Logged view (`model_output_views`) unlocks AI default probability, out-of-domain flag, model version metadata, and per-feature SHAP impact chart.
4. **Step D (`POST /officer/applications/{id}/outcome`):** Final `APPROVED` / `DECLINED` / `REFERRED` outcome referencing `officer_assessment_id` is recorded and surfaced to the applicant.

### 3. Immutable Submissions, Policy Versioning & Prior-Loan Tracking
- **No Post-Creation Applicant Edits:** `POST /applications/{id}/versions` is blocked (`403`); `v1` / `v2` / `v3` represent the system/policy versions under which applications were evaluated over time, not applicant-edited revisions.
- **New Loan = New Application ID + Prior-Loan History:** Repeat applicants submit a fresh application under a distinct UUID. Applicant, Officer, and Admin endpoints automatically compute `loan_history` (`has_prior_applications`, `has_prior_loan`, `prior_applications_count`, `prior_approved_loans_count`, `total_loans_held`).
- **Officer & Admin Top-Right Header Card:** Clicking any application in Officer Review (`ApplicationReview.tsx`) or Admin Governance (`Governance.tsx` via `GET /admin/applications/{id}`) displays **Applicant ID** and **Loans Held** at the top-right.

### 4. Customer Challenges, Model Rollback & Banking Policy Registry
- **Challenges & Rollbacks (`Stage 4`):** Applicants can challenge recorded decisions; officers can log provenance discrepancies and escalate model rollback proposals to Admin (`POST /admin/rollbacks/{id}/decide`), which retires the flagged release, restores the target model version, notifies affected customers, and triggers re-assessment.
- **Periodic Policy Archive (`Stage 4b`):** Officer/Admin view (`GET /policies`) and Admin publishing (`POST /admin/policies`) track banking rule versions alongside repository git commit history and evaluate applications against the active policy rules.

### 5. ML Pipeline & Honest Model Metrics (Stage 2 Run, 2026-11-30)
- **Operational Schema (`ml/schemas/operational_v1.json`):** Home Credit operational inputs with **excluded protected/undocumented fields** (`CODE_GENDER`, `DAYS_BIRTH`, `EXT_SOURCE_1/2/3`, pre-derived ratios) enforced at the API layer via `extra='forbid'`.
- **Derived Features (`ml/features/derived.py`):** Computes `CREDIT_INCOME_RATIO`, `ANNUITY_INCOME_RATIO`, `CREDIT_GOODS_RATIO`, and maps the Home Credit `DAYS_EMPLOYED = 365243` sentinel to `None`.
- **Operational Model (27 fields, no `EXT_SOURCE`):** **ROC-AUC `0.6824`** · **PR-AUC `0.1644`** · Brier `0.0714`.
- **Minimised Model (Top-9 `L10` fields):** **ROC-AUC `0.6638`** · **PR-AUC `0.1491`** · Brier `0.0720` (`python scripts/run_phase2_experiments.py` → `models/phase2_experiments.json`).
- **`EXT_SOURCE` Benchmark (30 fields):** ROC-AUC `0.7516` · PR-AUC `0.2304` (excluded from operational inference due to undocumented provenance; see Decision `D02`).
- **Before vs. After Fairness Mitigation (Kamiran-Calders `(CODE_GENDER, TARGET)` sample reweighting in training, 0 protected fields at inference):** Gender Disparate Impact Ratio improved from `0.6285` → **`0.8459`**, FPR gap reduced `0.0730` → **`0.0219`**, FNR gap reduced `0.1173` → **`0.0744`** (with ROC-AUC `0.6824` → `0.6776`, PR-AUC `0.1644` → `0.1648`).
- **SHAP Explanation Stability (`n=20`, ±2% numeric perturbation):** Mean cosine similarity **`0.8888`**, Top-3 factor rank overlap **`93.3%`**.
- **Applicant Explanations & Counterfactuals (`ml/explain/shap_explainer.py`, `ml/explain/counterfactual.py`):** Uses `hc-explain-v1` plain-language narratives + optional model-computed What-If guidance for applicants (raw SHAP coefficients are never exposed to applicants).

### 6. Continuous Drift Monitoring & Decision Reconstruction (Stage 5)
- **Live Feature & Score Drift (`ml/monitoring/drift.py`, `GET /monitoring/summary`):** Computes Population Stability Index (PSI) and two-sample Kolmogorov-Smirnov tests against `models/operational/reference_stats.json` with threshold alerts (`WARN` PSI ≥ `0.10`, `ALERT` PSI ≥ `0.25` or KS `p < 0.05`).
- **Deployment Drift Simulation (`POST /monitoring/simulate-drift`):** Injects controlled covariate shifts (`macro_stress` / `income_drop`, explicitly tagged `SIMULATED` per `L13`) to verify threshold alerts.
- **Decision Reconstruction (`GET /admin/applications/{id}/reconstruct`):** Verifies stored inputs, artifact SHA-256, recomputes prediction probability (`|delta| < 1e-6`), checks outcome ↔ assessment linkage, and verifies the HMAC audit chain.

---

## Repository Layout

```text
credit-decision-framework/
├── backend/
│   ├── app/
│   │   ├── main.py                # FastAPI app, routers, background scoring worker
│   │   ├── config.py              # Environment settings loader
│   │   ├── db.py                  # SQLAlchemy session management (cdf_app)
│   │   ├── security.py            # Argon2id hashing & session tokens
│   │   ├── deps.py                # Auth & RBAC dependencies
│   │   ├── schemas.py             # Home Credit operational-v1 Pydantic schema
│   │   ├── state_machine.py       # 8-state row-locked transition engine
│   │   ├── audit.py               # Transactional HMAC hash-chain logger
│   │   └── routers/               # auth, applications, applicant_portal, officer_portal,
│   │                              # admin, policies, system_pipeline
│   ├── migrations/versions/       # Alembic migrations 0001 through 0005
│   └── tests/                     # test_stage1.py .. test_stage4.py (73 tests)
├── frontend/
│   └── src/
│       ├── api/client.ts          # Axios API wrappers (Bearer token via sessionStorage)
│       ├── components/            # BankHeader, StatusBadge, ApplicantProfileCharts,
│       │                          # OfficerShapChart, QueueCharts, ExplanationCard, etc.
│       └── pages/                 # Login, applicant/*, officer/*, admin/Governance, Policies
├── ml/
│   ├── data/                      # Home Credit dataset loader & assertions
│   ├── features/                  # Derived ratios & DAYS_EMPLOYED preprocessing
│   ├── schemas/                   # operational_v1.json
│   ├── training/                  # Stratified 60/20/20 split, CV, calibration, bootstrap CIs
│   ├── registry/                  # Model artifact SHA-256 checksum & approval gate
│   ├── predict/                   # Prediction service + OOD check
│   ├── explain/                   # SHAP explainer + additivity verification
│   ├── fairness/                  # Disparate impact & proxy leakage evaluation
│   └── policies/                  # Banking policy evaluator
├── models/                        # Saved model artifacts (operational / benchmark_ext)
├── scripts/                       # Docker/DB init, create_admin, seed_demo_data, training runners
├── docs/                          # loophole_register, design_decisions, state_machine, stage2/3 reports
├── notebooks/                     # Initial dataset inspection notebook
├── docker-compose.yml             # PostgreSQL 16 service (`cdf` and `cdf_test` DBs)
└── .env.example                   # Environment template
```

---

## Frontend Routes

| Role | Route | Page |
|---|---|---|
| Public | `/login` | Sign in & applicant self-registration |
| Applicant | `/dashboard` | Applications list, KPI strip, prior-loan badges, decision status |
| Applicant | `/apply` | Layman-friendly Home Credit loan application form |
| Applicant | `/applications/:id` | Immutable application detail, policy version, status & loan history |
| Applicant | `/applications/:id/explanation` | `hc-explain-v1` explanation & challenge submission |
| Applicant | `/notifications` | Application & rollback notification feed |
| Officer | `/officer` | Review queue (`PENDING_HUMAN_REVIEW` / `PENDING_MANUAL_ASSESSMENT`) & charts |
| Officer | `/officer/applications/:id` | Two-step anti-bias review with top-right Applicant ID & Loans Held |
| Admin | `/admin` | Applications & Borrowers oversight (top-right ID + Loans Held) & Rollback Governance |
| Officer / Admin | `/monitoring` | Live PSI/KS drift alerts, controlled `SIMULATED` drift testing, fairness mitigation, minimisation & stability metrics |
| Officer / Admin | `/policies` | Periodic banking policy archive, rule diffs & git change log |

---

## Quick Start (Local Development — PowerShell)

### Prerequisites
- **Docker Desktop** running (for PostgreSQL 16)
- **Python 3.10+** with `pip`
- **Node.js 18+** & **pnpm** (or `npm`)
- Home Credit dataset (`application_train.csv`) stored outside the repo at `HC_DATA_DIR` (optional unless re-training or seeding from CSV)

### 1. Environment & Database

```powershell
cp .env.example .env
# Edit .env and set:
#   POSTGRES_SUPERUSER_PASSWORD, CDF_OWNER_PASSWORD, CDF_APP_PASSWORD,
#   DATABASE_URL, OWNER_DATABASE_URL, AUDIT_HMAC_KEY (>= 32 chars), HC_DATA_DIR

docker compose up -d db
docker compose ps
```

### 2. Backend Migrations, Admin & Demo Data

```powershell
cd backend
pip install -r requirements.txt

# Run Alembic migrations (0001 -> 0005) as cdf_owner
$env:OWNER_DATABASE_URL = "postgresql+psycopg://cdf_owner:<CDF_OWNER_PASSWORD>@localhost/cdf"
python -m alembic upgrade head

# Create initial admin account
$env:DATABASE_URL = "postgresql+psycopg://cdf_app:<CDF_APP_PASSWORD>@localhost/cdf"
$env:AUDIT_HMAC_KEY = "<your-32+-char-hmac-key>"
$env:ADMIN_EMAIL = "admin@example.com"; $env:ADMIN_PASSWORD = "<secure-password>"
python ../scripts/create_admin.py

# Optional: seed demo applicants across policy versions (run from repo root)
cd ..
python scripts/seed_demo_data.py
```

### 3. Start Backend API

```powershell
cd backend
uvicorn app.main:app --reload
```
- FastAPI runs at `http://localhost:8000` (Swagger docs at `/docs`, health check at `/health`).
- A background worker in `app.main` automatically polls `SUBMITTED` applications and runs the ML + SHAP pipeline.

### 4. Start Frontend UI (new terminal)

```powershell
cd frontend
pnpm install
pnpm run dev
```
- Vite runs at `http://localhost:5173` and proxies `/api/*` requests to `http://localhost:8000`.
- Production check: `pnpm run build` (`tsc -b && vite build`) and `pnpm run lint` (`oxlint`).

---

## Running Tests

Tests run against real PostgreSQL (`cdf_test`) — `backend/tests/conftest.py` automatically maps `.env` values to `*_test` and asserts the database name ends in `_test`:

```powershell
cd backend
python -m pytest tests/ -v
```

| Suite | Tests | Coverage |
|---|---:|---|
| `tests/test_stage1.py` | 42 | Auth, Argon2id, sessions, rate limit, RBAC, schema validation, state machine, HMAC audit tamper detection |
| `tests/test_stage2.py` | 19 | `DAYS_EMPLOYED` sentinel, derived ratios, checksum verification, version mismatch, no-leakage, SHAP failure/additivity |
| `tests/test_stage3.py` | 10 | Access controls, two-step reveal (`T-S3-02`/`03`), immutability of assessments & submissions, prior-loan tracking |
| `tests/test_stage4.py` | 2 | Challenge provenance, rollback escalation/execution, periodic policy archive & evaluation |
| `tests/test_stage5_compliance.py` | 4 | Queue in-progress retention, `loan_history` on create/submit, PSI/KS drift alerts & simulation, counterfactuals & reconstruction |
| **Total** | **77** | **77 passed** against PostgreSQL 16 |

---

## Documentation

- [`docs/loophole_register.md`](docs/loophole_register.md) — Identified risks & mitigations (`L01`–`L26`)
- [`docs/design_decisions.md`](docs/design_decisions.md) — Architecture & schema trade-offs (`D01`–`D23`)
- [`docs/state_machine.md`](docs/state_machine.md) — Full 8-state transition diagram & actor rules
- [`docs/stage2_report.md`](docs/stage2_report.md) — Training methodology, model comparison & fairness report
- [`docs/stage3_report.md`](docs/stage3_report.md) — Portal architecture, two-step reveal & frontend inventory

---

## Known Limitations

- **Audit chain tail truncation:** Deleting only the newest events cannot be detected without checking an externally exported audit head (`GET /admin/audit/head`).
- **Rate limiter scope:** Login rate limiting is in-memory per process (not distributed across workers).
- **Transport security:** Local development runs over HTTP; HTTPS/TLS and disabling `/docs` are deployment requirements.
- **Excluded external scores:** `EXT_SOURCE_1/2/3` are excluded from live operational scoring due to undocumented provenance (`D02`).
- **Alembic downgrades & regulatory certification:** Schema `downgrade` paths are untested, and no formal GDPR / regulatory compliance certification is claimed.
- **FastAPI version pin:** Pinned to `0.162.5` for Python 3.10 compatibility (`D15`, `L19`).
