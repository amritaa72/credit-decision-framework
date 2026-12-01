"""Table-driven application lifecycle. The frontend can never write a status; only
apply_transition() can, and only along edges listed here for the listed actor roles."""
from dataclasses import dataclass
from sqlalchemy import text
from sqlalchemy.orm import Session
from . import audit

STATES = [
    "DRAFT", "SUBMITTED", "VALIDATING", "RISK_ASSESSED",
    "PENDING_HUMAN_REVIEW", "HUMAN_REVIEW_IN_PROGRESS", "OUTCOME_RECORDED",
    "PENDING_MANUAL_ASSESSMENT",   # L18: model unavailable / explanation failure → manual path
]

# (source, destination) -> roles allowed to trigger it.  Challenge/correction flows are
# deliberately NOT here (separate state machines, Stage 4) so this one stays simple.
TRANSITIONS: dict[tuple[str, str], set[str]] = {
    ("DRAFT", "SUBMITTED"): {"applicant"},
    ("SUBMITTED", "VALIDATING"): {"system"},
    ("VALIDATING", "RISK_ASSESSED"): {"system"},
    ("VALIDATING", "PENDING_MANUAL_ASSESSMENT"): {"system"},        # L18: no model output produced
    ("RISK_ASSESSED", "PENDING_HUMAN_REVIEW"): {"system"},
    ("PENDING_MANUAL_ASSESSMENT", "HUMAN_REVIEW_IN_PROGRESS"): {"officer"},  # L18 manual path
    ("PENDING_HUMAN_REVIEW", "HUMAN_REVIEW_IN_PROGRESS"): {"officer"},
    ("HUMAN_REVIEW_IN_PROGRESS", "OUTCOME_RECORDED"): {"officer"},
}


class IllegalTransition(Exception):
    pass


@dataclass
class Actor:
    id: object
    role: str  # applicant | officer | admin | system


def check(src: str, dst: str, role: str) -> None:
    allowed = TRANSITIONS.get((src, dst))
    if allowed is None:
        raise IllegalTransition(f"{src} -> {dst} is not a defined transition")
    if role not in allowed:
        raise IllegalTransition(f"role '{role}' may not perform {src} -> {dst}")


def apply_transition(s: Session, application_id, dst: str, actor: Actor, payload: dict | None = None) -> str:
    """Lock the row, validate, update, audit -- one transaction. Returns the resulting status.
    If the application is already in `dst` the call is a no-op (idempotent) and writes nothing."""
    row = s.execute(text("SELECT status FROM applications WHERE id=:i FOR UPDATE"), {"i": application_id}).first()
    if row is None:
        raise LookupError("application not found")
    src = row[0]
    if src == dst:
        return src
    check(src, dst, actor.role)
    s.execute(text("UPDATE applications SET status=:d,row_version=row_version+1,updated_at=now() WHERE id=:i"),
              {"d": dst, "i": application_id})
    audit.record(s, actor_id=actor.id, actor_role=actor.role, action="application.transition",
                 entity_type="application", entity_id=application_id,
                 payload={"from": src, **(payload or {}), "to": dst})
    return dst
