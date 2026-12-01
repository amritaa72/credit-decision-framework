"""Stage 2 migration: add PENDING_MANUAL_ASSESSMENT to applications.status CHECK,
add model_registry, model_predictions, and explanations tables."""
from alembic import op

revision = "0002"
down_revision = "0001"


def upgrade():
    op.execute("""
    -- ── Extend the status CHECK to include the new L18 manual-assessment state ──
    ALTER TABLE applications
        DROP CONSTRAINT applications_status_check;
    ALTER TABLE applications
        ADD CONSTRAINT applications_status_check CHECK (status IN (
            'DRAFT','SUBMITTED','VALIDATING','RISK_ASSESSED',
            'PENDING_HUMAN_REVIEW','HUMAN_REVIEW_IN_PROGRESS','OUTCOME_RECORDED',
            'PENDING_MANUAL_ASSESSMENT'
        ));

    -- ── Model registry ────────────────────────────────────────────────────────
    -- A model is NEVER active without a recorded approval; training success ≠ deployment.
    CREATE TABLE model_releases (
        id                    uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        version_tag           text NOT NULL UNIQUE,         -- e.g. 'hc-v1.0.0'
        artefact_path         text NOT NULL,                -- relative to HC_MODEL_DIR; never absolute
        artefact_sha256       char(64) NOT NULL,            -- verified BEFORE loading (joblib can exec code)
        dataset_manifest_ref  text NOT NULL,                -- reference to dataset manifest (name + checksum)
        preprocessing_version text NOT NULL,                -- e.g. 'hc-preproc-v1'
        feature_schema_version text NOT NULL,               -- must match FEATURE_SCHEMA_VERSION constant
        model_type            text NOT NULL,                -- e.g. 'LogisticRegression', 'HistGradientBoosting'
        parameters            jsonb NOT NULL DEFAULT '{}',
        metrics               jsonb NOT NULL DEFAULT '{}',  -- PR-AUC, ROC-AUC, threshold, Brier, etc.
        code_commit           char(40),                     -- git SHA at training time
        lockfile_hash         char(64),                     -- SHA-256 of requirements.lock.txt
        shap_background_path  text,                         -- path to SHAP background sample (stored with model)
        ref_prediction_hash   char(64),                     -- SHA-256 of reference prediction on fixed synthetic inputs
        approval_status       text NOT NULL DEFAULT 'NOT_APPROVED'
                              CHECK (approval_status IN ('NOT_APPROVED','APPROVED','RETIRED')),
        approved_by           uuid REFERENCES users(id),    -- NULL until approved
        approved_at           timestamptz,
        created_at            timestamptz NOT NULL DEFAULT now()
    );
    CREATE INDEX model_releases_approval ON model_releases(approval_status);

    -- ── Predictions ───────────────────────────────────────────────────────────
    -- Immutable rows: predictions cannot be changed after creation.
    -- Each prediction references the exact data version and model release.
    CREATE TABLE model_predictions (
        id                    uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        application_id        uuid NOT NULL REFERENCES applications(id),
        data_version_id       uuid NOT NULL REFERENCES application_data_versions(id),
        model_release_id      uuid NOT NULL REFERENCES model_releases(id),
        probability           float NOT NULL CHECK (probability >= 0 AND probability <= 1),
        threshold_used        float NOT NULL,
        predicted_class       int NOT NULL CHECK (predicted_class IN (0, 1)),
        out_of_domain_flag    boolean NOT NULL DEFAULT false,
        feature_schema_version text NOT NULL,
        preprocessing_version text NOT NULL,
        created_at            timestamptz NOT NULL DEFAULT now()
    );
    -- Runtime role gets INSERT/SELECT only (immutable by privilege)
    GRANT SELECT, INSERT ON model_predictions TO cdf_app;

    -- ── Explanations ──────────────────────────────────────────────────────────
    -- Each explanation references the exact prediction it explains.
    -- Stored as SHAP values aggregated to original input fields.
    CREATE TABLE explanations (
        id                    uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        prediction_id         uuid NOT NULL REFERENCES model_predictions(id),
        application_id        uuid NOT NULL REFERENCES applications(id),
        data_version_id       uuid NOT NULL REFERENCES application_data_versions(id),
        model_release_id      uuid NOT NULL REFERENCES model_releases(id),
        shap_values           jsonb,                        -- {field: shap_value} aggregated to input fields
        base_value            float,                        -- E[f(X)], log-odds space
        additivity_error      float,                        -- |sum(shap) + base - prediction| should be < 1e-5
        explanation_ok        boolean NOT NULL,             -- false if SHAP failed; routes to manual
        failure_reason        text,                         -- populated only if explanation_ok=false
        applicant_text        text,                         -- templated text for applicant; null if failed
        template_version      text,                         -- e.g. 'hc-explain-v1'
        created_at            timestamptz NOT NULL DEFAULT now()
    );
    GRANT SELECT, INSERT ON explanations TO cdf_app;

    -- model_releases: only the owner role may insert/update (approval path is privileged)
    GRANT SELECT ON model_releases TO cdf_app;
    """)


def downgrade():
    op.execute("""
    DROP TABLE IF EXISTS explanations CASCADE;
    DROP TABLE IF EXISTS model_predictions CASCADE;
    DROP TABLE IF EXISTS model_releases CASCADE;

    ALTER TABLE applications DROP CONSTRAINT applications_status_check;
    ALTER TABLE applications ADD CONSTRAINT applications_status_check CHECK (status IN (
        'DRAFT','SUBMITTED','VALIDATING','RISK_ASSESSED',
        'PENDING_HUMAN_REVIEW','HUMAN_REVIEW_IN_PROGRESS','OUTCOME_RECORDED'
    ));
    """)
