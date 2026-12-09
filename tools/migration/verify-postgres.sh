#!/usr/bin/env bash
set -euo pipefail
root="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
if [[ $# -ne 0 ]]; then echo 'Usage: verify-postgres.sh' >&2; exit 2; fi
if [[ -z "${INFINI_POSTGRES_HOST:-}" || -z "${INFINI_POSTGRES_PORT:-}" || -z "${INFINI_POSTGRES_USER:-}" || "${INFINI_POSTGRES_TEST_ALLOW_CREATE:-}" != 1 || "${INFINI_POSTGRES_PASSWORD+x}" != x ]]; then
  echo 'Explicit isolated PostgreSQL host/port/user/password and TEST_ALLOW_CREATE=1 are required.' >&2
  exit 2
fi
# Never source production environment files. These tests create/drop random databases.
if [[ -n "${INFINI_POSTGRES_REPORT_DIR:-}" ]]; then
  mkdir -p "$INFINI_POSTGRES_REPORT_DIR"
  report="$(mktemp -d "$INFINI_POSTGRES_REPORT_DIR/run.XXXXXX")"
else
  report="$(mktemp -d "${TMPDIR:-/tmp}/infini-postgres-gate.XXXXXX")"
  trap 'rm -rf -- "$report"' EXIT
fi
cd "$root/apps/server"
pnpm run check:refs
pnpm run build
pnpm exec vitest run tests/postgres-transaction.test.ts tests/postgres-driver-concurrency.test.ts tests/course-catalog*.test.ts \
  tests/course-content*.test.ts tests/course-schedules*.test.ts tests/platform-*.test.ts \
  tests/outbox*.test.ts tests/browser-auth-port.test.ts tests/coach-control*.test.ts \
  tests/device-registry*.test.ts tests/service-*.test.ts tests/tv-api*.test.ts \
  tests/compat-gateway*.test.ts tests/asset-registry*.test.ts tests/ops-api*.test.ts \
  --reporter=default --reporter=json --outputFile="$report/results.json"
node --input-type=module - "$report/results.json" <<'JS'
import fs from 'node:fs';
const report = JSON.parse(fs.readFileSync(process.argv[2], 'utf8'));
if (!report.success || report.numFailedTests || report.numPendingTests || !report.numPassedTests) {
  throw new Error('PostgreSQL gate requires actual assertions with no failures or skips');
}
for (const name of ['postgres-transaction', 'postgres-driver-concurrency', 'course-catalog.postgres', 'course-content.postgres',
  'course-schedules.integration.postgres', 'platform-auth.postgres', 'platform-accounts.postgres',
  'outbox.postgres', 'coach-control.postgres', 'device-registry.postgres', 'asset-registry.postgres',
  'compat-gateway-nginx']) {
  const suite = report.testResults.find(result => result.name.includes(name));
  if (!suite || !suite.assertionResults.length || suite.assertionResults.some(result => result.status !== 'passed')) {
    throw new Error(`Required PostgreSQL suite not fully executed: ${name}`);
  }
}
console.log(JSON.stringify({ scope: 'postgres-service-regressions', finalAcceptance: false,
  passed: report.numPassedTests, note: 'Full independent-service E2E and migration acceptance remain separate required gates.' }));
JS
cd "$root"
if [[ -z "${INFINI_POSTGRES_PERSIST_TEST_ARTIFACT_ROOT:-}" ]]; then
  # This test retains its synthetic database, so keep recovery material beyond report cleanup.
  export INFINI_POSTGRES_PERSIST_TEST_ARTIFACT_ROOT
  INFINI_POSTGRES_PERSIST_TEST_ARTIFACT_ROOT="$(mktemp -d "${TMPDIR:-/tmp}/infini-postgres-persist-test.XXXXXX")"
fi
node --test tools/migration/postgres-*.test.mjs tools/migration/postgres-deployment/*.test.mjs tools/migration/host-preflight.test.mjs
