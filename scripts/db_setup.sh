#!/usr/bin/env bash
# Creates the two DB roles and the databases. Run once as a Postgres superuser.
# Passwords come from the environment so that no secret lives in the repository.
#   CDF_OWNER_PASSWORD  -> role cdf_owner (runs migrations, owns tables)
#   CDF_APP_PASSWORD    -> role cdf_app   (runtime role: restricted grants)
set -euo pipefail
: "${CDF_OWNER_PASSWORD:?set CDF_OWNER_PASSWORD}"
: "${CDF_APP_PASSWORD:?set CDF_APP_PASSWORD}"
PSQL="${PSQL:-psql -v ON_ERROR_STOP=1}"
$PSQL <<SQL
DO \$\$ BEGIN
  IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname='cdf_owner') THEN
    CREATE ROLE cdf_owner LOGIN PASSWORD '${CDF_OWNER_PASSWORD}'; END IF;
  IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname='cdf_app') THEN
    CREATE ROLE cdf_app LOGIN PASSWORD '${CDF_APP_PASSWORD}'; END IF;
END \$\$;
SQL
for db in cdf cdf_test; do
  $PSQL -tc "SELECT 1 FROM pg_database WHERE datname='$db'" | grep -q 1 || \
    $PSQL -c "CREATE DATABASE $db OWNER cdf_owner"
  $PSQL -d "$db" -c "REVOKE ALL ON SCHEMA public FROM PUBLIC; GRANT USAGE ON SCHEMA public TO cdf_app; GRANT ALL ON SCHEMA public TO cdf_owner;"
done
