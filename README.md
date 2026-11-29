# credit-decision-framework
Version-aware, explainable and auditable AI credit decision **prototype**. Not a production banking
system, not a certified GDPR-compliant product, not a legally approved lending engine.

## Status (honest)
| Stage | State |
|---|---|
| 0 Review & register | Done: `docs/loophole_register.md` |
| 1 Backend foundation | **Implemented and tested** (36 tests, see below) |
| 2 ML integration | Not started: **no model, no dataset, no predictions exist yet** |
| 3–7 Portals, governance, monitoring, rights workflows | Not started. No frontend exists. |

The earlier-reported metrics (76% accuracy, 41.67% recall) are **unverified**: the notebook that produced
them is not in this repository. They will be recomputed in Stage 2.

## What Stage 1 contains and why
- **PostgreSQL with two roles** (`scripts/db_setup.sh`): migrations run as `cdf_owner`; the app runs as `cdf_app`,
  which can only INSERT/SELECT audit events and data versions. *Why:* append-only and least privilege have to be
  enforced by the database, not by application good behaviour.
- **Auth** (`backend/app/security.py`, `routers/auth.py`): Argon2id, opaque server-side sessions (SHA-256 of the
  token stored), 30-min expiry, logout revocation, login rate limit (in-memory, per process). Self-registration
  can only create applicants; staff are created by an admin.
- **RBAC on the backend** (`deps.py`): every protected route declares its roles; applicants only reach their own
  rows (404 otherwise); admins are not reviewers (separation of duties).
- **Versioned data** (`application_data_versions`): inputs are immutable rows; a correction will add version n+1.
  The schema (`schemas.py`) is **provisional** and *excludes* sex/marital status, foreign-worker status and age.
- **Table-driven state machine** (`state_machine.py`, `docs/state_machine.md`).
- **Tamper-evident audit** (`audit.py`): HMAC hash chain written in the same transaction as the change it records.

## Run it
```bash
# 1. roles + databases (as a Postgres superuser; passwords from env, never in git)
CDF_OWNER_PASSWORD=... CDF_APP_PASSWORD=... ./scripts/db_setup.sh
# 2. configure
cp .env.example .env   # fill in URLs and AUDIT_HMAC_KEY
# 3. migrate (as owner) and run
cd backend && pip install -r requirements.txt
export $(grep -v '^#' ../.env | xargs) && alembic upgrade head
ADMIN_EMAIL=you@example.com ADMIN_PASSWORD=... python ../scripts/create_admin.py
uvicorn app.main:app
# 4. tests (need a *_test database; refuses to run otherwise)
python -m pytest -q
```

## Tests (Stage 1): 36 executed, 36 passed
Run against real PostgreSQL as the restricted role. I mutation-checked two controls: removing the ownership
filter fails T06; making the HMAC ignore `payload` initially **survived** (a gap in my first T18), so T18 was
extended (4 tamper types + deletion) and the mutation is now caught.
Covers T01–T25, T28, T30 of the brief's list where applicable to Stage 1; the remaining brief tests
(correction/reassessment, reproduction, model approval/rollback, drift, retention/rights, etc.) are **not yet
executed** because those features don't exist yet.

## Known limitations (Stage 1)
- Audit chain: deleting the *newest* events is undetectable without an externally stored head (T18b asserts this).
  Anyone holding `AUDIT_HMAC_KEY` can forge a chain. Not anonymisation.
- Login limiter is per-process memory. Sessions are bearer tokens (no cookies → no CSRF surface, but the future
  SPA must store them carefully; XSS would expose them).
- Bearer tokens over plain HTTP in dev; HTTPS/TLS is a deployment requirement not yet implemented or tested.
- Feature schema ranges/codes are provisional until checked against the real dataset.
- Alembic `downgrade` is not tested. No backup/restore procedure yet. `/docs` UI is enabled.
- No compliance claim is made. GDPR matrix is Stage 5.
