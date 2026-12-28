#!/usr/bin/env bash
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../../.." && pwd)"
SCRIPT_DIR="${ROOT}/docs/phase2-review-sql/full-chain-integration"
MIGRATIONS="${ROOT}/supabase/migrations"
REVIEW_MIGRATIONS="${ROOT}/docs/phase2-review-sql/migrations"
LOG_DIR="${PG17_FULL_CHAIN_LOG_DIR:-/tmp/phoenix-pg17-full-chain}"
mkdir -p "${LOG_DIR}"
SEED_FILE="${LOG_DIR}/canonical-server-seed.json"
trap 'rm -f "${SEED_FILE}"' EXIT
: "${PHOENIX_PG_TEST_URL:?PHOENIX_PG_TEST_URL is required}"
if printf '%s' "${PHOENIX_PG_TEST_URL}" | grep -qiE 'supabase\.(co|com)|pooler\.|fiqfszrqwyjngkolcdoy'; then
  echo "REFUSED: full-chain test URL must never point to Supabase or a remote host."; exit 3
fi
if ! printf '%s' "${PHOENIX_PG_TEST_URL}" | grep -qiE '^postgres(ql)?://[^/@]+@(127\.0\.0\.1|localhost)(:[0-9]+)?/'; then
  echo "REFUSED: full-chain test URL must target localhost."; exit 3
fi
run_psql() { psql "${PHOENIX_PG_TEST_URL}" -X -v ON_ERROR_STOP=1 "$@"; }

echo "[FULL-CHAIN] PostgreSQL version" | tee "${LOG_DIR}/00-version.log"
run_psql -At -c "SELECT version();" | tee -a "${LOG_DIR}/00-version.log"
run_psql < "${SCRIPT_DIR}/00_supabase_compatibility.sql" 2>&1 | tee "${LOG_DIR}/01-compatibility.log"

# Apply the four December 4 Phase 1 migrations first.
for file in \
  20261204000000_phoenix_schema.sql \
  20261204010000_phoenix_relational_schema.sql \
  20261204020000_phoenix_fk_indexes_and_policies.sql \
  20261204030000_phoenix_phase1_hardening_review.sql; do
  echo "[FULL-CHAIN] Applying historical migration: $file"
  run_psql < "${MIGRATIONS}/$file" 2>&1 | tee "${LOG_DIR}/historical-${file}.log"
done

echo "[FULL-CHAIN] Checking pinned Sucrase seed runner (never print payload)"
node --version
node -e "console.log('Sucrase register:', require.resolve('sucrase/register'))"

echo "[FULL-CHAIN] Generating canonical application server seed (never print payload)"
TS_NODE_PROJECT="${SCRIPT_DIR}/tsconfig.seed.json" node -r tsconfig-paths/register -r sucrase/register "${SCRIPT_DIR}/generate-canonical-seed.ts" "${SEED_FILE}" 2>&1 | tee "${LOG_DIR}/seed-generation.log"
node -e "const d=require(process.argv[1]); if(d.revision!==1) process.exit(1)" "${SEED_FILE}"

# Keep the potentially large seed out of argv/environment; pass it through a
# private temporary SQL file so Linux ARG_MAX cannot truncate or reject it.
SEED_SQL="${LOG_DIR}/seed-bootstrap.sql"
node -e '
  const fs = require("node:fs");
  const seed = fs.readFileSync(process.argv[1], "utf8");
  JSON.parse(seed); // Validate before embedding.
  const q = String.fromCharCode(39);
  const escaped = seed.split(q).join(q + q);
  const sql =
    "INSERT INTO public.phoenix_state (id, revision, payload, updated_at)\\n" +
    "VALUES (" + q + "main" + q + ", 1, " + q + escaped + q + "::jsonb, now());\\n";
  fs.writeFileSync(process.argv[2], sql, { encoding: "utf8", mode: 0o600 });
' "${SEED_FILE}" "${SEED_SQL}"
run_psql < "${SEED_SQL}" > "${LOG_DIR}/02-seed-bootstrap.log" 2>&1
rm -f "${SEED_SQL}"

# M1-M4 are timestamped before the December 26 04:00 runtime migration.
for file in \
  20261226000000_m1_archive_and_preflight.sql \
  20261226010000_m2_uuid_schema.sql \
  20261226020000_m3_grants_triggers_indexes_rls.sql \
  20261226030000_m4_atomic_rpcs_and_outbox.sql; do
  echo "[FULL-CHAIN] Applying Phase 2 review migration: $file"
  run_psql < "${REVIEW_MIGRATIONS}/$file" 2>&1 | tee "${LOG_DIR}/phase2-${file}.log"
done

echo "[FULL-CHAIN] Applying final historical migration: 20261226040000_phoenix_runtime_concurrency_and_rate_limits.sql"
run_psql < "${MIGRATIONS}/20261226040000_phoenix_runtime_concurrency_and_rate_limits.sql" 2>&1 | tee "${LOG_DIR}/historical-20261226040000_phoenix_runtime_concurrency_and_rate_limits.sql.log"

echo "[FULL-CHAIN] Running full-chain smoke assertions"
run_psql < "${SCRIPT_DIR}/10_full_chain_assertions.sql" 2>&1 | tee "${LOG_DIR}/10-assertions.log"

echo "[FULL-CHAIN] SUCCESS"
