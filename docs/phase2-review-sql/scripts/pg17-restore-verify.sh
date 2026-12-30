#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(cd "${SCRIPT_DIR}/../../.." && pwd)"
SUCRASE_BIN="${REPO_ROOT}/node_modules/.bin/sucrase-node"
RESTORE_TS="${SCRIPT_DIR}/pg17-restore-verify.ts"

cd "${REPO_ROOT}"

if [ -x "${SUCRASE_BIN}" ]; then
  exec "${SUCRASE_BIN}" "${RESTORE_TS}" "$@"
fi

if node -e "require.resolve('sucrase/register')" >/dev/null 2>&1; then
  exec node -r sucrase/register "${RESTORE_TS}" "$@"
fi

echo "MISSING_RUNNER: sucrase-node not found. Run 'npm ci' in '${REPO_ROOT}' first." >&2
exit 2
