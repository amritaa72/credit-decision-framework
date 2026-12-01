-- Runs once at first container start (docker-entrypoint-initdb.d).
-- Creates two databases (prod and test), two roles, and grants.
-- Passwords are injected via environment variables in docker-compose.yml / .env.

-- ── Roles ──────────────────────────────────────────────────────────────────
DO $$
BEGIN
  IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'cdf_owner') THEN
    EXECUTE format('CREATE ROLE cdf_owner LOGIN PASSWORD %L', current_setting('app.cdf_owner_password'));
  END IF;
  IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'cdf_app') THEN
    EXECUTE format('CREATE ROLE cdf_app LOGIN PASSWORD %L', current_setting('app.cdf_app_password'));
  END IF;
END$$;

-- ── Production database ─────────────────────────────────────────────────────
CREATE DATABASE cdf OWNER cdf_owner;
GRANT CONNECT ON DATABASE cdf TO cdf_app;

-- ── Test database ───────────────────────────────────────────────────────────
CREATE DATABASE cdf_test OWNER cdf_owner;
GRANT CONNECT ON DATABASE cdf_test TO cdf_app;
