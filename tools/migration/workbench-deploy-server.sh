#!/usr/bin/env bash
set -euo pipefail
root="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
if [[ $# -eq 0 ]]; then
  echo 'Production release blocked: use --package-only NEW_ARCHIVE --expected-commit FULL_SHA; artifact deployment remains disabled.' >&2
  exit 1
fi
exec node "$root/tools/migration/release-artifact.mjs" "$@"
