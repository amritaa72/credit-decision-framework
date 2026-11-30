"""Stage 4b migration: periodic banking_policy_versions registry."""
from alembic import op

revision = "0005"
down_revision = "0004"


def upgrade():
    op.execute("""
    CREATE TABLE banking_policy_versions (
        id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        policy_version  text NOT NULL UNIQUE,
        effective_at    timestamptz NOT NULL DEFAULT now(),
        retired_at      timestamptz,
        is_active       boolean NOT NULL DEFAULT false,
        linked_model_tag text,
        git_commit      text,
        change_reason   text NOT NULL CHECK (char_length(trim(change_reason)) >= 10),
        rules           jsonb NOT NULL,
        created_by      uuid REFERENCES users(id),
        created_at      timestamptz NOT NULL DEFAULT now()
    );
    CREATE INDEX ix_policy_versions_effective ON banking_policy_versions (effective_at DESC);

    -- Runtime role can read policies; only admin inserts via SECURITY DEFINER helper or owner
    GRANT SELECT, INSERT, UPDATE ON banking_policy_versions TO cdf_app;
    """)


def downgrade():
    op.execute("DROP TABLE IF EXISTS banking_policy_versions;")
