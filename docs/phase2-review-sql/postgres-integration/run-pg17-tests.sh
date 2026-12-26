#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(cd "${SCRIPT_DIR}/../../.." && pwd)"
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

run_psql() {
  if [ "$USE_DOCKER" -eq 1 ]; then
    docker compose -f "${SCRIPT_DIR}/docker-compose.postgres17.yml" exec -T postgres17 psql -U postgres -d phoenix_test "$@"
  else
    psql "$PG_URL" "$@"
  fi
}

echo "[PG17] Server version:" | tee "${LOG_DIR}/00_env.log"
run_psql -v ON_ERROR_STOP=1 -At -c "SELECT version();" | tee -a "${LOG_DIR}/00_env.log"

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

echo "[PG17] Running 14-point relational/RLS/privacy/outbox/audit-context integration suite..."
run_psql -v ON_ERROR_STOP=1 < "${SCRIPT_DIR}/pg17_integration_suite.sql" 2>&1 | tee "${LOG_DIR}/06_integration_suite.log"

# ---------------------------------------------------------------------------
# Concurrent Test A: Two-session guardian invite redemption race
# Signature: (p_email, p_full_name, p_password_hash, p_student_email, p_invite_code_hash, p_phone)
# ---------------------------------------------------------------------------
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

# ---------------------------------------------------------------------------
# Concurrent Test B: Two-session PostgreSQL rate-limit concurrency race
# Fires 8 concurrent check_and_record_rate_limit calls across 2 sessions (limit = 5)
# Uses stdin heredoc so psql executes BEGIN/SET/SELECT/COMMIT per command and outputs SELECT rows.
# ---------------------------------------------------------------------------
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

echo "[PG17] SUCCESS: All PostgreSQL 17 migrations, RLS, privacy, invite-race & rate-limit-race checks passed."
