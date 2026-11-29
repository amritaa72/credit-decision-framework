"""Tamper-evident audit log (HMAC hash chain).

What it gives you: modification, deletion in the middle, and re-ordering of events are
detected, because each event's HMAC covers its content and the previous event's HMAC.
What it does NOT give you: (1) deletion of the newest events is invisible unless the head
(index, hash) was exported elsewhere -- see head(); (2) anyone who holds AUDIT_HMAC_KEY can
forge a valid chain; (3) it is not anonymisation: events therefore carry only pseudonymous
UUIDs and reference ids, never applicant content (so erasure does not break the chain)."""
import hashlib, hmac, json, uuid
from datetime import datetime, timezone
from sqlalchemy import text
from sqlalchemy.orm import Session
from .config import get_settings

GENESIS = "0" * 64
LOCK_ID = 727001  # arbitrary constant for pg_advisory_xact_lock


def _canon(d: dict) -> bytes:
    return json.dumps(d, sort_keys=True, separators=(",", ":"), ensure_ascii=True).encode()


def _mac(fields: dict) -> str:
    return hmac.new(get_settings().audit_hmac_key.encode(), _canon(fields), hashlib.sha256).hexdigest()


def _fields(idx, eid, ts, actor_id, role, action, etype, entity_id, payload, prev):
    return {"i": idx, "id": str(eid), "ts": ts, "actor_id": str(actor_id) if actor_id else None,
            "role": role, "action": action, "et": etype,
            "eid": str(entity_id) if entity_id else None, "p": payload, "prev": prev}


def _iso(ts: datetime) -> str:
    return ts.astimezone(timezone.utc).strftime("%Y-%m-%dT%H:%M:%S.%f+00:00")


def record(s: Session, *, actor_id, actor_role: str, action: str, entity_type: str,
           entity_id=None, payload: dict | None = None) -> int:
    """Append an event INSIDE the caller's transaction: the business change and its audit
    event commit or roll back together, so an audit event can never be silently skipped."""
    payload = payload or {}
    s.execute(text("SELECT pg_advisory_xact_lock(:k)"), {"k": LOCK_ID})  # serialise chain writers
    row = s.execute(text("SELECT chain_index, hash FROM audit_events ORDER BY chain_index DESC LIMIT 1")).first()
    idx, prev = (row[0] + 1, row[1]) if row else (0, GENESIS)
    eid, now = uuid.uuid4(), datetime.now(timezone.utc).replace(microsecond=0)
    ts = _iso(now)
    h = _mac(_fields(idx, eid, ts, actor_id, actor_role, action, entity_type, entity_id, payload, prev))
    s.execute(text("""INSERT INTO audit_events(chain_index,id,ts,actor_id,actor_role,action,entity_type,
                      entity_id,payload,prev_hash,hash) VALUES(:i,:id,:ts,:a,:r,:ac,:et,:ei,CAST(:p AS jsonb),:pv,:h)"""),
              {"i": idx, "id": eid, "ts": now, "a": actor_id, "r": actor_role, "ac": action, "et": entity_type,
               "ei": entity_id, "p": json.dumps(payload), "pv": prev, "h": h})
    return idx


def verify(s: Session) -> dict:
    rows = s.execute(text("""SELECT chain_index,id,ts,actor_id,actor_role,action,entity_type,entity_id,
                             payload,prev_hash,hash FROM audit_events ORDER BY chain_index""")).all()
    prev, expected = GENESIS, 0
    for r in rows:
        idx, eid, ts, actor, role, action, et, ent, payload, ph, h = r
        if idx != expected:
            return {"ok": False, "checked": expected, "failure": f"gap or reorder at index {expected} (found {idx})"}
        if ph != prev:
            return {"ok": False, "checked": expected, "failure": f"broken link at index {idx}"}
        if not hmac.compare_digest(h, _mac(_fields(idx, eid, _iso(ts), actor, role, action, et, ent, payload, ph))):
            return {"ok": False, "checked": expected, "failure": f"content modified at index {idx}"}
        prev, expected = h, expected + 1
    return {"ok": True, "checked": len(rows), "head_index": expected - 1 if rows else None,
            "head_hash": prev if rows else None}


def head(s: Session) -> dict:
    """Export this periodically to storage the DB admin cannot write; it is what detects tail truncation."""
    r = s.execute(text("SELECT chain_index, hash FROM audit_events ORDER BY chain_index DESC LIMIT 1")).first()
    return {"head_index": r[0], "head_hash": r[1]} if r else {"head_index": None, "head_hash": None}
