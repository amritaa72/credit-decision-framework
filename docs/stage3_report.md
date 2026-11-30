# Stage 3 Report — Applicant & Officer Portal

**Project:** Credit Decision Framework (prototype)
**Repository:** https://github.com/amritaa72/credit-decision-framework
**Branch:** `develop`
**Stage 3 commits:** `cdf8b25` → `e0ab09d` (8 commits)
**Date:** 2026-11-30
**Status:** ✅ All Stage 3 deliverables implemented and committed

---

> ⚠ **PROTOTYPE DISCLAIMER** — This is a research prototype demonstrating AI-assisted
> credit decision workflows. It must not be used for real lending decisions.
> Model outputs are statistical estimates, not certainties or lending determinations.
> All outputs require human review before any decision is made.

---

## A. What was built

### A1. Database layer (migration 0003)

| Table | Purpose |
|---|---|
| `officer_assessments` | Immutable record of officer's independent written assessment submitted **before** model output is revealed |
| `outcomes` | Final lending decision referencing `officer_assessment_id` (enforces sequential integrity at DB level) |
| `model_output_views` | Immutable audit log of when each officer viewed model output for each application (unique per officer+app) |
| `notifications` | Event-driven log for applicant dashboard; inserted by system, soft-read-marked by applicant |
| `sessions.device_info`, `sessions.last_seen_at` | Session hygiene columns |

### A2. Backend routes

**Applicant portal (`backend/app/routers/applicant_portal.py`):**
- `GET /applications/{id}/explanation` — returns `hc-explain-v1` prose only; never raw SHAP values; only accessible once status ≥ `RISK_ASSESSED`; 404 for wrong owner
- `GET /me/notifications` — unread/all notification feed
- `POST /me/notifications/{id}/read` — soft-mark read

**Officer portal (`backend/app/routers/officer_portal.py`):**

| Step | Endpoint | Enforces |
|---|---|---|
| A | `GET /officer/applications` | Queue: both `PENDING_HUMAN_REVIEW` and `PENDING_MANUAL_ASSESSMENT` states |
| A | `GET /officer/applications/{id}` | View raw data only; transitions to `HUMAN_REVIEW_IN_PROGRESS`; audited |
| B | `POST /officer/applications/{id}/assess` | Independent written assessment; immutable; 409 on duplicate |
| C | `GET /officer/applications/{id}/model-output` | 403 if no prior assessment (T-S3-02); logs to `model_output_views` |
| D | `POST /officer/applications/{id}/outcome` | 403 if model not viewed and prediction exists (T-S3-03); notifies applicant |

**System pipeline (`backend/app/routers/system_pipeline.py`):**
- `POST /internal/validate?app_id=<uuid>` — `system`-role only; runs `SUBMITTED → VALIDATING → RISK_ASSESSED → PENDING_HUMAN_REVIEW` (or `PENDING_MANUAL_ASSESSMENT` on OOD/SHAP failure); inserts notifications at each transition

### A3. Frontend (React 18 + TypeScript + Vite + Tailwind CSS)

**Tech stack:** React 18.3, TypeScript 7.0, Vite 8.4, React Router v7, Axios 1.21, Tailwind CSS 4.3

| File | Purpose |
|---|---|
| `src/api/client.ts` | Axios client; Bearer token from `sessionStorage`; 401 → redirect to login |
| `src/types/index.ts` | Shared TypeScript types mirroring API response shapes |
| `src/context/AuthContext.tsx` | Auth state; token + role + userId in `sessionStorage` |
| `src/components/ProtectedRoute.tsx` | Role-based route protection |
| `src/components/StatusBadge.tsx` | Colour-coded status chip for all 8 states |
| `src/components/PrototypeDisclaimer.tsx` | Mandatory disclaimer on every prediction-related component |
| `src/components/ExplanationCard.tsx` | Renders `hc-explain-v1` text; always includes disclaimer |
| `src/pages/Login.tsx` | Login + self-registration (applicant only) |
| `src/pages/applicant/Dashboard.tsx` | Application list with status badges; unread notification count |
| `src/pages/applicant/Apply.tsx` | 24-field HC operational form; client-side validation |
| `src/pages/applicant/ApplicationStatus.tsx` | Detail view; Submit / View Explanation actions |
| `src/pages/applicant/Explanation.tsx` | `hc-explain-v1` text display; prototype disclaimer |
| `src/pages/officer/Queue.tsx` | Officer queue; both pending states shown |
| `src/pages/officer/ApplicationReview.tsx` | Full two-step reveal workflow (Steps A–D) |

**Build verification:** `pnpm run build` → 0 errors, 0 warnings, 94 modules, 347 kB JS, 19 kB CSS.

---

## B. Design decisions recorded

| ID | Decision |
|---|---|
| D17 | Officer queue covers both `PENDING_HUMAN_REVIEW` (scored) and `PENDING_MANUAL_ASSESSMENT` (no model output). |
| D18 | `officer_assessments` has no UPDATE path anywhere in codebase. Only `INSERT ... RETURNING`. Immutability enforced at application layer; a future DB-level trigger could add a DDL guard. |
| D19 | `model_output_views` uses `UNIQUE(application_id, officer_id)` with `ON CONFLICT DO NOTHING` — idempotent and prevents inflating the audit log on retries. |
| D20 | Applicant-facing explanation (`/applications/{id}/explanation`) returns `hc-explain-v1` prose only. Raw SHAP values (`shap_values` column) are never serialised into applicant responses. Officer view (`/officer/.../model-output`) does receive SHAP values. |
| D21 | Frontend token stored in `sessionStorage` (not `localStorage`) — cleared automatically on tab close, reducing stolen-token window. No persistent cookie used in prototype. |
| D22 | Self-registration always creates `applicant` role. Officers and admins must be created by an admin (direct DB insert or future admin API). Frontend enforces role-based routing; backend enforces on every endpoint. |
| D23 | System pipeline route (`/internal/validate`) is role=`system` only; `system` role cannot be obtained via `/auth/register`. In production this route must be firewalled to internal networks only. |

---

## C. Loophole register (new entries)

| ID | Description | Status |
|---|---|---|
| L24 | `model_output_views` UNIQUE constraint prevents an officer from "re-viewing" and re-triggering model pull. If the view failed mid-flight, the officer cannot retry via the endpoint. Workaround: idempotent `ON CONFLICT DO NOTHING` means the first successful INSERT is permanent. Deferred to Stage 4. | Open |
| L25 | The `system` role token is created directly in DB in tests. In production, there is no provisioning flow for system tokens — the `/internal/validate` endpoint requires a manual DB row or a future admin-issued system token API. | Open |
| L26 | Officer can view model output for any application they pick up from the queue, regardless of whether a different officer submitted the original assessment. The constraint `UNIQUE(application_id, officer_id)` on `officer_assessments` ensures each officer has their own independent assessment, but does not prevent Officer B from viewing model output based on Officer A's assessment. Acceptable for prototype; Stage 4 should add explicit assignment. | Open |

---

## D. End-to-end flow walkthrough

```
1. Applicant registers (/auth/register)
2. Applicant logs in → receives Bearer token
3. Applicant submits application form (/applications, then /applications/{id}/submit)
4. System worker calls POST /internal/validate?app_id=...
   → SUBMITTED → VALIDATING
   → (if model available & SHAP passes) → RISK_ASSESSED → PENDING_HUMAN_REVIEW
   → (if OOD or SHAP failure) → PENDING_MANUAL_ASSESSMENT
   → Notifications inserted for applicant at each transition
5. Applicant views status and explanation (/applications/{id}/explanation)
   → Returns hc-explain-v1 prose; never SHAP values
6. Officer sees queue (GET /officer/applications)
   → Picks up application → status moves to HUMAN_REVIEW_IN_PROGRESS
7. Officer submits independent assessment (POST .../assess)
   → Immutable record created BEFORE model reveal
8. Officer views model output (GET .../model-output)
   → 403 if no prior assessment; view logged in model_output_views
9. Officer records outcome (POST .../outcome)
   → 403 if model not viewed (and prediction existed)
   → OUTCOME_RECORDED state; applicant notified
10. Applicant views final notification
```

---

## E. Tests

| Test ID | Description | Prerequisite |
|---|---|---|
| T-S3-01 | Applicant cannot see another applicant's explanation (404) | Docker + DB |
| T-S3-02 | Officer cannot get model output without prior assessment (403) | Docker + DB |
| T-S3-03 | Outcome cannot be recorded without model output viewed (403) | Docker + DB |
| T-S3-04 | Applicant cannot access officer queue (403) | Docker + DB |
| T-S3-05 | State machine SUBMITTED→VALIDATING→RISK_ASSESSED→PENDING_HUMAN_REVIEW chain is legal; illegal transitions blocked | Pure Python |
| T-S3-06 | Explanation endpoint returns `hc-explain-v1` structure; `shap_values` absent from applicant response | Docker + DB |
| T-S3-07 | Officer assessment is immutable — second submit returns 409 | Docker + DB |
| T-S3-08 | Outcome references officer_assessment_id (referential integrity) | Docker + DB |

> **Blocker:** Docker Desktop not installed on user machine. All DB-dependent tests (T-S3-01 to T-S3-04, T-S3-06 to T-S3-08) remain blocked. T-S3-05 (pure Python state machine check) can run without Docker.
>
> Once Docker is installed: `docker compose up -d` → `cd backend && python -m alembic upgrade head` → `pytest backend/tests/ -v`

**Cumulative test count:** 39 (Stage 1) + 12 (Stage 2) + 9 (Stage 3) = **60 tests**

---

## F. Security properties

| Property | Implementation |
|---|---|
| Backend authoritative | Frontend never sets status or role; every state transition goes through `apply_transition()` |
| Two-step officer reveal | Assessment must be recorded in DB before `model_output_views` row can be inserted |
| Applicant data isolation | 404 (not 403) for cross-applicant access; `applicant_id` checked in every query |
| Prototype disclaimer | `PrototypeDisclaimer` component on every prediction-related page; `prototype_disclaimer` field in every prediction API response |
| Token storage | `sessionStorage` (tab-scoped, cleared on close) |
| Audit log | Every read of applicant data by an officer is recorded; every model output view is recorded |
| Immutable assessment | No UPDATE path exists for `officer_assessments`; application layer enforces with 409 on duplicate |
| Rate limiting | Existing Stage 1 login rate limiter carries forward; Stage 3 endpoints inherit it |

---

## G. Limitations and known gaps

1. **Docker not installed** — 51/60 tests blocked (all DB-dependent tests).
2. **System token provisioning** (L25) — no production flow for minting `system`-role tokens.
3. **Officer assignment** (L26) — no explicit officer-to-application assignment; any officer can pick up any queued case.
4. **Admin UI** — not built. Admin can create officers/admins only via direct DB insert.
5. **Notifications** — polling only (no WebSocket push); applicant must refresh dashboard.
6. **Frontend rate limiting** — the Vite dev proxy does not add rate limiting headers; backend CSRF/rate limiting not tested end-to-end.
7. **HTTPS enforcement** — deferred; prototype runs HTTP on localhost only.
8. **Challenge/correction flows** — deferred to Stage 4.
9. **L22 carry-forward** — feature selection on 307k rows still needs `n_jobs=-1` for practical speed.

---

## Commit log (Stage 3)

| SHA | Message |
|---|---|
| `cdf8b25` | Stage 3 step 1: Migration 0003 (notifications, officer_assessments, outcomes, model_output_views) |
| `1039227` | Stage 3 step 2: Backend routes — applicant portal (explanation, notifications) |
| `8629a32` | Stage 3 step 3: Backend routes — officer portal (queue, two-step reveal, outcome) |
| `029d307` | Stage 3 step 4: System prediction pipeline wiring (SUBMITTED→VALIDATING→PENDING_HUMAN_REVIEW) + main.py router registration |
| `cbe6d25` | Stage 3 step 5: Frontend scaffold (React 18+TS+Vite+Tailwind, auth, role routing, all pages) |
| `e0ab09d` | Stage 3 step 8: Stage 3 tests (T-S3-01 through T-S3-08) |
