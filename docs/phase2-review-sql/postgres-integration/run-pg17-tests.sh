#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(cd "${SCRIPT_DIR}/../../.." && pwd)"
PHASE1_SQL_DIR="${REPO_ROOT}/supabase/migrations"
SQL_DIR="${REPO_ROOT}/docs/phase2-review-sql/migrations"
LOG_DIR="${PG17_LOG_DIR:-/tmp/phoenix-pg17-logs}"
mkdir -p "${LOG_DIR}"

USE_DOCKER=0
if [ -n "${PHOENIX_PG_TEST_URL:-}" ]; then
  if printf '%s' "${PHOENIX_PG_TEST_URL}" | grep -qiE 'supabase\.(co|com)|pooler\.|fiqfszrqwyjngkolcdoy'; then
    echo "REFUSED: PHOENIX_PG_TEST_URL must never point to a Supabase/remote host."
    exit 3
  fi
  if ! printf '%s' "${PHOENIX_PG_TEST_URL}" | grep -qiE '^postgres(ql)?://[^/@]+@(127\.0\.0\.1|localhost|postgres|postgres17|host\.docker\.internal)(:[0-9]+)?/'; then
    echo "REFUSED: PHOENIX_PG_TEST_URL must target an isolated local/disposable container host."
    exit 3
  fi
  PG_URL="${PHOENIX_PG_TEST_URL}"
elif command -v docker >/dev/null 2>&1 && docker info >/dev/null 2>&1; then
  USE_DOCKER=1
  PG_URL="postgresql://postgres:phoenix_test_password@127.0.0.1:55432/phoenix_test"
else
  echo "BLOCKED: Neither PHOENIX_PG_TEST_URL nor a running Docker daemon is available for disposable PostgreSQL 17 integration testing."
  exit 2
fi

PG_BASE_URL="${PG_URL%/*}"

cleanup() {
  if [ "$USE_DOCKER" -eq 1 ]; then
    docker compose -f "${SCRIPT_DIR}/docker-compose.postgres17.yml" down -v >/dev/null 2>&1 || true
  fi
}

on_error() {
  local line="$1"
  local last_log
  last_log="$(ls -1t "${LOG_DIR}"/*.log 2>/dev/null | head -n 1 || true)"
  if [ -n "${last_log}" ] && [ -f "${last_log}" ]; then
    local msg
    msg="$(tail -n 25 "${last_log}" | tr '\n' ' ' | cut -c1-900)"
    echo "::error title=PG17 Failure (line ${line} - $(basename "${last_log}"))::${msg}"
  else
    echo "::error title=PG17 Failure (line ${line})::Command exited non-zero"
  fi
}

trap 'on_error $LINENO' ERR
trap cleanup EXIT

if [ "$USE_DOCKER" -eq 1 ]; then
  docker compose -f "${SCRIPT_DIR}/docker-compose.postgres17.yml" up -d --wait
fi

run_psql_db() {
  local db_name="$1"
  shift
  if [ "$USE_DOCKER" -eq 1 ]; then
    docker compose -f "${SCRIPT_DIR}/docker-compose.postgres17.yml" exec -T postgres17 psql -U postgres -d "${db_name}" "$@"
  else
    psql "${PG_BASE_URL}/${db_name}" "$@"
  fi
}

run_psql() {
  run_psql_db "phoenix_test" "$@"
}

echo "[PG17] Server version:" | tee "${LOG_DIR}/00_env.log"
run_psql -v ON_ERROR_STOP=1 -At -c "SELECT version();" | tee -a "${LOG_DIR}/00_env.log"

# ===========================================================================
# PART 1: Focused M1-M4 Suite (with all 11 colliding empty v1 stubs)
# ===========================================================================
echo "[PG17] Applying supabase test shim..."
run_psql -v ON_ERROR_STOP=1 < "${SCRIPT_DIR}/00_supabase_test_shim.sql" 2>&1 | tee "${LOG_DIR}/01_shim.log"

echo "[PG17] Applying M1..M4 review migrations..."
idx=2
for f in \
  "${SQL_DIR}/20261226000000_m1_archive_and_preflight.sql" \
  "${SQL_DIR}/20261226010000_m2_uuid_schema.sql" \
  "${SQL_DIR}/20261226020000_m3_grants_triggers_indexes_rls.sql" \
  "${SQL_DIR}/20261226030000_m4_atomic_rpcs_and_outbox.sql"; do
  echo "  -> $f"
  run_psql -v ON_ERROR_STOP=1 < "$f" 2>&1 | tee "${LOG_DIR}/0${idx}_$(basename "$f").log"
  idx=$((idx + 1))
done

echo "[PG17] Running 15-point relational/RLS/privacy/outbox/audit-context integration suite..."
run_psql -v ON_ERROR_STOP=1 < "${SCRIPT_DIR}/pg17_integration_suite.sql" 2>&1 | tee "${LOG_DIR}/06_integration_suite.log"

# Concurrent Test A: Two-session guardian invite redemption race
echo "[PG17] Running concurrent two-session guardian invite race..."
RACE_HASH="$(printf 'PG17-RACE-INVITE-%s' "$(date +%s)" | sha256sum | awk '{print $1}')"
run_psql -v ON_ERROR_STOP=1 -c "
  INSERT INTO public.guardian_invites (institution_id, student_id, code_hash, invited_parent_email, expires_at, issued_by_account_id)
  VALUES ('11111111-1111-4111-8111-111111111111', '66666666-6666-4666-8666-666666666601', '${RACE_HASH}', '*', now() + interval '1 day', '44444444-4444-4444-8444-444444444407');
" > "${LOG_DIR}/07_invite_seed.log" 2>&1

run_psql -v ON_ERROR_STOP=1 <<SQL > "${LOG_DIR}/07_invite_race_1.log" 2>&1 &
BEGIN;
SET LOCAL ROLE service_role;
SELECT public.register_verified_parent_atomic(
  'parent.race.one@example.in',
  'Priya Sharma',
  'scrypt\$race1\$0123456789abcdef0123456789abcdef',
  'adult.a@alpha.edu',
  '${RACE_HASH}',
  '+91-9811100001'
);
COMMIT;
SQL
PID1=$!

run_psql -v ON_ERROR_STOP=1 <<SQL > "${LOG_DIR}/07_invite_race_2.log" 2>&1 &
BEGIN;
SET LOCAL ROLE service_role;
SELECT public.register_verified_parent_atomic(
  'parent.race.two@example.in',
  'Rohan Verma',
  'scrypt\$race2\$fedcba9876543210fedcba9876543210',
  'adult.a@alpha.edu',
  '${RACE_HASH}',
  '+91-9811100002'
);
COMMIT;
SQL
PID2=$!

PASS_COUNT=0
wait "$PID1" && PASS_COUNT=$((PASS_COUNT + 1)) || true
wait "$PID2" && PASS_COUNT=$((PASS_COUNT + 1)) || true
if [ "$PASS_COUNT" -ne 1 ]; then
  echo "FAIL: Expected exactly 1 concurrent guardian invite winner, got $PASS_COUNT"
  cat "${LOG_DIR}/07_invite_race_1.log" "${LOG_DIR}/07_invite_race_2.log"
  exit 1
fi

INVITE_WINNERS="$(run_psql -v ON_ERROR_STOP=1 -At -c "
  SELECT count(*) FROM public.guardian_invites gi
  JOIN public.parents p ON p.id = gi.used_by_parent_id
  WHERE gi.code_hash = '${RACE_HASH}' AND gi.used_at IS NOT NULL;
")"
if [ "${INVITE_WINNERS}" -ne 1 ]; then
  echo "FAIL: Expected 1 linked parent for race invite, found ${INVITE_WINNERS}"
  exit 1
fi
echo "[PG17] PASS: Concurrent guardian invite race -> 1 winner, 0 double-redemptions." | tee "${LOG_DIR}/07_invite_race_summary.log"

# Concurrent Test B: Two-session PostgreSQL rate-limit concurrency race
echo "[PG17] Running concurrent two-session rate-limit race (limit=5, 8 concurrent attempts)..."
RL_BUCKET="pg17-concurrent-rl-$(date +%s)"

rl_worker() {
  local worker_tag="$1"
  local out_file="${LOG_DIR}/08_rl_${worker_tag}.log"
  : > "${out_file}"
  for i in 1 2 3 4; do
    run_psql -v ON_ERROR_STOP=1 -At -q <<SQL >> "${out_file}" 2>&1
BEGIN;
SET LOCAL ROLE service_role;
SELECT (res->>'allowed') || '|' || (res->>'attempt_count') || '|' || COALESCE(res->>'blocked_until', 'null')
FROM (SELECT public.check_and_record_rate_limit('${RL_BUCKET}', 5, 300, 300) AS res) q;
COMMIT;
SQL
  done
}

rl_worker "session_a" &
RL_PID1=$!
rl_worker "session_b" &
RL_PID2=$!
wait "${RL_PID1}"
wait "${RL_PID2}"

ALLOWED_COUNT="$(cat "${LOG_DIR}/08_rl_session_a.log" "${LOG_DIR}/08_rl_session_b.log" | grep -c '^true|' || true)"
BLOCKED_COUNT="$(cat "${LOG_DIR}/08_rl_session_a.log" "${LOG_DIR}/08_rl_session_b.log" | grep -c '^false|' || true)"
DB_RL_STATE="$(run_psql -v ON_ERROR_STOP=1 -At -c "
  SELECT attempt_count || '|' || CASE WHEN blocked_until IS NOT NULL AND blocked_until > now() THEN 'blocked' ELSE 'open' END
  FROM public.login_rate_limits
  WHERE bucket_key = '${RL_BUCKET}';
")"

echo "[PG17] Rate-limit race results: allowed=${ALLOWED_COUNT}, blocked=${BLOCKED_COUNT}, db_state=${DB_RL_STATE}" | tee "${LOG_DIR}/08_rl_summary.log"

if [ "${ALLOWED_COUNT}" -ne 5 ] || [ "${BLOCKED_COUNT}" -ne 3 ]; then
  echo "FAIL: Expected allowed=5 and blocked=3 across 8 concurrent attempts, got allowed=${ALLOWED_COUNT}, blocked=${BLOCKED_COUNT}"
  cat "${LOG_DIR}/08_rl_session_a.log" "${LOG_DIR}/08_rl_session_b.log"
  exit 1
fi
if [ "${DB_RL_STATE}" != "6|blocked" ]; then
  echo "FAIL: Expected persisted login_rate_limits state '6|blocked' (zero lost increments), got '${DB_RL_STATE}'"
  exit 1
fi

# ===========================================================================
# PART 2: Full-Chain Integration (Phase 1 x5 -> Canonical Seed -> M1..M4 -> Runtime -> Assertions)
#         + Negative Rejection Test for Non-Empty Colliding Legacy Tables
# ===========================================================================
SEED_SQL="${LOG_DIR}/canonical_seed.sql"
echo "[PG17] Generating canonical application seed SQL from src/lib/serverDb.ts..."
(cd "${REPO_ROOT}" && ./node_modules/.bin/sucrase-node "${SCRIPT_DIR}/generate-canonical-seed-sql.ts" "${SEED_SQL}") | tee "${LOG_DIR}/09_seed_gen.log"

echo "[PG17] Verifying non-empty legacy table rejection (M1 & M2 fail closed)..."
run_psql_db "postgres" -v ON_ERROR_STOP=1 -c "DROP DATABASE IF EXISTS phoenix_nonempty_check;" > /dev/null
run_psql_db "postgres" -v ON_ERROR_STOP=1 -c "CREATE DATABASE phoenix_nonempty_check;" > /dev/null
run_psql_db "phoenix_nonempty_check" -v ON_ERROR_STOP=1 < "${SCRIPT_DIR}/00_roles_auth_only_shim.sql" > "${LOG_DIR}/10_nonempty_shim.log" 2>&1
for f in \
  "${PHASE1_SQL_DIR}/20261204000000_phoenix_schema.sql" \
  "${PHASE1_SQL_DIR}/20261204010000_phoenix_relational_schema.sql" \
  "${PHASE1_SQL_DIR}/20261204020000_phoenix_fk_indexes_and_policies.sql" \
  "${PHASE1_SQL_DIR}/20261204030000_phoenix_phase1_hardening_review.sql" \
  "${PHASE1_SQL_DIR}/20261226040000_phoenix_runtime_concurrency_and_rate_limits.sql" \
  "${SEED_SQL}"; do
  run_psql_db "phoenix_nonempty_check" -v ON_ERROR_STOP=1 < "$f" > /dev/null 2>&1
done

run_psql_db "phoenix_nonempty_check" -v ON_ERROR_STOP=1 -c "
  INSERT INTO public.login_rate_limits (bucket_key, scope, attempt_count, expires_at)
  VALUES ('nonempty-legacy-bucket', 'login', 2, now() + interval '1 hour');
" > /dev/null 2>&1

if run_psql_db "phoenix_nonempty_check" -v ON_ERROR_STOP=1 < "${SQL_DIR}/20261226000000_m1_archive_and_preflight.sql" > "${LOG_DIR}/10_nonempty_m1.log" 2>&1; then
  echo "FAIL: M1 unexpectedly succeeded with non-empty public.login_rate_limits!"
  exit 1
fi
if ! grep -q "public.login_rate_limits has 1 unexpected row(s)" "${LOG_DIR}/10_nonempty_m1.log"; then
  echo "FAIL: M1 failed with unexpected error instead of non-empty login_rate_limits rejection:"
  cat "${LOG_DIR}/10_nonempty_m1.log"
  exit 1
fi

# Prove M2 ALSO refuses non-empty relocation if someone seeded snapshot directly & tried bypassing M1
run_psql_db "phoenix_nonempty_check" -v ON_ERROR_STOP=1 -c "
  CREATE TABLE IF NOT EXISTS public.phoenix_state_archive (
    archive_id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    snapshot_tag text NOT NULL UNIQUE,
    source_id text NOT NULL,
    source_revision bigint NOT NULL,
    payload_sha256 text NOT NULL,
    payload_bytes integer NOT NULL,
    payload jsonb NOT NULL,
    source_updated_at timestamptz,
    captured_at timestamptz NOT NULL DEFAULT now()
  );
  INSERT INTO public.phoenix_state_archive (snapshot_tag, source_id, source_revision, payload_sha256, payload_bytes, payload)
  VALUES ('pre_phase2_baseline', 'main', 1, 'dummy', 2, '{}'::jsonb);
" > /dev/null 2>&1
if run_psql_db "phoenix_nonempty_check" -v ON_ERROR_STOP=1 < "${SQL_DIR}/20261226010000_m2_uuid_schema.sql" > "${LOG_DIR}/10_nonempty_m2.log" 2>&1; then
  echo "FAIL: M2 unexpectedly succeeded with non-empty public.login_rate_limits!"
  exit 1
fi
if ! grep -q "refusing non-empty relocation" "${LOG_DIR}/10_nonempty_m2.log"; then
  echo "FAIL: M2 failed with unexpected error instead of refusing non-empty relocation:"
  cat "${LOG_DIR}/10_nonempty_m2.log"
  exit 1
fi
echo "[PG17] PASS: Both M1 & M2 refused non-empty colliding legacy table cleanly without archiving/discarding data."

echo "[PG17] Executing complete Phase 1 -> Canonical Seed -> M1..M4 -> Runtime migration chain..."
run_psql_db "postgres" -v ON_ERROR_STOP=1 -c "DROP DATABASE IF EXISTS phoenix_fullchain;" > /dev/null
run_psql_db "postgres" -v ON_ERROR_STOP=1 -c "CREATE DATABASE phoenix_fullchain;" > /dev/null
run_psql_db "phoenix_fullchain" -v ON_ERROR_STOP=1 < "${SCRIPT_DIR}/00_roles_auth_only_shim.sql" 2>&1 | tee "${LOG_DIR}/11_fullchain_shim.log"

fc_idx=1
for f in \
  "${PHASE1_SQL_DIR}/20261204000000_phoenix_schema.sql" \
  "${PHASE1_SQL_DIR}/20261204010000_phoenix_relational_schema.sql" \
  "${PHASE1_SQL_DIR}/20261204020000_phoenix_fk_indexes_and_policies.sql" \
  "${PHASE1_SQL_DIR}/20261204030000_phoenix_phase1_hardening_review.sql" \
  "${PHASE1_SQL_DIR}/20261226040000_phoenix_runtime_concurrency_and_rate_limits.sql" \
  "${SEED_SQL}" \
  "${SQL_DIR}/20261226000000_m1_archive_and_preflight.sql" \
  "${SQL_DIR}/20261226010000_m2_uuid_schema.sql" \
  "${SQL_DIR}/20261226020000_m3_grants_triggers_indexes_rls.sql" \
  "${SQL_DIR}/20261226030000_m4_atomic_rpcs_and_outbox.sql" \
  "${PHASE1_SQL_DIR}/20261226040000_phoenix_runtime_concurrency_and_rate_limits.sql"; do
  echo "  -> [FullChain ${fc_idx}] $(basename "$f")"
  run_psql_db "phoenix_fullchain" -v ON_ERROR_STOP=1 < "$f" 2>&1 | tee "${LOG_DIR}/12_fc_${fc_idx}_$(basename "$f").log"
  fc_idx=$((fc_idx + 1))
done

echo "[PG17] Running full-chain assertions..."
run_psql_db "phoenix_fullchain" -v ON_ERROR_STOP=1 < "${SCRIPT_DIR}/fullchain_assertions.sql" 2>&1 | tee "${LOG_DIR}/13_fullchain_assertions.log"

if command -v pg_dump >/dev/null 2>&1 && pg_dump --version 2>/dev/null | grep -qE ' 17\.'; then
  echo "[PG17] Running disposable PostgreSQL 17 backup (full + schema-only) and scratch restore verification..."
  BACKUP_SMOKE_DIR="${LOG_DIR}/backup-smoke"
  rm -rf "${BACKUP_SMOKE_DIR}"
  mkdir -p "${BACKUP_SMOKE_DIR}"

  export PHOENIX_PG_DISPOSABLE_SOURCE_URL="${PG_BASE_URL}/phoenix_fullchain"
  export PHOENIX_PG_SCRATCH_URL="${PG_BASE_URL}/phoenix_restore_scratch"
  export PHOENIX_CONFIRM_SCRATCH_RESTORE="I_UNDERSTAND_THIS_WIPES_SCRATCH_DB_ONLY"

  bash "${REPO_ROOT}/docs/phase2-review-sql/scripts/pg17-backup.sh" \
    --disposable-test --allow-disposable \
    --backup-type full \
    --schemas public,phoenix_v1_archive \
    --output-dir "${BACKUP_SMOKE_DIR}" \
    --project-id pg17-ci-fullchain > "${LOG_DIR}/14_backup_full.json"

  FULL_DUMP_FILE="$(node -e 'console.log(JSON.parse(require("node:fs").readFileSync(process.argv[1],"utf8")).backupFilePath)' "${LOG_DIR}/14_backup_full.json")"
  bash "${REPO_ROOT}/docs/phase2-review-sql/scripts/pg17-restore-verify.sh" \
    --backup-file "${FULL_DUMP_FILE}" \
    --confirm-scratch-restore \
    --drop-scratch-after \
    --report-out "${LOG_DIR}/15_restore_full_verify.json" > "${LOG_DIR}/15_restore_full_verify_stdout.json"

  bash "${REPO_ROOT}/docs/phase2-review-sql/scripts/pg17-backup.sh" \
    --disposable-test --allow-disposable \
    --backup-type schema-only \
    --schemas public,phoenix_v1_archive \
    --output-dir "${BACKUP_SMOKE_DIR}" \
    --project-id pg17-ci-schema > "${LOG_DIR}/16_backup_schema_only.json"

  SCHEMA_DUMP_FILE="$(node -e 'console.log(JSON.parse(require("node:fs").readFileSync(process.argv[1],"utf8")).backupFilePath)' "${LOG_DIR}/16_backup_schema_only.json")"
  bash "${REPO_ROOT}/docs/phase2-review-sql/scripts/pg17-restore-verify.sh" \
    --backup-file "${SCHEMA_DUMP_FILE}" \
    --confirm-scratch-restore \
    --drop-scratch-after \
    --report-out "${LOG_DIR}/17_restore_schema_verify.json" > "${LOG_DIR}/17_restore_schema_verify_stdout.json"

  rm -rf "${BACKUP_SMOKE_DIR}"
  echo "[PG17] PASS: Full and schema-only PostgreSQL 17 backup + scratch restore verification succeeded."
else
  echo "[PG17] SKIP backup/restore smoke test: host pg_dump 17.x client binary not installed on runner."
fi

echo "[PG17] SUCCESS: Focused M1-M4 suite AND complete Phase 1 -> Seed -> M1-M4 -> Runtime full-chain suite passed."
