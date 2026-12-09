# System Architecture & Entity-Relationship Design

## High-Level Decision Governance Lifecycle

```mermaid
flowchart LR
    U[Customer Portal] -->|Submit Application v1| API[FastAPI Backend]
    API -->|Store Immutable Snapshot| DB[(PostgreSQL 16)]
    API -->|Operational v1 Features| ML[ML & XAI Engine]
    ML -->|Probability + SHAP + Counterfactuals| API
    API -->|Two-Step Blind Review| OFF[Bank Officer Portal]
    OFF -->|Step A Independent Notes| API
    OFF -->|Step B View AI + Record Outcome| API
    U -->|Contest Decision / Correction Request| API
    OFF -->|Approve / Reject / Request Info| API
    API -->|Creates v(n+1) & Re-Evaluates| ML
    API -->|Append-Only HMAC Chain| AUD[(audit_events)]
    MON[Monitoring & Fairness Engine] -->|PSI / KS + Persistent Alerts| DB
    ADM[Governance & Auditor Console] -->|Replay & Audit Chain Verify| API
```

## Role & Data Isolation Architecture

- **PostgreSQL Dual-Role Separation (`0001`–`0006`)**:
  - `cdf_owner`: Runs Alembic migrations and owns tables/triggers.
  - `cdf_app`: Least-privilege runtime role (`SELECT`/`INSERT`/`UPDATE` on operational tables, **`INSERT`-only** on `audit_events` — `UPDATE` and `DELETE` blocked by trigger & privileges).
- **Protected Attribute Separation (`operational-v1`)**:
  - Operational prediction inputs exclude `CODE_GENDER`, `DAYS_BIRTH`, and external undocumented bureau scores (`EXT_SOURCE_1/2/3`) via Pydantic `extra="forbid"`.
  - Fairness evaluation and proxy leakage audits run offline on separated evaluation-only data (`ml/fairness/report.py`, `ml/monitoring/experiments.py`).
- **Immutability & Officer-Approved Correction Workflow**:
  - Applicants **cannot** call `POST /applications/{id}/versions` (`403 Forbidden`).
  - Applicants submit structured field-level correction requests (`POST /applications/{id}/correction-requests`).
  - Only an authorised officer (`POST /officer/correction-requests/{id}/decide`) can `APPROVE`, `REJECT`, or `REQUEST_INFO`.
  - On `APPROVE`, `v1` and its original prediction remain intact, `v(n+1)` is created, and the system stores separate `ORIGINAL_MODEL_REEVAL` and `CURRENT_MODEL_REEVAL` evaluations.

## Entity-Relationship Diagram

```mermaid
erDiagram
    users ||--o{ sessions : holds
    users ||--o{ applications : submits
    users ||--o{ notifications : receives
    users ||--o{ privacy_requests : initiates

    applications ||--|{ application_data_versions : "immutable versions"
    applications ||--o{ model_predictions : "non-overwritten evals"
    applications ||--o{ decision_challenges : challenges
    applications ||--o{ correction_requests : "field rectifications"
    applications ||--o{ officer_assessments : "step A notes"
    applications ||--o{ outcomes : "final human decision"

    application_data_versions ||--o{ model_predictions : evaluated_on
    model_releases ||--o{ model_predictions : scored_by
    model_predictions ||--o| explanations : explained_by

    decision_challenges ||--o{ correction_requests : triggers
    decision_challenges ||--o{ rollback_proposals : escalates_to

    model_releases ||--o{ monitoring_batches : monitored_in
    monitoring_batches ||--o{ monitoring_alerts : raises

    audit_events {
        bigint chain_index PK
        timestamptz ts
        uuid actor_id
        text actor_role
        text action
        text entity_type
        uuid entity_id
        jsonb payload
        text prev_hash
        text event_hash
    }
```
