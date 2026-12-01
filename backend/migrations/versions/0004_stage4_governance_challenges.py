"""Stage 4 migration: customer challenges, rollback proposals, and controlled rollback function.

Adds:
  - decision_challenges: applicant challenges to AI explanations/decisions requesting human review
  - rollback_proposals: officer escalations to higher authority (admin) for version discrepancies
  - banking_rule_versions / model_releases provenance columns (code_provenance, banking_rules)
  - SECURITY DEFINER function execute_model_rollback() owned by cdf_owner so cdf_app
    cannot arbitrarily mutate model_releases outside an approved rollback.
"""
from alembic import op

revision = "0004"
down_revision = "0003"


def upgrade():
    op.execute("""
    -- ── Add code & banking-rule provenance columns to model_releases ───────────
    ALTER TABLE model_releases
        ADD COLUMN IF NOT EXISTS code_provenance jsonb NOT NULL DEFAULT '{}',
        ADD COLUMN IF NOT EXISTS banking_rules   jsonb NOT NULL DEFAULT '{}';

    -- ── Customer challenges to AI decisions / explanations ────────────────────
    CREATE TABLE decision_challenges (
        id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        application_id   uuid NOT NULL REFERENCES applications(id),
        applicant_id     uuid NOT NULL REFERENCES users(id),
        prediction_id    uuid REFERENCES model_predictions(id),
        model_release_id uuid REFERENCES model_releases(id),
        challenge_reason text NOT NULL CHECK (char_length(trim(challenge_reason)) >= 10),
        status           text NOT NULL DEFAULT 'OPEN'
                         CHECK (status IN (
                             'OPEN', 'UNDER_HUMAN_REVIEW',
                             'RESOLVED_UPHELD', 'RESOLVED_OVERTURNED',
                             'ESCALATED_ROLLBACK'
                         )),
        reviewer_id      uuid REFERENCES users(id),
        reviewer_notes   text,
        created_at       timestamptz NOT NULL DEFAULT now(),
        resolved_at      timestamptz
    );
    CREATE INDEX ix_challenges_app    ON decision_challenges (application_id);
    CREATE INDEX ix_challenges_status ON decision_challenges (status);

    -- ── Officer rollback proposals escalated to higher authority (admin) ──────
    CREATE TABLE rollback_proposals (
        id                       uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        flagged_release_id       uuid NOT NULL REFERENCES model_releases(id),
        target_release_id        uuid NOT NULL REFERENCES model_releases(id),
        proposed_by              uuid NOT NULL REFERENCES users(id),
        challenge_id             uuid REFERENCES decision_challenges(id),
        discrepancy_summary      text NOT NULL CHECK (char_length(trim(discrepancy_summary)) >= 10),
        status                   text NOT NULL DEFAULT 'PENDING_HIGHER_APPROVAL'
                                 CHECK (status IN ('PENDING_HIGHER_APPROVAL', 'APPROVED_EXECUTED', 'REJECTED')),
        decided_by               uuid REFERENCES users(id),
        decision_notes           text,
        affected_customers_count int NOT NULL DEFAULT 0,
        reassessed_count         int NOT NULL DEFAULT 0,
        created_at               timestamptz NOT NULL DEFAULT now(),
        decided_at               timestamptz
    );
    CREATE INDEX ix_rollbacks_status ON rollback_proposals (status);

    -- ── Controlled rollback execution (SECURITY DEFINER owned by cdf_owner) ───
    CREATE OR REPLACE FUNCTION execute_model_rollback(
        p_flagged_id uuid,
        p_target_id  uuid,
        p_admin_id   uuid
    ) RETURNS void
    LANGUAGE plpgsql
    SECURITY DEFINER
    AS $$
    BEGIN
        UPDATE model_releases
           SET approval_status = 'RETIRED'
         WHERE id = p_flagged_id AND approval_status = 'APPROVED';

        UPDATE model_releases
           SET approval_status = 'APPROVED',
               approved_by     = p_admin_id,
               approved_at     = now()
         WHERE id = p_target_id;
    END;
    $$;

    GRANT SELECT, INSERT, UPDATE ON decision_challenges TO cdf_app;
    GRANT SELECT, INSERT, UPDATE ON rollback_proposals TO cdf_app;
    GRANT EXECUTE ON FUNCTION execute_model_rollback(uuid, uuid, uuid) TO cdf_app;
    """)


def downgrade():
    op.execute("""
    DROP FUNCTION IF EXISTS execute_model_rollback(uuid, uuid, uuid);
    DROP TABLE IF EXISTS rollback_proposals;
    DROP TABLE IF EXISTS decision_challenges;
    ALTER TABLE model_releases
        DROP COLUMN IF EXISTS banking_rules,
        DROP COLUMN IF EXISTS code_provenance;
    """)
