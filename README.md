# credit-decision-framework

Version-aware, explainable and auditable AI credit decision **prototype**. Not a production banking
system, not a certified GDPR-compliant product, not a legally approved lending engine.

## Status (honest)

| Stage | State |
|---|---|
| 0 Review & register | Done: `docs/loophole_register.md` (L01–L23) |
| 1 Backend foundation | **Implemented and tested** (39 tests — 36 original + 3 Stage 2 schema/state tests) |
| 2 ML integration | **Implemented and trained** — model pipeline, registry, prediction service, SHAP, fairness report. 51 tests written (S2-01–S2-12). Training completed 2026-11-30. DB integration tests require Docker + PostgreSQL 16. |
| 3–7 Portals, governance, monitoring, rights workflows | Not started. No frontend exists. |

> **Real model metrics (Stage 2 training run, 2026-11-30):**
> - Operational model (27 fields, no EXT_SOURCE): **ROC-AUC 0.6824 · PR-AUC 0.1644** · Recall 36.7% · FPR 15.0%
> - EXT_SOURCE benchmark (30 fields): ROC-AUC 0.7516 · PR-AUC 0.2304 (excluded — undocumented provenance, D02)
> - Fairness: gender DI ratio 0.628 ⚠ · age proxy leakage AUC 0.9152 ⚠
> - Full report: [`docs/stage2_report.md`](docs/stage2_report.md)

---

## What Stage 2 adds

### Infrastructure
- **Docker Compose** (`docker-compose.yml`): Postgres 16-alpine, two databases (`cdf`, `cdf_test`),
  `cdf_owner` / `cdf_app` roles, all provisioned by `scripts/docker-initdb.sh`.

### Feature schema (Home Credit only)
- **`ml/schemas/operational_v1.json`**: 25 operational fields, versioned `"operational-v1"`.
  Excludes protected attributes (`CODE_GENDER`, `DAYS_BIRTH`) and undocumented scores (`EXT_SOURCE_1/2/3`).
- **`backend/app/schemas.py`** updated to match; `extra='forbid'` rejects excluded fields at the API layer.

### ML layer
| Module | Purpose |
|---|---|
| `ml/features/derived.py` | `CREDIT_INCOME_RATIO`, `ANNUITY_INCOME_RATIO`, `CREDIT_GOODS_RATIO`; `DAYS_EMPLOYED` placeholder → `None` |
| `ml/data/loader.py` | Loads `application_train.csv`; shape / target distribution / checksum assertions |
| `ml/training/pipeline.py` | Stratified 60/20/20 split, repeated CV (5×3), LR + HistGradientBoosting, feature selection (drop-one + 1-SE rule), threshold (equal FN/FP cost), calibration check, bootstrap CIs, SHAP background, reference-prediction hash |
| `ml/registry/registry.py` | `register_model()`, `load_approved_model()` (checksum + version gate), `verify_reference_prediction()` |
| `ml/predict/service.py` | Loads only approved model; computes OOD flag; writes immutable `model_predictions` row |
| `ml/explain/shap_explainer.py` | SHAP via LinearExplainer / TreeExplainer; additivity check (tol 1e-3); applicant-facing template `hc-explain-v1`; always writes DB record |
| `ml/fairness/report.py` | FPR/FNR by gender & age band; disparate impact ratio; proxy leakage test (CV AUC) |

### State machine fix (L18)
8-state machine. New state `PENDING_MANUAL_ASSESSMENT` with two new transitions:
- `VALIDATING → PENDING_MANUAL_ASSESSMENT` (system — model unavailable or OOD)
- `PENDING_MANUAL_ASSESSMENT → HUMAN_REVIEW_IN_PROGRESS` (officer)

See `docs/state_machine.md` for the full diagram.

### Database migration `0002`
Creates `model_releases`, `model_predictions`, `explanations` tables. Extends `applications.status`
CHECK to include `PENDING_MANUAL_ASSESSMENT`.

### Design decisions register
`docs/design_decisions.md`: D01–D16 covering schema scope, proxy risk, exclusions, threshold policy,
fairness constraints, FastAPI version pin, feature selection deferral.

---

## Run it (Stage 2)

### Prerequisites
- Docker Desktop installed and running
- Python 3.10+ with pip
- Home Credit data at a path you set as `HC_DATA_DIR`

```powershell
# 1. Create .env from template and fill in passwords / keys
cp .env.example .env
# Edit .env: set POSTGRES_SUPERUSER_PASSWORD, CDF_OWNER_PASSWORD, CDF_APP_PASSWORD,
#            AUDIT_HMAC_KEY, HC_DATA_DIR

# 2. Start Postgres (runs initdb script on first start)
docker compose up -d
# Wait for health check: docker compose ps

# 3. Run migrations (as owner)
cd backend
pip install -r requirements.txt
$env:OWNER_DATABASE_URL="postgresql+psycopg://cdf_owner:<CDF_OWNER_PASSWORD>@localhost/cdf"
python -m alembic upgrade head

# 4. Create admin
$env:DATABASE_URL="postgresql+psycopg://cdf_app:<CDF_APP_PASSWORD>@localhost/cdf"
$env:AUDIT_HMAC_KEY="<your-key>"
$env:ADMIN_EMAIL="admin@example.com"; $env:ADMIN_PASSWORD="<secure>"
python ../scripts/create_admin.py

# 5. Run backend
uvicorn app.main:app --reload
```

### Run tests

```powershell
# Tests run against cdf_test database; conftest asserts DATABASE_URL ends in _test
# Set test env vars before running (or use pytest-dotenv with .env.test)
$env:DATABASE_URL="postgresql+psycopg://cdf_app:<CDF_APP_PASSWORD>@localhost/cdf_test"
$env:OWNER_DATABASE_URL="postgresql+psycopg://cdf_owner:<CDF_OWNER_PASSWORD>@localhost/cdf_test"
$env:AUDIT_HMAC_KEY="test-key-min-32-chars-xxxxxxxxxxxxxxx"

cd backend
python -m pytest tests/test_stage1.py -v   # 39 tests
python -m pytest tests/test_stage2.py -v   # 12 tests
```

### Train the model

```powershell
# From repo root
$env:HC_DATA_DIR="C:\Users\aweso\OneDrive\Desktop\credit_ai\home-credit-default-risk"
pip install -r ml/requirements.txt
python -c "
from ml.data.loader import load_application_train
from ml.training.pipeline import train
df, manifest = load_application_train()
print('Shape:', df.shape, '  Positive rate:', round(df.TARGET.mean(), 4))
results_op  = train(df, 'models/operational',    include_ext=False, run_feature_selection=True)
results_ext = train(df, 'models/benchmark_ext',  include_ext=True,  run_feature_selection=False)
print('Done — see models/ directory')
"
```

---

## Stage 1 baseline (unchanged)

- **PostgreSQL with two roles** (`scripts/db_setup.sh` / Docker): migrations run as `cdf_owner`; app as `cdf_app`.
- **Auth** (`backend/app/security.py`): Argon2id, opaque server-side sessions, 30-min expiry, login rate limit.
- **RBAC**: every route declares its roles; applicants reach only their own rows.
- **Versioned data** (`application_data_versions`): inputs are immutable rows.
- **State machine** (`state_machine.py`): 8 states, table-driven, row-locked, idempotent.
- **Tamper-evident audit** (`audit.py`): HMAC hash chain in same transaction as change.

## Tests

| Suite | Count | Status |
|---|---|---|
| Stage 1 (`test_stage1.py`) | 39 | Require Docker + PostgreSQL |
| Stage 2 (`test_stage2.py`) | 12 | Most are pure Python; 2 require DB |

## Known limitations

- **Audit chain**: deleting the newest events is undetectable without an externally stored head.
- **Login limiter**: per-process memory only (not distributed).
- **No HTTPS** in dev; TLS is a deployment requirement.
- **Model metrics**: real numbers pending first training run (see `docs/stage2_report.md` — not yet written).
- **EXT_SOURCE fields**: excluded from operational schema (undocumented provenance) but noted in benchmark model.
- **Alembic `downgrade`**: not tested.
- **No compliance claim**: GDPR matrix is Stage 5.
- **FastAPI pinned to 0.162.5**: Python 3.10 incompatibility with ≥ 0.163 (D15, L19).
