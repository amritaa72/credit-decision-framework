"""Stage 1 schema: users, sessions, applications, data versions, audit chain."""
from alembic import op

revision = "0001"
down_revision = None


def upgrade():
    op.execute("""
    CREATE TABLE users(
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      email text NOT NULL,
      password_hash text NOT NULL,
      role text NOT NULL CHECK (role IN ('applicant','officer','admin')),
      is_active boolean NOT NULL DEFAULT true,
      created_at timestamptz NOT NULL DEFAULT now());
    CREATE UNIQUE INDEX users_email_lower ON users(lower(email));

    CREATE TABLE sessions(
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      user_id uuid NOT NULL REFERENCES users(id),
      token_hash char(64) NOT NULL UNIQUE,
      created_at timestamptz NOT NULL DEFAULT now(),
      expires_at timestamptz NOT NULL,
      revoked_at timestamptz);

    CREATE TABLE applications(
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      applicant_id uuid NOT NULL REFERENCES users(id),
      status text NOT NULL CHECK (status IN ('DRAFT','SUBMITTED','VALIDATING','RISK_ASSESSED',
             'PENDING_HUMAN_REVIEW','HUMAN_REVIEW_IN_PROGRESS','OUTCOME_RECORDED')),
      current_version_no int NOT NULL DEFAULT 1,
      row_version int NOT NULL DEFAULT 1,
      idempotency_key text,
      created_at timestamptz NOT NULL DEFAULT now(),
      updated_at timestamptz NOT NULL DEFAULT now(),
      UNIQUE (applicant_id, idempotency_key));
    CREATE INDEX applications_status ON applications(status);

    -- Immutable by privilege: the runtime role gets INSERT/SELECT only. A correction creates version n+1.
    CREATE TABLE application_data_versions(
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      application_id uuid NOT NULL REFERENCES applications(id),
      version_no int NOT NULL,
      data jsonb NOT NULL,
      feature_schema_version text NOT NULL,
      created_by uuid NOT NULL REFERENCES users(id),
      reason text NOT NULL,
      created_at timestamptz NOT NULL DEFAULT now(),
      UNIQUE (application_id, version_no));

    -- No FK to users on purpose: actor ids are pseudonymous references, so a user row can be
    -- erased/anonymised later without invalidating the chain.
    CREATE TABLE audit_events(
      chain_index bigint PRIMARY KEY,
      id uuid NOT NULL UNIQUE,
      ts timestamptz NOT NULL,
      actor_id uuid,
      actor_role text NOT NULL,
      action text NOT NULL,
      entity_type text NOT NULL,
      entity_id uuid,
      payload jsonb NOT NULL,
      prev_hash char(64) NOT NULL,
      hash char(64) NOT NULL);
    CREATE INDEX audit_entity ON audit_events(entity_type, entity_id);

    -- Defence in depth: block UPDATE/DELETE/TRUNCATE even for the owner role (a privileged
    -- operator can still DISABLE TRIGGER -- that is exactly what the HMAC chain detects).
    CREATE FUNCTION audit_events_immutable() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN RAISE EXCEPTION 'audit_events is append-only'; END $$;
    CREATE TRIGGER audit_no_update BEFORE UPDATE OR DELETE ON audit_events
      FOR EACH ROW EXECUTE FUNCTION audit_events_immutable();
    CREATE TRIGGER audit_no_truncate BEFORE TRUNCATE ON audit_events
      FOR EACH STATEMENT EXECUTE FUNCTION audit_events_immutable();

    GRANT SELECT, INSERT, UPDATE ON users, sessions, applications TO cdf_app;
    GRANT SELECT, INSERT ON application_data_versions, audit_events TO cdf_app;
    """)


def downgrade():
    op.execute("DROP TABLE audit_events, application_data_versions, applications, sessions, users CASCADE;"
               "DROP FUNCTION audit_events_immutable();")
