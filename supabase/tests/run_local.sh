#!/usr/bin/env bash
# Runs the migrations + tests on a throwaway local Postgres database.
# Usage: supabase/tests/run_local.sh   (needs psql and a local superuser)
set -euo pipefail
cd "$(dirname "$0")/../.."
DB=ramlive_test
PSQL="psql -X -v ON_ERROR_STOP=1 -q"
dropdb --if-exists $DB; createdb $DB
$PSQL -d $DB -f supabase/tests/local_stub.sql
for f in supabase/migrations/*.sql; do $PSQL -d $DB -f "$f"; done
$PSQL -d $DB -f supabase/tests/security_tests.sql
bash supabase/tests/concurrency_tests.sh $DB
echo "ALL TESTS PASSED"
