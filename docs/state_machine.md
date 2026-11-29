# Application state machine (Stage 1)
Source of truth: `backend/app/state_machine.py` (`TRANSITIONS`). Only `apply_transition()` writes status;
it locks the row (`FOR UPDATE`), validates, updates, and writes the audit event in one transaction.

| From | To | Actor | Exposed via API in Stage 1 |
|---|---|---|---|
| DRAFT | SUBMITTED | applicant (owner) | `POST /applications/{id}/submit` |
| SUBMITTED | VALIDATING | system | no (Stage 2) |
| VALIDATING | RISK_ASSESSED | system | no (Stage 2) |
| RISK_ASSESSED | PENDING_HUMAN_REVIEW | system | no (Stage 2) |
| PENDING_HUMAN_REVIEW | HUMAN_REVIEW_IN_PROGRESS | officer | no (Stage 4) |
| HUMAN_REVIEW_IN_PROGRESS | OUTCOME_RECORDED | officer | no (Stage 4) |

Repeating a transition to the state already held is a no-op (idempotent, no duplicate audit event).
Not yet defined: failure edges (L18), and the case-review / rights-request machines (L06).
