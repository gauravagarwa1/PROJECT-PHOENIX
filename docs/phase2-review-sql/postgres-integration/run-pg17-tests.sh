#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(cd "${SCRIPT_DIR}/../../.." && pwd)"
SQL_DIR="${REPO_ROOT}/docs/phase2-review-sql/migrations"

USE_DOCKER=0
if [ -n "${PHOENIX_PG_TEST_URL:-}" ]; then
  PG_URL="${PHOENIX_PG_TEST_URL}"
elif command -v docker >/dev/null 2>&1 && docker info >/dev/null 2>&1; then
  USE_DOCKER=1
  PG_URL="postgresql://postgres:phoenix_test_password@127.0.0.1:55432/phoenix_test"
else
  echo "BLOCKED: Neither PHOENIX_PG_TEST_URL nor a running Docker daemon is available for disposable PostgreSQL 17 integration testing."
  exit 2
fi

cleanup() {
  if [ "$USE_DOCKER" -eq 1 ]; then
    docker compose -f "${SCRIPT_DIR}/docker-compose.postgres17.yml" down -v >/dev/null 2>&1 || true
  fi
}
trap cleanup EXIT

if [ "$USE_DOCKER" -eq 1 ]; then
  docker compose -f "${SCRIPT_DIR}/docker-compose.postgres17.yml" up -d --wait
fi

run_psql() {
  if [ "$USE_DOCKER" -eq 1 ]; then
    docker compose -f "${SCRIPT_DIR}/docker-compose.postgres17.yml" exec -T postgres17 psql -U postgres -d phoenix_test "$@"
  else
    psql "$PG_URL" "$@"
  fi
}

echo "[PG17] Applying supabase test shim..."
run_psql -v ON_ERROR_STOP=1 < "${SCRIPT_DIR}/00_supabase_test_shim.sql"

echo "[PG17] Applying M1..M4 review migrations..."
for f in \
  "${SQL_DIR}/20261226000000_m1_archive_and_preflight.sql" \
  "${SQL_DIR}/20261226010000_m2_uuid_schema.sql" \
  "${SQL_DIR}/20261226020000_m3_grants_triggers_indexes_rls.sql" \
  "${SQL_DIR}/20261226030000_m4_atomic_rpcs_and_outbox.sql"; do
  echo "  -> $f"
  run_psql -v ON_ERROR_STOP=1 < "$f"
done

echo "[PG17] Running 14-point relational/RLS/privacy/outbox/audit-context integration suite..."
run_psql -v ON_ERROR_STOP=1 < "${SCRIPT_DIR}/pg17_integration_suite.sql"

echo "[PG17] Running concurrent two-session guardian invite race & rate-limit test..."
RACE_HASH="$(printf 'PG17-RACE-INVITE' | sha256sum | awk '{print $1}')"
run_psql -v ON_ERROR_STOP=1 -c "
  INSERT INTO public.guardian_invites (institution_id, student_id, code_hash, invited_parent_email, expires_at, issued_by_account_id)
  VALUES ('11111111-1111-4111-8111-111111111111', '66666666-6666-4666-8666-666666666601', '${RACE_HASH}', 'race@parent.in', now() + interval '1 day', '44444444-4444-4444-8444-444444444407');
"

run_psql -v ON_ERROR_STOP=1 -c "SET LOCAL ROLE service_role; SELECT public.register_verified_parent_atomic('Parent One', 'race@parent.in', 'hash1', 'adult.a@alpha.edu', '${RACE_HASH}', NULL);" > /tmp/pg17_race_1.out 2>&1 &
PID1=$!
run_psql -v ON_ERROR_STOP=1 -c "SET LOCAL ROLE service_role; SELECT public.register_verified_parent_atomic('Parent Two', 'race@parent.in', 'hash2', 'adult.a@alpha.edu', '${RACE_HASH}', NULL);" > /tmp/pg17_race_2.out 2>&1 &
PID2=$!

PASS_COUNT=0
wait "$PID1" && PASS_COUNT=$((PASS_COUNT + 1)) || true
wait "$PID2" && PASS_COUNT=$((PASS_COUNT + 1)) || true
if [ "$PASS_COUNT" -ne 1 ]; then
  echo "FAIL: Expected exactly 1 concurrent invite winner, got $PASS_COUNT"
  exit 1
fi

echo "[PG17] SUCCESS: All PostgreSQL 17 migration & integration checks passed."
