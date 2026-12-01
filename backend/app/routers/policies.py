"""Periodic Banking Policy Registry router (accessible to officer and admin)."""
import json
import subprocess
import sys
from pathlib import Path
from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field
from sqlalchemy import text
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session
from .. import audit
from ..db import get_db
from ..deps import CurrentUser, require_roles

router = APIRouter(tags=["policies"])
banker_roles = require_roles("officer", "admin")
admin_only = require_roles("admin")

_REPO_ROOT = Path(__file__).resolve().parents[3]
if str(_REPO_ROOT) not in sys.path:
    sys.path.insert(0, str(_REPO_ROOT))


def get_active_policy(db: Session) -> tuple[str | None, dict | None]:
    """Return (policy_version, rules_dict) for the currently active DB policy, or static fallback."""
    row = db.execute(
        text("""
            SELECT policy_version, rules
            FROM banking_policy_versions
            WHERE is_active = true
            ORDER BY effective_at DESC
            LIMIT 1
        """)
    ).first()
    if row:
        return row[0], row[1]
    from ml.policies.evaluator import load_static_policies
    static = load_static_policies()
    active = next((p for p in static if p.get("is_active")), static[-1] if static else None)
    if active:
        return active.get("policy_version"), active.get("rules")
    return None, None


class PublishPolicyBody(BaseModel):
    policy_version: str = Field(..., min_length=3, max_length=64)
    change_reason: str = Field(..., min_length=10, max_length=2000)
    linked_model_tag: str | None = None
    rules: dict


@router.get("/policies")
def list_periodic_policies(
    user: CurrentUser = Depends(banker_roles),
    db: Session = Depends(get_db),
):
    """Return full chronological archive of periodic banking policy versions + git commit log."""
    rows = db.execute(
        text("""
            SELECT policy_version, effective_at, retired_at, is_active,
                   linked_model_tag, git_commit, change_reason, rules, created_at
            FROM banking_policy_versions
            ORDER BY effective_at DESC, created_at DESC
        """)
    ).all()

    items = [
        {
            "policy_version": r[0],
            "effective_at": r[1].isoformat(),
            "retired_at": r[2].isoformat() if r[2] else None,
            "is_active": r[3],
            "linked_model_tag": r[4],
            "git_commit": r[5],
            "change_reason": r[6],
            "rules": r[7],
            "created_at": r[8].isoformat(),
        }
        for r in rows
    ]

    if not items:
        from ml.policies.evaluator import load_static_policies
        for p in reversed(load_static_policies()):
            items.append({
                "policy_version": p["policy_version"],
                "effective_at": p["effective_at"],
                "retired_at": p.get("retired_at"),
                "is_active": p.get("is_active", False),
                "linked_model_tag": p.get("linked_model_tag"),
                "git_commit": None,
                "change_reason": p["change_reason"],
                "rules": p["rules"],
                "created_at": p["effective_at"],
            })

    git_history: list[dict] = []
    try:
        out = subprocess.check_output(
            ["git", "log", "-n", "12", "--pretty=format:%h|%cs|%s"],
            cwd=str(_REPO_ROOT),
            text=True,
            timeout=3,
        )
        for line in out.splitlines():
            parts = line.split("|", 2)
            if len(parts) == 3:
                git_history.append({"sha": parts[0], "date": parts[1], "message": parts[2]})
    except Exception:
        pass

    return {"policies": items, "git_history": git_history}


@router.post("/admin/policies", status_code=201)
def publish_policy(
    body: PublishPolicyBody,
    admin: CurrentUser = Depends(admin_only),
    db: Session = Depends(get_db),
):
    """Admin/higher authority publishes a new periodic banking policy version with change reason."""
    git_sha = None
    try:
        git_sha = subprocess.check_output(
            ["git", "rev-parse", "HEAD"], cwd=str(_REPO_ROOT), text=True, timeout=2
        ).strip()
    except Exception:
        pass

    try:
        db.execute(
            text("UPDATE banking_policy_versions SET is_active = false, retired_at = now() WHERE is_active = true")
        )
        db.execute(
            text("""
                INSERT INTO banking_policy_versions
                  (policy_version, is_active, linked_model_tag, git_commit, change_reason, rules, created_by)
                VALUES (:pv, true, :tag, :gc, :reason, CAST(:rules AS jsonb), :admin_id)
            """),
            {
                "pv": body.policy_version.strip(),
                "tag": body.linked_model_tag,
                "gc": git_sha,
                "reason": body.change_reason.strip(),
                "rules": json.dumps(body.rules),
                "admin_id": admin.id,
            },
        )
        audit.record(
            db,
            actor_id=admin.id,
            actor_role="admin",
            action="policy.published",
            entity_type="policy",
            payload={"policy_version": body.policy_version.strip(), "change_reason": body.change_reason.strip()},
        )
        db.commit()
    except IntegrityError:
        db.rollback()
        raise HTTPException(409, f"Policy version '{body.policy_version}' already exists")

    return {"policy_version": body.policy_version.strip(), "is_active": True}
