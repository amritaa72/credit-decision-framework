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
| **Stage 6** | Officer-approved correction requests preserving `v1` + dual-model re-evaluation, GDPR privacy/minimisation & retention request workflow, persisted `monitoring_batches` & `monitoring_alerts` lifecycle, 4-model benchmark + proxy ablation matrix + Month 1–4 batches, model cards, audit explorer, DB-grounded assistant, dark-navy banking UI (`test_stage6_governance.py` — 3 tests) | Implemented & tested |

---

## Key Capabilities

### 1. Security, RBAC & Tamper-Evident Audit
- **Two PostgreSQL Roles:** Migrations (`0001`–`0006`) run as `cdf_owner`; the FastAPI app connects as `cdf_app` with `UPDATE`/`DELETE` restricted on immutable tables (`audit_events`, `application_data_versions`, `model_predictions`).
- **Authentication (`backend/app/security.py`):** Argon2id password hashing, opaque server-side tokens stored in `sessions`, configurable expiry (`SESSION_TTL_MINUTES=30`), and login rate limiting.
- **8-State Table-Driven State Machine (`backend/app/state_machine.py`):** Row-locked, actor-checked, idempotent transitions (`DRAFT` → `SUBMITTED` → `VALIDATING` → `RISK_ASSESSED` → `PENDING_HUMAN_REVIEW` / `PENDING_MANUAL_ASSESSMENT` → `HUMAN_REVIEW_IN_PROGRESS` → `OUTCOME_RECORDED`).
- **HMAC Audit Chain (`backend/app/audit.py`):** Every mutation appends a hash-chained row inside the same DB transaction (`GET /admin/audit/verify`, `GET /admin/audit/head`, filterable `GET /admin/audit/events`).

### 2. Customer Corrections vs. Server-Side Edit Lock (`corrections.py`)
- **Applicants Cannot Directly Edit Submitted Applications:** `POST /applications/{id}/versions` returns `403 Forbidden`; `v1` remains immutable in PostgreSQL.
- **Structured Correction Requests (`POST /applications/{id}/correction-requests`):** Applicants submit field-level corrections validated against `ApplicationData` (protected/excluded fields like `CODE_GENDER` or `DAYS_BIRTH` are rejected with `422`), optionally linked to a decision challenge, with reason and evidence reference.
- **Authorised Officer Review (`POST /officer/correction-requests/{id}/decide`):** Only officers (`403` for applicants and admins per `D07`) can `APPROVE`, `REJECT`, or `REQUEST_INFO`:
  - `REJECT`: Leaves original application `v1` untouched and logs an audit + notification event.
  - `APPROVE`: Preserves `v1` and its original prediction (`INITIAL`), creates immutable `v(n+1)`, re-evaluates under the **original model release** (`CORRECTION_ORIGINAL_MODEL`) to isolate data changes, and separately evaluates under the **current active model release** (`CORRECTION_CURRENT_MODEL`) if different — never overwriting past predictions.

### 3. Two-Step Anti-Bias Officer Review (`officer_portal.py`)
1. **Step A (`GET /officer/applications/{id}`):** Officer inspects applicant financial profile charts, submitted inputs, **Applicant ID**, and **Loans Held** (with prior-loan alerts). Model score and SHAP values remain hidden.
2. **Step B (`POST /officer/applications/{id}/assess`):** Officer records an immutable independent written assessment (`officer_assessments`).
3. **Step C (`GET /officer/applications/{id}/model-output`):** Logged view (`model_output_views`) unlocks AI default probability, out-of-domain flag, model version metadata, and per-feature SHAP impact chart.
4. **Step D (`POST /officer/applications/{id}/outcome`):** Final `APPROVED` / `DECLINED` / `REFERRED` outcome referencing `officer_assessment_id` is recorded and surfaced to the applicant.

### 4. GDPR-Oriented Privacy, Data Minimisation & Model Governance (`privacy.py`, `admin.py`)
- **Feature Inventory & Scoped GDPR Controls (`/privacy/overview`):** Documents operational fields, proxy-risk tags, exclusion of `CODE_GENDER`/`DAYS_BIRTH`/`EXT_SOURCE_1..3`, and scoped technical controls mapped to GDPR Articles 5, 6, 13–15, 16, 22, 25, 30, and 32 (clearly distinguished from legal compliance certification).
- **Retention-Aware Data Requests (`POST /privacy/requests`, `POST /privacy/requests/{id}/resolve`):** Tracks `DATA_ACCESS`, `RECTIFICATION`, `DELETION`, and `RETENTION_REVIEW` workflows; supports `RETAINED_FOR_LEGAL_EVIDENCE` so deletion requests never silently erase required decision or audit records.
- **Model Registry, Cards & Grounded Assistant (`/admin/models`, `/admin/models/{id}/card`, `/admin/assistant`):** Displays structured model cards, regulatory control status indicators, and a deterministic DB-grounded governance query helper.

### 5. ML Pipeline & Measured Benchmarks (`models/phase2_experiments.json`, `n_test = 61,503`)
- **Operational Schema (`ml/schemas/operational_v1.json`):** Home Credit operational inputs with **excluded protected/undocumented fields** enforced at the API layer via `extra='forbid'`.
- **4-Model Comparison (`ml/monitoring/experiments.py`):**
  - `HistGradientBoosting`: ROC-AUC **`0.6824`** · PR-AUC **`0.1644`** · Brier `0.0714` · Recall `0.3698`
  - `RandomForest`: ROC-AUC `0.6665` · PR-AUC `0.1549` · Brier `0.0718`
  - `LogisticRegression`: ROC-AUC `0.6667` · PR-AUC `0.1490` · Brier `0.0720`
  - `DecisionTree`: ROC-AUC `0.6454` · PR-AUC `0.1347` · Brier `0.0725`
- **4-Variant Proxy Ablation Matrix:**
  - Original 27 features: ROC-AUC `0.6824` · Disparate Impact `0.6285`
  - Without Location: ROC-AUC `0.6748` · Disparate Impact `0.6295`
  - Without Employment: ROC-AUC `0.6729` · Disparate Impact `0.7899` · FPR gap `0.0426`
  - Minimised Top-9 (`L10`): ROC-AUC `0.6638` · Disparate Impact `0.6652`
- **Fairness Mitigation (Kamiran-Calders Reweighting):** Gender Disparate Impact improved `0.6285` → **`0.8459`**, FPR gap reduced `0.0730` → **`0.0219`**, FNR gap reduced `0.1173` → **`0.0744`** (ROC-AUC `0.6824` → `0.6776`, PR-AUC `0.1644` → `0.1648`).
- **SHAP Explanation Stability (`n=20`, ±2% perturbation):** Mean cosine similarity **`0.8888`**, Top-3 rank overlap **`93.33%`**.

### 6. Persistent Drift Monitoring & Decision Replay (`monitoring.py`, `admin.py`)
- **Persistent Monitoring Batches & Alert Lifecycle (`monitoring_batches`, `monitoring_alerts`):** Evaluates PSI and two-sample Kolmogorov-Smirnov tests, runs controlled `SIMULATED` drift scenarios (`Month 1` PSI `0.0` `OK` → `Month 2` `0.1228` `OK` → `Month 3` `0.2908` `ALERT` → `Month 4` `1.0514` `ALERT`), persists threshold breaches, and tracks officer/admin investigation (`INVESTIGATING` / `RESOLVED` / `REMEDIATION_REQUIRED`).
- **Dual Decision Reconstruction (`GET /admin/applications/{id}/reconstruct`):**
  1. Replays historical recorded input + original SHA-256 verified artifact (`|delta| < 1e-6`).
  2. Separately compares historical v1 input against the current active model release (`current_model_comparison`) alongside all preserved `prediction_history` evaluations.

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
│   │                              # corrections, privacy, monitoring, policies, admin, system_pipeline
│   ├── migrations/versions/       # Alembic migrations 0001 through 0006
│   └── tests/                     # test_stage1.py .. test_stage6_governance.py (80 tests)
├── frontend/
│   └── src/
│       ├── api/client.ts          # Axios API wrappers (Bearer token via sessionStorage)
│       ├── components/            # AppShell (dark navy + custom crest), BankHeader,
│       │                          # OfficerShapChart, QueueCharts, ApplicantProfileCharts, ExplanationCard
│       └── pages/                 # Login, Privacy, AuditExplorer, ModelRegistry, Monitoring, Policies,
│                                  # applicant/*, officer/*, admin/Governance
├── ml/                            # data, features, schemas, training, registry, predict, explain, fairness, monitoring
├── models/                        # Saved artifacts + phase2_experiments.json
├── scripts/                       # Docker/DB init, create_admin, seed_demo_data, run_phase2_experiments
├── docs/                          # architecture_and_er.md, data_dictionary.md, design_decisions, loophole_register, state_machine, stage2/3 reports
├── notebooks/                     # Initial dataset inspection notebook
├── docker-compose.yml             # PostgreSQL 16 service (`cdf` and `cdf_test` DBs)
└── .env.example                   # Environment template
```

---

## Frontend Routes (Dark-Navy Governance UI)

| Role | Route | Page |
|---|---|---|
| Public | `/login` | Sign in & applicant self-registration |
| Applicant | `/dashboard` | Applications overview, KPI strip, prior-loan badges, decision status |
| Applicant | `/apply` | Layman-friendly Home Credit loan application form |
| Applicant | `/applications/:id` | Immutable application detail, correction request submission & status tracking |
| Applicant | `/applications/:id/explanation` | `hc-explain-v1` explanation, counterfactual guidance & decision challenge |
| Applicant | `/notifications` | Application, correction & rollback notification feed |
| Authenticated | `/privacy` | GDPR control mapping, feature necessity inventory & data/deletion request portal |
| Officer | `/officer` | Review queue, correction request review panel & portfolio charts |
| Officer | `/officer/applications/:id` | Two-step anti-bias review with top-right Applicant ID & Loans Held |
| Admin | `/admin` | Applications & Borrowers oversight, dual decision replay, rollbacks & DB-grounded assistant |
| Officer / Admin | `/models` | Model registry, benchmark comparisons & structured model cards |
| Officer / Admin | `/audit` | Filterable append-only HMAC audit event explorer & chain verification |
| Officer / Admin | `/monitoring` | Live PSI/KS drift, persisted alert lifecycle, 4-model/ablation charts & simulated batches |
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

# Run Alembic migrations (0001 -> 0006) as cdf_owner
$env:OWNER_DATABASE_URL = "postgresql+psycopg://cdf_owner:<CDF_OWNER_PASSWORD>@localhost/cdf"
python -m alembic upgrade head

# Create initial admin account
$env:DATABASE_URL = "postgresql+psycopg://cdf_app:<CDF_APP_PASSWORD>@localhost/cdf"
$env:AUDIT_HMAC_KEY = "<your-32+-char-hmac-key>"
$env:ADMIN_EMAIL = "admin@example.com"; $env:ADMIN_PASSWORD = "<secure-password>"
python ../scripts/create_admin.py

# Optional: seed demo applicants & run offline benchmark/experiment suite (from repo root)
cd ..
python scripts/seed_demo_data.py
python scripts/run_phase2_experiments.py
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

Tests run against real PostgreSQL (`cdf_test`) — `backend/tests/conftest.py` verifies `*_test` database isolation:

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
| `tests/test_stage6_governance.py` | 3 | Edit lock + officer-approved `correction_requests`, dual-model re-evaluation, GDPR privacy/retention requests, persisted monitoring alerts, model cards & assistant |
| **Total** | **80** | **80 passed** against PostgreSQL 16 |

---

## Documentation

- [`docs/architecture_and_er.md`](docs/architecture_and_er.md) — System architecture & database ER diagrams
- [`docs/data_dictionary.md`](docs/data_dictionary.md) — Operational vs. restricted features, proxy tags & minimisation comparison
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
