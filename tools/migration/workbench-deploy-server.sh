#!/usr/bin/env bash
set -euo pipefail
root="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
instance="${INFINI_INSTANCE_ID:-i-bp1gy4to0n4dh5gk7tuw}"
output=''
if [[ $# -eq 0 ]]; then
  echo 'Production release blocked: runtime configuration, authenticated MQTT health, approved artifact binding and recovery gates are not accepted. Use --package-only NEW_ARCHIVE.' >&2
  exit 1
fi
if [[ $# -gt 0 ]]; then
  [[ $# -eq 2 && "$1" == --package-only && -n "$2" ]] || { echo 'Usage: workbench-deploy-server.sh [--package-only NEW_ARCHIVE]' >&2; exit 2; }
  output="$2"
  [[ ! -e "$output" ]] || { echo 'Archive exists' >&2; exit 2; }
fi

tmp="$(mktemp -d)"
trap 'rm -rf -- "$tmp"' EXIT
mkdir "$tmp/work"
# Start from an empty code-only build. No developer database, cached dist or credentials enters the release.
inputs=(apps/server/package.json apps/server/pnpm-lock.yaml apps/server/pnpm-workspace.yaml
  apps/server/tsconfig.json apps/server/vitest.config.mjs apps/server/vitest.asset-rehearsal.config.mjs
  apps/server/scripts apps/server/src apps/server/tests apps/server/openapi.json
  apps/mqtt-client/package.json apps/mqtt-client/pnpm-lock.yaml apps/mqtt-client/src apps/mqtt-client/tests
  apps/websimulator/src packages/shared/package.json packages/shared/src packages/shared/tests tools/migration)
COPYFILE_DISABLE=1 tar -C "$root" -cf - "${inputs[@]}" | tar -C "$tmp/work" -xf -
for app in server mqtt-client; do
  CI=true pnpm --dir "$tmp/work/apps/$app" install --frozen-lockfile
done
bash "$tmp/work/tools/migration/verify-backend.sh"

runtime=(apps/server/package.json apps/server/pnpm-workspace.yaml apps/server/pnpm-lock.yaml apps/server/dist
  apps/mqtt-client/package.json apps/mqtt-client/pnpm-lock.yaml apps/mqtt-client/src
  packages/shared/package.json packages/shared/src tools/migration/check-idle.mjs)
archive="$tmp/runtime.tgz"
COPYFILE_DISABLE=1 tar -C "$tmp/work" -czf "$archive" "${runtime[@]}"
if [[ -n "$output" ]]; then
  (set -C; cat "$archive" > "$output")
  echo "Verified runtime archive: $output"
  exit 0
fi

sha256() { node -e 'const fs=require("node:fs"),h=require("node:crypto").createHash("sha256");fs.createReadStream(process.argv[1]).on("data",x=>h.update(x)).on("end",()=>console.log(h.digest("hex")))' "$1"; }
remote() {
  workbench exec -i "$instance" --timeout 600 --output json -c "$1" | node -e '
    let raw=""; process.stdin.on("data",x=>raw+=x); process.stdin.on("end",()=>{
      const r=JSON.parse(raw);
      if (r.output) process.stdout.write(r.output);
      if (r.stderr) process.stderr.write(r.stderr);
      process.exitCode = Number.isInteger(r.exit_code) ? r.exit_code : 1;
    });'
}
id="$(date -u +%Y%m%dT%H%M%SZ)-$(node -p 'require("node:crypto").randomUUID()')"
incoming="/var/tmp/infini-json-$id"
apply="$tmp/work/tools/migration/apply-json-release.sh"
remote "umask 077 && mkdir '$incoming' && test ! -e '$incoming/runtime.tgz' && test ! -e '$incoming/apply.sh'"
workbench upload "$archive" "$incoming/runtime.tgz" -i "$instance"
workbench upload "$apply" "$incoming/apply.sh" -i "$instance"
remote "cd '$incoming' && echo '$(sha256 "$apply")  apply.sh' | sha256sum -c - && echo '$(sha256 "$archive")  runtime.tgz' | sha256sum -c - && bash apply.sh '$id' '$incoming/runtime.tgz'"
