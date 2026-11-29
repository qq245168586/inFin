#!/usr/bin/env bash
# Executed on the existing systemd host after verification of the uploaded files.
set -euo pipefail
# Draft retained for review only; do not bypass the unaccepted release gates.
echo 'Production release blocked: this apply draft has not passed configuration, MQTT, artifact and recovery acceptance.' >&2
exit 1

[[ $# -eq 2 && "$1" =~ ^[0-9]{8}T[0-9]{6}Z-[a-f0-9-]{36}$ ]] || exit 2
id="$1"; archive="$2"
data=/var/lib/infini
release="/srv/infini-runtime-releases/$id"
backup="$data/deploy-backups/$id"
units=(infini-platform infini-mqtt-client)
dropin_name=90-infini-json-release.conf
exec 9>/run/lock/infini-runtime-release.lock
flock -n 9 || { echo 'A runtime deployment already holds the host lock.' >&2; exit 1; }

for unit in "${units[@]}"; do systemctl is-active --quiet "$unit"; done
test -s "$data/db.json"
# Verify the actual writer and the file checked by the idle gate are the same.
pid="$(systemctl show -p MainPID --value infini-platform)"
test "$pid" -gt 1
node - "$pid" "$data" <<'JS'
const fs = require("node:fs");
const pid = process.argv[2];
const vars = fs.readFileSync("/proc/" + pid + "/environ", "utf8").split("\0");
if (!vars.includes("INFINI_DATA_ROOT=" + process.argv[3])) process.exit(1);
JS
install -d -m 755 /srv/infini-runtime-releases
test ! -e "$release"
install -d -m 755 "$release"
tar --no-same-owner -xzf "$archive" -C "$release"
check_idle() { node "$release/tools/migration/check-idle.mjs" "$data/db.json"; }
check_idle
chmod -R a+rX "$release"
for app in server mqtt-client; do
  dir="$release/apps/$app"
  chown infini:infini "$dir"
  (cd "$dir" && runuser -u infini -- pnpm install --prod --frozen-lockfile)
done
chown -R root:root "$release"
for file in apps/server/dist/main.js apps/mqtt-client/src/server.js; do node --check "$release/$file"; done

install -d -m 700 "$backup"
for unit in "${units[@]}"; do
  file="/etc/systemd/system/$unit.service.d/$dropin_name"
  if [[ -e "$file" ]]; then cp -p "$file" "$backup/$unit.conf"; fi
  systemctl show "$unit" -p WorkingDirectory -p ExecStart > "$backup/$unit.previous"
done
check_idle
changed=0
switched=0
runtime_dir() {
  local pid
  pid="$(systemctl show -p MainPID --value "$1")" && test "$pid" -gt 1 && readlink -f "/proc/$pid/cwd"
}
previous_api="$(runtime_dir infini-platform)"
previous_mqtt="$(runtime_dir infini-mqtt-client)"
health() {
  local api="$1" mqtt="$2"
  curl --fail --silent --max-time 4 "$api" | node -e 'let s="";process.stdin.on("data",x=>s+=x).on("end",()=>{const r=JSON.parse(s);if(!(r.ok&&r.service==="infini-platform-server"&&r.dbSafety?.usingExternalDataRoot&&r.dbSafety?.dbSizeBytes>0))process.exit(1)})' &&
    curl --fail --silent --max-time 4 "$mqtt" | node -e 'let s="";process.stdin.on("data",x=>s+=x).on("end",()=>{const r=JSON.parse(s);if(!(r.ok&&r.service==="infini-mqtt-client"))process.exit(1)})'
}
ready() {
  local expected_api="$1" expected_mqtt="$2" i
  for i in {1..25}; do
    if systemctl is-active --quiet infini-platform && systemctl is-active --quiet infini-mqtt-client &&
      [[ "$(runtime_dir infini-platform)" == "$expected_api" && "$(runtime_dir infini-mqtt-client)" == "$expected_mqtt" ]] &&
      health http://127.0.0.1:3100/api/health http://127.0.0.1:3205/health 2>/dev/null &&
      health https://114.215.185.184/infini/api/health http://127.0.0.1:3205/health 2>/dev/null; then return 0; fi
    sleep 1
  done
  return 1
}
restore() {
  local status=$?
  trap - EXIT
  if (( status != 0 && changed != 0 )); then
    echo 'Restoring the previous service configuration and binaries.' >&2
    set +e
    local unit file
    if (( switched )); then
      for unit in "${units[@]}"; do
        file="/etc/systemd/system/$unit.service.d/$dropin_name"
        if [[ -f "$backup/$unit.conf" ]]; then install -m 644 "$backup/$unit.conf" "$file"; else rm -f "$file"; fi
      done
      systemctl daemon-reload && systemctl restart infini-mqtt-client infini-platform
    else
      systemctl start infini-platform
    fi
    if ! ready "$previous_api" "$previous_mqtt"; then echo "Rollback health check failed. Previous configuration is in $backup" >&2; fi
  fi
  exit "$status"
}
trap restore EXIT
trap 'exit 143' TERM
trap 'exit 130' INT
changed=1
systemctl stop infini-platform
# Re-evaluate the final authoritative state after stopping the writer.
check_idle
install -m 600 "$data/db.json" "$backup/db.json"
cmp --silent "$data/db.json" "$backup/db.json"
(cd "$backup" && sha256sum db.json > db.sha256)
switched=1
for unit in "${units[@]}"; do
  if [[ "$unit" == infini-platform ]]; then cwd="$release/apps/server"; entry=dist/main.js; else cwd="$release/apps/mqtt-client"; entry=src/server.js; fi
  dir="/etc/systemd/system/$unit.service.d"
  install -d -m 755 "$dir"
  printf '[Service]\nWorkingDirectory=%s\nExecStart=\nExecStart=/usr/bin/node %s\n' "$cwd" "$entry" > "$dir/$dropin_name.tmp"
  chmod 644 "$dir/$dropin_name.tmp"
  mv "$dir/$dropin_name.tmp" "$dir/$dropin_name"
done
systemctl daemon-reload
systemctl restart infini-mqtt-client infini-platform
ready "$(readlink -f "$release/apps/server")" "$(readlink -f "$release/apps/mqtt-client")"
changed=0
echo "Published JSON-compatible runtime $id. Previous binaries retained, data snapshot in $backup."
