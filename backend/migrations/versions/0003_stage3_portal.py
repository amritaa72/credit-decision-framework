"""Stage 3 migration: notifications, officer_assessments, outcomes tables.

Design rationale:
  - officer_assessments: immutable record of an officer's independent written
    assessment submitted BEFORE the model output is revealed (two-step review).
    No UPDATE is permitted on this table; a row is created once and stays forever.
  - outcomes: final lending decision recorded AFTER model output is shown.
    References officer_assessment_id to enforce sequential integrity at the DB level.
  - notifications: lightweight event-driven notification log for the applicant
    dashboard (application state changes, outcome recorded, etc.).
  - sessions extended with device_info and last_seen_at for better session hygiene.
"""
from alembic import op

revision = "0003"
down_revision = "0002"


def upgrade():
    op.execute("""
    -- ── Extend sessions with device context ───────────────────────────────────
    ALTER TABLE sessions
        ADD COLUMN IF NOT EXISTS device_info  text,
        ADD COLUMN IF NOT EXISTS last_seen_at timestamptz;

    -- ── Officer assessments ────────────────────────────────────────────────────
    -- An officer MUST submit a written independent assessment (from raw applicant
    -- data alone) BEFORE the model output is revealed.  This row is immutable.
    CREATE TABLE officer_assessments (
        id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        application_id  uuid NOT NULL REFERENCES applications(id),
        officer_id      uuid NOT NULL REFERENCES users(id),
        -- Free-text assessment; at least one meaningful character required.
        assessment_text text NOT NULL CHECK (char_length(trim(assessment_text)) >= 10),
        -- Timestamp is set server-side and cannot be supplied by the client.
        submitted_at    timestamptz NOT NULL DEFAULT now(),
        -- Exactly one independent assessment per officer per application.
        UNIQUE (application_id, officer_id)
    );
    CREATE INDEX ix_officer_assessments_app ON officer_assessments (application_id);

    -- ── Outcomes ───────────────────────────────────────────────────────────────
    -- Final lending decision recorded by an officer AFTER the model output has
    -- been viewed (enforced by application-layer check on model_shown_at).
    CREATE TABLE outcomes (
        id                      uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        application_id          uuid NOT NULL REFERENCES applications(id) UNIQUE,
        officer_id              uuid NOT NULL REFERENCES users(id),
        -- References the immutable pre-reveal assessment row.
        officer_assessment_id   uuid NOT NULL REFERENCES officer_assessments(id),
        decision                text NOT NULL
                                CHECK (decision IN ('APPROVED','DECLINED','REFERRED')),
        -- Free-text rationale; mandatory for declined / referred decisions.
        rationale               text NOT NULL CHECK (char_length(trim(rationale)) >= 10),
        -- The backend records this timestamp when model output is first fetched;
        -- the outcome endpoint refuses to proceed if this is NULL (T-S3-03).
        model_shown_at          timestamptz,
        recorded_at             timestamptz NOT NULL DEFAULT now()
    );
    CREATE INDEX ix_outcomes_app    ON outcomes (application_id);
    CREATE INDEX ix_outcomes_officer ON outcomes (officer_id);

    -- ── Notifications ─────────────────────────────────────────────────────────
    -- Event-driven log consumed by the applicant dashboard; never updated, only
    -- inserted (by the system) and soft-read-marked by the user.
    CREATE TABLE notifications (
        id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        user_id         uuid NOT NULL REFERENCES users(id),
        application_id  uuid REFERENCES applications(id),
        -- e.g. 'status.changed', 'outcome.recorded', 'explanation.ready'
        event_type      text NOT NULL,
        payload         jsonb NOT NULL DEFAULT '{}',
        read_at         timestamptz,           -- NULL = unread
        created_at      timestamptz NOT NULL DEFAULT now()
    );
    CREATE INDEX ix_notifications_user    ON notifications (user_id, created_at DESC);
    CREATE INDEX ix_notifications_app     ON notifications (application_id);
    CREATE INDEX ix_notifications_unread  ON notifications (user_id) WHERE read_at IS NULL;

    -- ── model_output_views ────────────────────────────────────────────────────
    -- Immutable audit log: when did officer X first view model output for app Y.
    -- The outcome endpoint checks this table to enforce T-S3-03.
    CREATE TABLE model_output_views (
        id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        application_id  uuid NOT NULL REFERENCES applications(id),
        officer_id      uuid NOT NULL REFERENCES users(id),
        viewed_at       timestamptz NOT NULL DEFAULT now(),
        UNIQUE (application_id, officer_id)
    );
    CREATE INDEX ix_model_output_views_app ON model_output_views (application_id);

    -- ── Grant runtime role access to new Stage 3 tables ─────────────────────
    GRANT SELECT, INSERT ON officer_assessments TO cdf_app;
    GRANT SELECT, INSERT ON outcomes TO cdf_app;
    GRANT SELECT, INSERT ON model_output_views TO cdf_app;
    GRANT SELECT, INSERT ON notifications TO cdf_app;
    """)


def downgrade():
    op.execute("""
    DROP TABLE IF EXISTS model_output_views;
    DROP TABLE IF EXISTS notifications;
    DROP TABLE IF EXISTS outcomes;
    DROP TABLE IF EXISTS officer_assessments;
    ALTER TABLE sessions
        DROP COLUMN IF EXISTS device_info,
        DROP COLUMN IF EXISTS last_seen_at;
    """)
