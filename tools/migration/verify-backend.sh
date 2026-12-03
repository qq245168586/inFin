#!/usr/bin/env bash
set -euo pipefail
root="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
if [[ $# -gt 0 ]]; then echo 'Usage: verify-backend.sh' >&2; exit 2; fi
if [[ -z "${INFINI_POSTGRES_HOST:-}" || -z "${INFINI_POSTGRES_PORT:-}" || -z "${INFINI_POSTGRES_USER:-}" || -z "${INFINI_POSTGRES_DATABASE:-}" || "${INFINI_POSTGRES_PASSWORD+x}" != x || "${INFINI_POSTGRES_TEST_ALLOW_CREATE:-}" != 1 ]]; then
  echo 'Explicit isolated PostgreSQL host/port/user/password/database and TEST_ALLOW_CREATE=1 are required.' >&2
  exit 2
fi
node --test "$root/tools/migration/backend-ci.test.mjs"
node --test "$root/tools/migration/check-idle.test.mjs"
node --test "$root/tools/migration/release-gate.test.mjs"
node --test "$root/tools/migration/preserve-runtime-config.test.mjs" "$root/tools/migration/runtime-preflight.test.mjs" "$root/tools/migration/release-artifact.test.mjs" "$root/tools/migration/release-recovery.test.mjs"
node --test "$root/tools/migration/production-host.test.mjs" "$root/tools/migration/production-release.test.mjs"
cd "$root/apps/server"
[[ "$(pnpm --version)" == 10.11.0 ]] || { echo 'Use pnpm 10.11.0 from package.json.' >&2; exit 1; }
trace="$(mktemp -d)"
trap 'rm -rf -- "$trace"' EXIT
INFINI_CONTRACT_TRACE_DIR="$trace" pnpm test
node scripts/contracts/replay-coverage.mjs "$trace"
node --test scripts/migration/test/import-policy.test.mjs
pnpm run build
cd "$root/apps/mqtt-client"
pnpm run check
pnpm test
# MySQL is a manual historical rehearsal, not an active backend prerequisite.
bash "$root/tools/migration/verify-postgres.sh"
