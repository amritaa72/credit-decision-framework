"""Seed demo applicants and versioned applications (v1, v2, v3) into the cdf database.

Creates 75 distinct applicants:
  - 25 applicants at current version v1
  - 25 applicants at current version v2 (with v1 + v2 immutable rows)
  - 25 applicants at current version v3 (with v1 + v2 + v3 immutable rows)

Each application uses realistic Home Credit operational-v1 profiles, runs through the
real ML + SHAP pipeline, and leaves a mix of PENDING_HUMAN_REVIEW (in officer queue),
OUTCOME_RECORDED, and DRAFT states.

Usage (from repo root):
    python scripts/seed_demo_data.py
"""
from __future__ import annotations

import json
import os
import sys
import uuid
from datetime import datetime, timedelta, timezone
from pathlib import Path

import pandas as pd
from dotenv import dotenv_values
from sqlalchemy import create_engine, text
from sqlalchemy.orm import sessionmaker

REPO_ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(REPO_ROOT))
sys.path.insert(0, str(REPO_ROOT / "backend"))

from backend.app import audit  # noqa: E402
from backend.app.routers.system_pipeline import run_pipeline_for_application  # noqa: E402
from backend.app.schemas import ApplicationData, FEATURE_SCHEMA_VERSION  # noqa: E402
from backend.app.security import hash_password  # noqa: E402
from backend.app.state_machine import Actor, apply_transition  # noqa: E402

DEMO_PW = "DemoApplicant123!!"
V2_REASONS = [
    "Updated declared annual income after payslip verification",
    "Adjusted requested loan amount and monthly payment",
    "Corrected goods price and family member count",
]
V3_REASONS = [
    "Updated employment duration and ID document issue date",
    "Final loan amount revision requested by applicant",
    "Confirmed property ownership and contact phone details",
]


def _load_hc_profiles(n: int = 75) -> list[dict]:
    """Load n valid ApplicationData dicts from application_train.csv (or fallback)."""
    env = dotenv_values(REPO_ROOT / ".env")
    hc_dir = env.get("HC_DATA_DIR") or os.environ.get("HC_DATA_DIR")
    csv_path = Path(hc_dir) / "application_train.csv" if hc_dir else None

    profiles: list[dict] = []
    if csv_path and csv_path.exists():
        df = pd.read_csv(csv_path, nrows=600)
        for _, row in df.iterrows():
            days_emp = row.get("DAYS_EMPLOYED")
            if pd.isna(days_emp) or float(days_emp) > 0:
                days_emp = -1200.0
            days_id = row.get("DAYS_ID_PUBLISH")
            if pd.isna(days_id) or float(days_id) > 0:
                days_id = -1500.0
            occ = row.get("OCCUPATION_TYPE")
            occ_val = None if pd.isna(occ) else str(occ)
            ann = row.get("AMT_ANNUITY")
            goods = row.get("AMT_GOODS_PRICE")
            fam = row.get("CNT_FAM_MEMBERS")
            car_age = row.get("OWN_CAR_AGE")
            fam_status = str(row.get("NAME_FAMILY_STATUS", "Married"))
            if fam_status == "Unknown":
                fam_status = "Single / not married"

            candidate = {
                "NAME_CONTRACT_TYPE": str(row["NAME_CONTRACT_TYPE"]),
                "AMT_CREDIT": float(row["AMT_CREDIT"]),
                "AMT_INCOME_TOTAL": float(row["AMT_INCOME_TOTAL"]),
                "AMT_ANNUITY": None if pd.isna(ann) else float(ann),
                "AMT_GOODS_PRICE": None if pd.isna(goods) else float(goods),
                "FLAG_OWN_CAR": str(row["FLAG_OWN_CAR"]),
                "FLAG_OWN_REALTY": str(row["FLAG_OWN_REALTY"]),
                "OWN_CAR_AGE": None if pd.isna(car_age) else min(100.0, max(0.0, float(car_age))),
                "CNT_CHILDREN": int(row["CNT_CHILDREN"]),
                "CNT_FAM_MEMBERS": 1.0 if pd.isna(fam) else max(1.0, float(fam)),
                "NAME_FAMILY_STATUS": fam_status,
                "NAME_INCOME_TYPE": str(row["NAME_INCOME_TYPE"]),
                "DAYS_EMPLOYED": float(days_emp),
                "OCCUPATION_TYPE": occ_val,
                "ORGANIZATION_TYPE": str(row["ORGANIZATION_TYPE"]),
                "NAME_EDUCATION_TYPE": str(row["NAME_EDUCATION_TYPE"]),
                "NAME_HOUSING_TYPE": str(row["NAME_HOUSING_TYPE"]),
                "DAYS_ID_PUBLISH": float(days_id),
                "FLAG_WORK_PHONE": int(row["FLAG_WORK_PHONE"]),
                "FLAG_PHONE": int(row["FLAG_PHONE"]),
                "FLAG_EMAIL": int(row["FLAG_EMAIL"]),
                "REGION_RATING_CLIENT": int(row["REGION_RATING_CLIENT"]),
                "REG_CITY_NOT_WORK_CITY": int(row["REG_CITY_NOT_WORK_CITY"]),
                "LIVE_CITY_NOT_WORK_CITY": int(row["LIVE_CITY_NOT_WORK_CITY"]),
            }
            try:
                validated = ApplicationData(**candidate).model_dump()
                profiles.append(validated)
            except Exception:
                continue
            if len(profiles) >= n:
                break

    if len(profiles) < n:
        base = {
            "NAME_CONTRACT_TYPE": "Cash loans", "AMT_CREDIT": 250000.0,
            "AMT_INCOME_TOTAL": 180000.0, "AMT_ANNUITY": 15000.0,
            "AMT_GOODS_PRICE": 220000.0, "FLAG_OWN_CAR": "N", "FLAG_OWN_REALTY": "Y",
            "OWN_CAR_AGE": 0.0, "CNT_CHILDREN": 0, "CNT_FAM_MEMBERS": 2.0,
            "NAME_FAMILY_STATUS": "Married", "NAME_INCOME_TYPE": "Working",
            "DAYS_EMPLOYED": -1800.0, "OCCUPATION_TYPE": "Laborers",
            "ORGANIZATION_TYPE": "Business Entity Type 3",
            "NAME_EDUCATION_TYPE": "Secondary / secondary special",
            "NAME_HOUSING_TYPE": "House / apartment", "DAYS_ID_PUBLISH": -2000.0,
            "FLAG_WORK_PHONE": 1, "FLAG_PHONE": 1, "FLAG_EMAIL": 1,
            "REGION_RATING_CLIENT": 2, "REG_CITY_NOT_WORK_CITY": 0,
            "LIVE_CITY_NOT_WORK_CITY": 0,
        }
        while len(profiles) < n:
            idx = len(profiles)
            p = dict(base)
            p["AMT_CREDIT"] = 120000.0 + (idx % 10) * 45000.0
            p["AMT_INCOME_TOTAL"] = 90000.0 + (idx % 8) * 35000.0
            profiles.append(ApplicationData(**p).model_dump())

    return profiles[:n]


def main():
    env = dotenv_values(REPO_ROOT / ".env")
    db_url = env.get("DATABASE_URL") or os.environ["DATABASE_URL"]
    assert not db_url.rstrip("/").endswith("_test"), "Do not seed _test database"

    eng = create_engine(db_url)
    Session = sessionmaker(bind=eng, expire_on_commit=False)
    profiles = _load_hc_profiles(75)
    pw_hash = hash_password(DEMO_PW)

    with Session() as db:
        officer_id = db.execute(
            text("SELECT id FROM users WHERE role='officer' ORDER BY created_at LIMIT 1")
        ).scalar()

        created_count = 0
        scored_count = 0
        completed_count = 0
        now = datetime.now(timezone.utc)

        for target_ver in (1, 2, 3):
            for i in range(1, 26):
                idx = (target_ver - 1) * 25 + (i - 1)
                email = f"applicant.v{target_ver}.{i:02d}@demo.com"
                existing_uid = db.execute(
                    text("SELECT id FROM users WHERE lower(email)=lower(:e)"),
                    {"e": email},
                ).scalar()
                if existing_uid:
                    uid = existing_uid
                else:
                    uid = db.execute(
                        text("INSERT INTO users(email,password_hash,role) VALUES(:e,:p,'applicant') RETURNING id"),
                        {"e": email, "p": pw_hash},
                    ).scalar()
                    audit.record(db, actor_id=uid, actor_role="applicant", action="user.registered",
                                 entity_type="user", entity_id=uid)

                existing_app = db.execute(
                    text("SELECT id FROM applications WHERE applicant_id=:u LIMIT 1"),
                    {"u": uid},
                ).scalar()
                if existing_app:
                    continue

                base_ts = now - timedelta(days=(75 - idx) * 0.2)
                d1 = dict(profiles[idx])
                aid = db.execute(
                    text("""
                        INSERT INTO applications(applicant_id, status, current_version_no, created_at, updated_at)
                        VALUES (:u, 'DRAFT', 1, :ts, :ts) RETURNING id
                    """),
                    {"u": uid, "ts": base_ts},
                ).scalar()
                db.execute(
                    text("""
                        INSERT INTO application_data_versions
                          (application_id, version_no, data, feature_schema_version, created_by, reason, created_at)
                        VALUES (:a, 1, CAST(:d AS jsonb), :f, :u, 'initial submission', :ts)
                    """),
                    {"a": aid, "d": json.dumps(d1), "f": FEATURE_SCHEMA_VERSION, "u": uid, "ts": base_ts},
                )
                audit.record(db, actor_id=uid, actor_role="applicant", action="application.created",
                             entity_type="application", entity_id=aid,
                             payload={"data_version": 1, "feature_schema": FEATURE_SCHEMA_VERSION})

                latest_ver = 1
                if target_ver >= 2:
                    d2 = dict(d1)
                    d2["AMT_INCOME_TOTAL"] = round(float(d1["AMT_INCOME_TOTAL"]) * 1.15, 2)
                    d2["AMT_CREDIT"] = round(float(d1["AMT_CREDIT"]) * 0.95, 2)
                    ts2 = base_ts + timedelta(hours=2)
                    db.execute(
                        text("""
                            INSERT INTO application_data_versions
                              (application_id, version_no, data, feature_schema_version, created_by, reason, created_at)
                            VALUES (:a, 2, CAST(:d AS jsonb), :f, :u, :r, :ts)
                        """),
                        {"a": aid, "d": json.dumps(d2), "f": FEATURE_SCHEMA_VERSION,
                         "u": uid, "r": V2_REASONS[i % len(V2_REASONS)], "ts": ts2},
                    )
                    latest_ver = 2
                    db.execute(
                        text("UPDATE applications SET current_version_no=2, updated_at=:ts WHERE id=:a"),
                        {"a": aid, "ts": ts2},
                    )
                    audit.record(db, actor_id=uid, actor_role="applicant", action="application.version_created",
                                 entity_type="application", entity_id=aid,
                                 payload={"version_no": 2, "reason": V2_REASONS[i % len(V2_REASONS)]})
                    d1 = d2

                if target_ver >= 3:
                    d3 = dict(d1)
                    d3["DAYS_EMPLOYED"] = float(d1.get("DAYS_EMPLOYED") or -1200) - 180.0
                    d3["FLAG_OWN_REALTY"] = "Y"
                    ts3 = base_ts + timedelta(hours=5)
                    db.execute(
                        text("""
                            INSERT INTO application_data_versions
                              (application_id, version_no, data, feature_schema_version, created_by, reason, created_at)
                            VALUES (:a, 3, CAST(:d AS jsonb), :f, :u, :r, :ts)
                        """),
                        {"a": aid, "d": json.dumps(d3), "f": FEATURE_SCHEMA_VERSION,
                         "u": uid, "r": V3_REASONS[i % len(V3_REASONS)], "ts": ts3},
                    )
                    latest_ver = 3
                    db.execute(
                        text("UPDATE applications SET current_version_no=3, updated_at=:ts WHERE id=:a"),
                        {"a": aid, "ts": ts3},
                    )
                    audit.record(db, actor_id=uid, actor_role="applicant", action="application.version_created",
                                 entity_type="application", entity_id=aid,
                                 payload={"version_no": 3, "reason": V3_REASONS[i % len(V3_REASONS)]})

                db.commit()
                created_count += 1

                # Leave 2 per version in DRAFT; submit & score the other 23 per version
                if i <= 23:
                    apply_transition(db, aid, "SUBMITTED", Actor(uid, "applicant"))
                    db.commit()
                    res = run_pipeline_for_application(db, aid)
                    scored_count += 1

                    # Complete 5 per version all the way to OUTCOME_RECORDED
                    if i <= 5 and officer_id and res["final_status"] == "PENDING_HUMAN_REVIEW":
                        apply_transition(db, aid, "HUMAN_REVIEW_IN_PROGRESS", Actor(officer_id, "officer"))
                        asmt_id = db.execute(
                            text("""
                                INSERT INTO officer_assessments (application_id, officer_id, assessment_text)
                                VALUES (:a, :o, :t) RETURNING id
                            """),
                            {
                                "a": aid,
                                "o": officer_id,
                                "t": f"Independent officer review of v{latest_ver} applicant profile prior to model reveal.",
                            },
                        ).scalar()
                        db.execute(
                            text("""
                                INSERT INTO model_output_views (application_id, officer_id)
                                VALUES (:a, :o) ON CONFLICT DO NOTHING
                            """),
                            {"a": aid, "o": officer_id},
                        )
                        decision = ("APPROVED", "APPROVED", "REFERRED", "DECLINED", "APPROVED")[i - 1]
                        db.execute(
                            text("""
                                INSERT INTO outcomes
                                  (application_id, officer_id, officer_assessment_id, decision, rationale, model_shown_at)
                                VALUES (:a, :o, :asmt, :d, :r, now())
                            """),
                            {
                                "a": aid,
                                "o": officer_id,
                                "asmt": asmt_id,
                                "d": decision,
                                "r": f"Decision {decision} recorded after reviewing v{latest_ver} data and SHAP attribution.",
                            },
                        )
                        apply_transition(db, aid, "OUTCOME_RECORDED", Actor(officer_id, "officer"))
                        db.commit()
                        completed_count += 1

        print(f"Seeded: {created_count} new applications, {scored_count} scored, {completed_count} completed.")

        # Print exact version distribution
        dist = db.execute(
            text("""
                SELECT v.version_no, count(DISTINCT a.applicant_id) AS n_applicants
                FROM application_data_versions v
                JOIN applications a ON a.id = v.application_id
                GROUP BY v.version_no
                ORDER BY v.version_no
            """)
        ).all()
        cur_dist = db.execute(
            text("""
                SELECT current_version_no, count(DISTINCT applicant_id) AS n_applicants
                FROM applications
                GROUP BY current_version_no
                ORDER BY current_version_no
            """)
        ).all()
        print("Distinct applicants with version row:", [(r[0], r[1]) for r in dist])
        print("Distinct applicants at current_version_no:", [(r[0], r[1]) for r in cur_dist])


if __name__ == "__main__":
    main()
