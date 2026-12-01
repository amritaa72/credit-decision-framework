#!/usr/bin/env bash
# Runs once when the Postgres container is first created.
# Creates cdf_owner and cdf_app roles and the two databases (cdf, cdf_test).
# Passwords come from environment variables injected by docker-compose.
set -euo pipefail

psql -v ON_ERROR_STOP=1 --username "$POSTGRES_USER" --dbname "$POSTGRES_DB" <<-EOSQL
  -- Roles
  DO \$\$
  BEGIN
    IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'cdf_owner') THEN
      EXECUTE format('CREATE ROLE cdf_owner LOGIN PASSWORD %L', '${CDF_OWNER_PASSWORD}');
    END IF;
    IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'cdf_app') THEN
      EXECUTE format('CREATE ROLE cdf_app LOGIN PASSWORD %L', '${CDF_APP_PASSWORD}');
    END IF;
  END\$\$;

  -- Production database
  CREATE DATABASE cdf OWNER cdf_owner;
  GRANT CONNECT ON DATABASE cdf TO cdf_app;

  -- Test database (tests refuse to run against a DB not ending in _test)
  CREATE DATABASE cdf_test OWNER cdf_owner;
  GRANT CONNECT ON DATABASE cdf_test TO cdf_app;
EOSQL
