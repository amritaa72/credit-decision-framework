"""Shared borrower loan-history query helper used across applicant, officer, and admin routers."""
from sqlalchemy import text
from sqlalchemy.orm import Session


def get_loan_history(db: Session, applicant_id, exclude_app_id=None) -> dict:
    """Compute prior-application and approved-loan counts for an applicant."""
    params: dict = {"u": applicant_id}
    exclude_clause = ""
    if exclude_app_id is not None:
        params["a"] = exclude_app_id
        exclude_clause = " AND id <> :a"
        exclude_join_clause = " AND a.id <> :a"
    else:
        exclude_join_clause = ""

    total_apps = db.execute(
        text("SELECT count(*) FROM applications WHERE applicant_id = :u"),
        {"u": applicant_id},
    ).scalar() or 0
    prior_apps = (
        db.execute(
            text(f"SELECT count(*) FROM applications WHERE applicant_id = :u{exclude_clause}"),
            params,
        ).scalar()
        or 0
    )
    prior_loans = (
        db.execute(
            text(f"""
                SELECT count(*)
                FROM outcomes o
                JOIN applications a ON a.id = o.application_id
                WHERE a.applicant_id = :u{exclude_join_clause} AND o.decision = 'APPROVED'
            """),
            params,
        ).scalar()
        or 0
    )
    total_loans = (
        db.execute(
            text("""
                SELECT count(*)
                FROM outcomes o
                JOIN applications a ON a.id = o.application_id
                WHERE a.applicant_id = :u AND o.decision = 'APPROVED'
            """),
            {"u": applicant_id},
        ).scalar()
        or 0
    )
    return {
        "has_prior_applications": int(prior_apps) > 0,
        "has_prior_loan": int(prior_loans) > 0,
        "prior_applications_count": int(prior_apps),
        "prior_approved_loans_count": int(prior_loans),
        "total_loans_held": int(total_loans),
        "total_applications": int(total_apps),
    }
