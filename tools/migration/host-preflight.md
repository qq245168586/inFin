# Read-Only Target Host Preflight

`host-preflight.mjs` is an independent Node/std-library producer. It does not
deploy, provision roles, import source data, stop/start/reload services, bind a
listener, publish MQTT, inspect process command lines, or read environment/secret
file contents. Existing service ports are observed through Linux `/proc/net/tcp`
and `/proc/net/tcp6`, not probed with application requests.

Only private generated FFmpeg fixtures and caller-selected output reports are
written. FFmpeg fixtures are removed in `finally`. Subprocesses use fixed argv,
no shell, bounded output/time, and an allowlisted environment. `SIGINT`/`SIGTERM`
abort owned probes; they never signal existing services. The CLI has a four-minute
deadline. No production host execution is implied by the local unit tests.

## Run On The Target

Run these commands from the SHA-fixed acceptance source package, on the target
host, under the identity whose access you intend to measure. Use an explicit Node
binary; do not source a production environment file. The first command prints a
non-secret policy template, not a measurement or a server configuration change.

```sh
env -i PATH=/usr/bin:/bin /usr/bin/node tools/migration/host-preflight.mjs \
  --print-alibaba-linux4-profile infini-acceptance-target > /var/tmp/infini-host-policy.json

# Review the policy, including binary paths, peer-authenticated PG role,
# capacity thresholds and required file access. Never put credentials in it.
env -i PATH=/usr/bin:/bin /usr/bin/node tools/migration/host-preflight.mjs \
  --config /var/tmp/infini-host-policy.json > /var/tmp/infini-host-preflight.json
```

Exit 0 means every requested capability check passed. Exit 1 means a failed check
or invalid configuration. A failed observation still produces native JSON when
configuration is valid. Error messages and process stderr are not copied into
reports, so authentication failures cannot leak secrets. Do not turn failed checks
into manually supplied passing booleans.

The Alibaba Linux 4 profile observes legacy API 3100, Nginx 443, MQTT gateway 3205
and EMQX WebSocket 8083. New owner/gateway ports 4410 through 4417 must be free on
IPv4 and IPv6. It expects PG17 binaries under `/opt/infini-postgresql/17.9/bin`,
Unix socket directory `/run/infini-pg-verify`, port 55439 and socket owner
`infini_pg_verify`. The default database role is also `infini_pg_verify`; review
that separately from the OS owner, since they are not inherently the same.
The legacy working directory checked is
`/srv/infini-releases/20261129-97df2ff/apps/server`.

PG uses `psql -X -w`, no passfile/service file, and a fixed `SELECT` under
`default_transaction_read_only=on`, with connection/statement/lock timeouts.
Peer authentication must already permit the invoking identity by default. Failure
does not trigger a password prompt, `sudo`, role creation, `pg_hba.conf` change or
any alternate connection. Set the explicit policy's `postgres.user` to the actual
existing database role if necessary. Runtime role isolation is **not** inferred
from this administrative capability connection.

### Explicit Root Filesystem / Nonroot PG Probe

When `/etc/infini` is correctly root-only but PG peer authentication requires the
verification OS account, the operator may explicitly run preflight as root and add
`"osUser": "infini_pg_verify"` inside the policy's `postgres` object. It is absent
from the default profile. Without this field, even root uses direct psql exactly
as before; failed authentication never triggers a fallback.

Only `infini_pg_verify` is allowed; it must equal the configured socket owner and
resolve to a nonzero UID. Both real and effective invoking UIDs must be zero.
Other usernames, empty/null values, nonroot callers and mixed setuid identities
are rejected. The fixed `/usr/sbin/runuser` and `/usr/bin/env` executables must be
root-owned and not group/world writable. There is no configurable shell, wrapper,
sudo command, login session or arbitrary per-user probe.

Only psql version/query commands are dispatched as that user, with fixed argv:
`/usr/sbin/runuser --user infini_pg_verify -- /usr/bin/env -i ... <configured-psql>`.
The `...` is the tool's fixed clean environment, not user-supplied arguments. It
restores the no-passfile, no-service-file, no-password-prompt and read-only/timeouts
policy **after** runuser/PAM processing. The SQL remains the fixed SELECT; no DDL,
DML, `pg_hba` edits, role provisioning or service operations are introduced.
Timeout/abort kills only the new probe's own process group, including its psql
child. Missing/unsafe runuser or a dispatch failure remains a failed PG check.

Filesystem checks and FFmpeg still run as the invoking user. EACCES is not treated
as absence and permission thresholds are unchanged. The report records invoking
real/effective UIDs plus `postgres.probeIdentity`: direct or explicit-runuser,
allowlisted OS account/resolved UID, and the database `current_user`. The switched
OS identity evidence is the validated runuser target, not a claim that database
authentication alone proves the client OS identity or runtime role isolation.

For the current server the operator should explicitly set
`binaries.ffmpeg` to `/usr/local/bin/ffmpeg`; the default `/usr/bin/ffmpeg` and the
production binary are deliberately not changed by this feature.

The profile minimums are two available CPUs, 1024 MiB total memory, 768 MiB
`MemAvailable`, and 1024 MiB free on each requested filesystem. On a 1.63 GiB
host, low available memory must remain a reported failure; lowering a threshold
without an independently justified workload budget is not capacity acceptance.
These are static measurements, not a reservation or a concurrent nine-process
load test. `/proc/1/comm` and `/run/systemd/system` must identify a running systemd
host, not a container merely containing service files.

## File And Capability Policy

- `requiredPaths`: explicit named file/directory access requirements (`r`, `rx`,
  `rw`, `rwx`). Only stat/access metadata is collected. Add the actual candidate
  entrypoints, resources and environment-file paths needed at the intended stage.
  This does not parse or validate environment contents.
- `newPaths`: paths that must not already exist, including dangling symlinks.
  Defaults reserve `/etc/infini/owners` and `/opt/infini/current`. An existing
  installation must be reviewed separately; the tool never overwrites it.
- `systemdDirectories`: template, instance and drop-in collisions for
  `infini-owner@*`, `infini-gateway` and `infini-publisher` are failures. Existing
  legacy `infini-json-api.service` is not a collision and is untouched.
- Binary paths are absolute. Node must support `node:module.registerHooks`
  (22.15+); actual PG binary and server versions are reported. No library/package
  installation is performed.
- FFmpeg records its binary SHA256, version, libavcodec and other library versions,
  and actual input protocols. It generates a tail-moov MP4 over 256 KiB and a
  faststart MP4, decodes both through inherited regular FD `/dev/fd/3`, and checks
  JPEG output. `file` is the only allowed input protocol, MOV is the only allowed
  format, external MOV references are disabled, and a concat playlist is rejected.
  The newer `fd:` protocol is not required. Probes are single-threaded and local;
  FFmpeg HTTPS/OSS and the eventual asset systemd sandbox are not certified.

## Native Report And Optional Receipt

The native schema has `kind: "host-preflight"`,
`scope: "non-destructive-host-capabilities"`, `readOnly: true`, actual assertions,
policy plus policy SHA256, producer SHA256, observation time, measured details,
and `execution.location: "target-host"`. `ok` is capability-only.
`finalAcceptance` and `hostIdentityAuthenticated` remain false. The actual
hostname is hashed; file content, credential values and process command lines are
never recorded. `remainingGates` explicitly includes runtime/TLS/WSS/role checks,
Broker authority, consistency/write-state, real workload capacity and authenticated
host provenance.

`postgres-deployment/reports.mjs` consumes this native schema. It returns
`capabilityPreflight: true`, `releaseReady: false`. The deployment safety gate
deliberately rejects it as a substitute for missing candidate, TLS/WSS/media,
role, Broker or cutover evidence. A separate, genuinely implemented runtime host
acceptance producer is still needed. Do not rename these capability observations
to manufacture that evidence.

When an approved commit/archive, successful GitHub run JSON and complete source
package already exist, capture can run the probe and write hash-bound receipts:

```sh
env -i PATH=/usr/bin:/bin /usr/bin/node tools/migration/postgres-deployment/capture-report.mjs \
  --kind host-preflight --repo /absolute/sha-fixed-source \
  --manifest /absolute/evidence/manifest.json --out /absolute/new-host-evidence \
  --config /var/tmp/infini-host-policy.json \
  --approved /absolute/evidence/approved.json --ci-run /absolute/evidence/github-run.json
```

`approved.json` uses the existing deployment fields `commit`, `archiveSha256`,
`repository`, `runId`, `runAttempt`. The receipt's `run` references that approved
CI **build**, while `execution` records the **target host**. No `GITHUB_*` or
`CI=true` environment and no host Git checkout are required. Consumer-side
artifact verification still requires the exact producer SHA in the approved
committed source inventory; this does not remove artifact/CI provenance checks.
Source-cut hashes in a receipt are only external manifest bindings, not claims
that the capability probe measured a consistent cut.

Capture accepts observations no older than five minutes, writes new files only,
and refuses failed/mismatched reports. Consumption rejects host observations
older than fifteen minutes, target/policy/source mismatches and changed report
bytes. A receipt is not host authentication and does not make this tool a release
executor. Native reports can be used before final CI artifacts exist; final
receipts cannot.

## Local Verification

```sh
node --test tools/migration/host-preflight.test.mjs \
  tools/migration/postgres-deployment/deployment.test.mjs
```

Host OS/metrics/port/access and receipt cases use explicit unit fixtures; the
FFmpeg case executes the local binary and cleans its own generated files. This
does not assert Alibaba Linux, production credentials, production data or final
service capacity have been tested. No real PostgreSQL role/database is created
or dropped by these tests.
