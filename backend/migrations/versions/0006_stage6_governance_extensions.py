"""Stage 6 migration: structured officer-approved correction requests,
privacy/GDPR requests, persistent monitoring batches/alerts, and
prediction evaluation_type tracking.
"""
from alembic import op

revision = "0006"
down_revision = "0005"


def upgrade():
    op.execute("""
    -- ── Track whether a prediction is initial, historical replay, or correction re-eval ──
    ALTER TABLE model_predictions
        ADD COLUMN IF NOT EXISTS evaluation_type text NOT NULL DEFAULT 'INITIAL';

    -- ── Structured correction requests (applicants request; only officers approve/reject) ──
    CREATE TABLE correction_requests (
        id                  uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        application_id      uuid NOT NULL REFERENCES applications(id),
        original_version_no int NOT NULL,
        challenge_id        uuid REFERENCES decision_challenges(id),
        applicant_id        uuid NOT NULL REFERENCES users(id),
        field_name          text NOT NULL,
        original_value      jsonb NOT NULL,
        proposed_value      jsonb NOT NULL,
        reason              text NOT NULL CHECK (char_length(trim(reason)) >= 10),
        evidence_ref        text,
        status              text NOT NULL DEFAULT 'PENDING_REVIEW'
                            CHECK (status IN (
                                'PENDING_REVIEW',
                                'ADDITIONAL_INFO_REQUESTED',
                                'APPROVED',
                                'REJECTED'
                            )),
        officer_id          uuid REFERENCES users(id),
        officer_notes       text,
        new_version_no      int,
        created_at          timestamptz NOT NULL DEFAULT now(),
        decided_at          timestamptz
    );
    CREATE INDEX ix_corr_req_app    ON correction_requests (application_id);
    CREATE INDEX ix_corr_req_status ON correction_requests (status);

    -- ── GDPR / privacy requests (access, rectification, deletion, retention review) ──
    CREATE TABLE privacy_requests (
        id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        user_id        uuid NOT NULL REFERENCES users(id),
        application_id uuid REFERENCES applications(id),
        request_type   text NOT NULL CHECK (request_type IN (
                           'DATA_ACCESS', 'RECTIFICATION', 'DELETION', 'RETENTION_REVIEW'
                       )),
        reason         text NOT NULL CHECK (char_length(trim(reason)) >= 5),
        status         text NOT NULL DEFAULT 'OPEN'
                       CHECK (status IN (
                           'OPEN', 'IN_REVIEW', 'FULFILLED',
                           'RETAINED_FOR_LEGAL_EVIDENCE', 'REJECTED'
                       )),
        handler_id     uuid REFERENCES users(id),
        handler_notes  text,
        created_at     timestamptz NOT NULL DEFAULT now(),
        resolved_at    timestamptz
    );
    CREATE INDEX ix_priv_req_user   ON privacy_requests (user_id);
    CREATE INDEX ix_priv_req_status ON privacy_requests (status);

    -- ── Persistent monitoring batches & investigation alerts ──
    CREATE TABLE monitoring_batches (
        id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        model_release_id uuid REFERENCES model_releases(id),
        batch_label      text NOT NULL,
        simulated        boolean NOT NULL DEFAULT false,
        overall_status   text NOT NULL CHECK (overall_status IN ('OK', 'WARN', 'ALERT')),
        n_baseline       int NOT NULL DEFAULT 0,
        n_current        int NOT NULL DEFAULT 0,
        results          jsonb NOT NULL,
        created_by       uuid REFERENCES users(id),
        created_at       timestamptz NOT NULL DEFAULT now()
    );
    CREATE INDEX ix_mon_batches_created ON monitoring_batches (created_at DESC);

    CREATE TABLE monitoring_alerts (
        id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        batch_id         uuid NOT NULL REFERENCES monitoring_batches(id),
        model_release_id uuid REFERENCES model_releases(id),
        severity         text NOT NULL CHECK (severity IN ('WARN', 'ALERT')),
        metric_name      text NOT NULL,
        observed_value   float,
        threshold_value  float,
        message          text NOT NULL,
        status           text NOT NULL DEFAULT 'OPEN'
                         CHECK (status IN ('OPEN', 'INVESTIGATING', 'RESOLVED', 'REMEDIATION_REQUIRED')),
        reviewer_id      uuid REFERENCES users(id),
        reviewer_notes   text,
        created_at       timestamptz NOT NULL DEFAULT now(),
        resolved_at      timestamptz
    );
    CREATE INDEX ix_mon_alerts_status ON monitoring_alerts (status);

    GRANT SELECT, INSERT, UPDATE ON correction_requests TO cdf_app;
    GRANT SELECT, INSERT, UPDATE ON privacy_requests TO cdf_app;
    GRANT SELECT, INSERT ON monitoring_batches TO cdf_app;
    GRANT SELECT, INSERT, UPDATE ON monitoring_alerts TO cdf_app;
    """)


def downgrade():
    op.execute("""
    DROP TABLE IF EXISTS monitoring_alerts;
    DROP TABLE IF EXISTS monitoring_batches;
    DROP TABLE IF EXISTS privacy_requests;
    DROP TABLE IF EXISTS correction_requests;
    ALTER TABLE model_predictions DROP COLUMN IF EXISTS evaluation_type;
    """)
