# Application state machine (Stage 2)

Source of truth: `backend/app/state_machine.py` (`TRANSITIONS`). Only `apply_transition()` writes status;
it locks the row (`FOR UPDATE`), validates, updates, and writes the audit event in one transaction.

## State diagram (8 states)

```
DRAFT
  │  DRAFT → SUBMITTED (applicant/owner)
  ▼
SUBMITTED
  │  SUBMITTED → VALIDATING (system)
  ▼
VALIDATING ──────────────────────────────────────────────────► PENDING_MANUAL_ASSESSMENT
  │  VALIDATING → RISK_ASSESSED (system)                            │  PENDING_MANUAL_ASSESSMENT →
  ▼  VALIDATING → PENDING_MANUAL_ASSESSMENT (system, L18 fix)       │  HUMAN_REVIEW_IN_PROGRESS (officer)
RISK_ASSESSED                                                        │
  │  RISK_ASSESSED → PENDING_HUMAN_REVIEW (system)                  │
  ▼                                                                  │
PENDING_HUMAN_REVIEW ◄──────────────────────────────────────────────┘
  │  PENDING_HUMAN_REVIEW → HUMAN_REVIEW_IN_PROGRESS (officer)
  ▼
HUMAN_REVIEW_IN_PROGRESS
  │  HUMAN_REVIEW_IN_PROGRESS → OUTCOME_RECORDED (officer)
  ▼
OUTCOME_RECORDED
```

## Transition table

| # | From | To | Actor | Stage | Notes |
|---|---|---|---|---|---|
| 1 | `DRAFT` | `SUBMITTED` | applicant (owner) | 1 | `POST /applications/{id}/submit` |
| 2 | `SUBMITTED` | `VALIDATING` | system | 2 | ML validation pipeline kicks off |
| 3 | `VALIDATING` | `RISK_ASSESSED` | system | 2 | Model prediction written to `model_predictions` |
| 4 | `VALIDATING` | `PENDING_MANUAL_ASSESSMENT` | system | 2 | **L18 fix**: model unavailable or OOD — routes to human |
| 5 | `RISK_ASSESSED` | `PENDING_HUMAN_REVIEW` | system | 2 | Automatic routing after ML assessment |
| 6 | `PENDING_MANUAL_ASSESSMENT` | `HUMAN_REVIEW_IN_PROGRESS` | officer | 2 | **L18 fix**: officer picks up unscored case |
| 7 | `PENDING_HUMAN_REVIEW` | `HUMAN_REVIEW_IN_PROGRESS` | officer | 4 | Officer picks up scored case |
| 8 | `HUMAN_REVIEW_IN_PROGRESS` | `OUTCOME_RECORDED` | officer | 4 | Final lending decision |

## Rules

- Repeating a transition to the state already held is a **no-op** (idempotent; no duplicate audit event).
- `apply_transition()` acquires a `SELECT … FOR UPDATE` row lock before reading status to prevent races.
- Only the ML pipeline service account may invoke system transitions (2–5).
- Only officers may invoke officer transitions (6–8).
- Applicants may only invoke transition 1 on their own application.
- Every transition emits one `APPLICATION_STATUS_CHANGED` audit event in the same DB transaction.

## L18 fix (Stage 2)

Before Stage 2 the transition graph had no exit path from `VALIDATING` when a model was unavailable or
when the input was out-of-distribution. Applications could become permanently stuck. Stage 2 adds:

- State `PENDING_MANUAL_ASSESSMENT` (new)
- Transition 4: `VALIDATING → PENDING_MANUAL_ASSESSMENT` (system)
- Transition 6: `PENDING_MANUAL_ASSESSMENT → HUMAN_REVIEW_IN_PROGRESS` (officer)

The `model_predictions` table records whether the OOD flag was set and why the case was routed manually.
Migration `0002_stage2_ml_tables.py` extends the `applications.status` CHECK constraint to include
`PENDING_MANUAL_ASSESSMENT`.

## Still open (future stages)

- Failure edges from `SUBMITTED` and `RISK_ASSESSED` (e.g. data quality hard-fail → `REJECTED_INVALID`)
- Case-review / rights-request sub-machines (L06, Stage 5)
- Timeout / expiry edges (application abandoned without officer action)
