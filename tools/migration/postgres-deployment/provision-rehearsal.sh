#!/usr/bin/env bash
set -euo pipefail

# Explicit, isolated server rehearsal only. Never changes the selected Infini API.
version=17.9
source_sha=3b9a62538a8da151e807a3ddb1198e8605f2032544d78f403ae883d27ecf1ee4
prefix="/opt/infini-postgresql/$version"
data=/var/lib/infini-pg-verify
owner=infini_pg_verify
socket=/run/infini-pg-verify

[[ $(id -u) == 0 ]] || { echo 'Run the reviewed rehearsal provisioner as root.' >&2; exit 2; }
[[ ${1:-} == build || ${1:-} == start ]] || { echo 'Usage: provision-rehearsal.sh build [verified-source-archive]|start' >&2; exit 2; }

if [[ $1 == build ]]; then
  if [[ -x "$prefix/bin/postgres" ]]; then
    [[ $("$prefix/bin/postgres" --version) == "postgres (PostgreSQL) $version" ]]
    echo "Existing isolated PostgreSQL $version binary verified."
    exit
  fi
  [[ ! -e "$prefix" ]] || { echo 'Refusing to overwrite incomplete/existing installation.' >&2; exit 2; }
  work=$(mktemp -d /var/tmp/infini-pg-build.XXXXXX)
  trap 'rm -rf -- "$work"' EXIT
  archive="$work/postgresql-$version.tar.bz2"
  if [[ -n ${2:-} ]]; then
    [[ -f "$2" && ! -L "$2" ]] || { echo 'Source archive must be a regular file.' >&2; exit 2; }
    cp -- "$2" "$archive"
  else
    curl --fail --silent --show-error --retry 2 --max-time 180 --proto '=https' --tlsv1.2 \
      "https://ftp.postgresql.org/pub/source/v$version/postgresql-$version.tar.bz2" -o "$archive"
  fi
  printf '%s  %s\n' "$source_sha" "$archive" | sha256sum --check -
  tar -xjf "$archive" -C "$work" --no-same-owner
  cd "$work/postgresql-$version"
  ./configure --prefix="$prefix" --with-openssl --without-readline --without-icu
  make -j1
  make install
  "$prefix/bin/postgres" --version
  exit
fi

[[ $("$prefix/bin/postgres" --version) == "postgres (PostgreSQL) $version" ]]
if ! id -u "$owner" >/dev/null 2>&1; then
  useradd --system --no-create-home --home-dir "$data" --shell /sbin/nologin "$owner"
fi
if [[ ! -e "$data/PG_VERSION" ]]; then
  [[ ! -e "$data" ]] || { echo 'Refusing to initialize a pre-existing data directory.' >&2; exit 2; }
  install -d -m 0700 -o "$owner" -g "$owner" "$data"
  runuser -u "$owner" -- "$prefix/bin/initdb" -D "$data" -U "$owner" --encoding=UTF8 --locale=C --auth-local=peer --auth-host=scram-sha-256
  cat > "$data/pg_hba.conf" <<'HBA'
local all infini_pg_verify peer
local all all scram-sha-256
HBA
  cat > "$data/postgresql.conf" <<'CONFIG'
listen_addresses = ''
port = 55439
unix_socket_directories = '/run/infini-pg-verify'
unix_socket_permissions = 0700
password_encryption = 'scram-sha-256'
max_connections = 50
shared_buffers = 64MB
work_mem = 2MB
maintenance_work_mem = 32MB
temp_file_limit = 256MB
statement_timeout = '60s'
lock_timeout = '5s'
idle_in_transaction_session_timeout = '60s'
log_statement = 'none'
log_min_error_statement = panic
log_min_messages = warning
CONFIG
  chown "$owner:$owner" "$data/pg_hba.conf" "$data/postgresql.conf"
  chmod 0600 "$data/pg_hba.conf" "$data/postgresql.conf"
fi
[[ $(< "$data/PG_VERSION") == 17 ]]
unit=/etc/systemd/system/infini-pg-verify.service
[[ ! -e "$unit" ]] || { echo 'Rehearsal unit already exists; inspect it rather than overwrite.' >&2; exit 2; }
cat > "$unit" <<'UNIT'
[Unit]
Description=Infini isolated PostgreSQL migration verification
After=local-fs.target

[Service]
Type=simple
User=infini_pg_verify
Group=infini_pg_verify
RuntimeDirectory=infini-pg-verify
RuntimeDirectoryMode=0700
ExecStart=/opt/infini-postgresql/17.9/bin/postgres -D /var/lib/infini-pg-verify
MemoryHigh=256M
MemoryMax=384M
CPUQuota=50%
Nice=10
Restart=no
NoNewPrivileges=true
PrivateTmp=true
ProtectSystem=strict
ProtectHome=true
ReadWritePaths=/var/lib/infini-pg-verify /run/infini-pg-verify
UMask=0077
TimeoutStopSec=60
KillSignal=SIGINT
UNIT
systemctl daemon-reload
systemctl start infini-pg-verify.service
for attempt in {1..20}; do
  if runuser -u "$owner" -- "$prefix/bin/pg_isready" -h "$socket" -p 55439 -d postgres; then exit; fi
  sleep 0.5
done
echo 'Rehearsal PostgreSQL did not become ready.' >&2
exit 1
