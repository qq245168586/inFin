# PostgreSQL Deployment Templates And Report Acceptance

## Boundary

This directory contains templates, native-report acceptance checks and an argv
plan generator. **It is not a deployment executor.** No production connection,
installation, cutover, rollback or restore has been performed. Main operator owns
all production actions. Existing production-release files remain unchanged.

There is no external signing system, key management or manual attestation step.
`deployment.mjs` reuses `release-artifact.mjs::verifyArtifact`: approved archive
SHA256, exact Git commit objects, embedded/external provenance, file inventory and
archive safety checks. It also requires the three compiled PostgreSQL CLI files.
The existing archive kind is `infini-json-runtime` because it is the existing
code-only packager; the planner NEVER invokes its legacy JSON apply script and
does not infer PostgreSQL acceptance from that label or its old build gate.
Independent PostgreSQL reports remain mandatory.

The tool's local archive verifier invokes the existing read-only Git/tar inspector.
`render` writes only a NEW local template directory. `capture-report.mjs` can run
the isolated PostgreSQL regressions/E2E producers in an explicit CI environment,
or the read-only target-host capability producer with explicit approved build
provenance. None of these tools has an execute/deploy mode.

## Current Target And Capacity

User-confirmed target: **Alibaba Cloud Linux V4**, 2 CPU, approximately 1.63 GiB
RAM and 22 GB available disk. These facts are not capacity acceptance. Nine Node
processes, PostgreSQL, Broker, Nginx and thumbnail decoding must be measured
together. Record combined peak RSS, PostgreSQL working memory, swap/OOM events,
CPU saturation and disk needs for artifact + source snapshot + five dumps +
isolated restore + media resources. Do not assume 22 GB can hold two media copies.
No arbitrary Node heap limit or successful load-test claim is supplied here.
Thumbnail concurrency defaults to 1 with queue limit 4; verify actual workload.

No distribution name is allowlisted. The capability report records actual
`/etc/os-release` ID, VERSION_ID, PRETTY_NAME, exact binary hashes and successful
probes. Do not use Ubuntu apt instructions on Alibaba Cloud Linux. Validate the
installed systemd/Nginx/PostgreSQL client/Mosquitto/FFmpeg capabilities and versions.

## Topology And Templates

- Seven owner processes: platform, course, coach, device, asset, tv-api, ops.
- One database-free compatibility gateway and ONE separate MQTT publisher.
- Five independent PostgreSQL databases, five isolated domain login roles;
  publisher uses coach's role. tv-api/ops/gateway have no database credentials.
- Owner entry: `apps/server/dist/services/service-runtime/main.js`; gateway:
  `dist/services/compat-gateway/main.js`; publisher:
  `dist/services/coach-control/publisher-main.js` relative to `apps/server`.
- Loopback ports 4410-4416 for owners, 4417 gateway are proposal values, not a
  discovered target configuration. Check conflicts before adoption.
- Immutable code release path: `/opt/infini/releases/<full-commit>/`. Existing
  packager excludes node_modules; the plan lists locked production dependency
  installation separately. It does not package a mutable working tree.

Use `render` to obtain systemd units, empty-secret env examples, Nginx API-only
fragments, one-time DBA SQL and Broker/HBA review fragments. Provision separate
`infini-<owner>`, `infini-gateway`, `infini-publisher` OS accounts; root-owned 0600
actual env files outside releases; readable code and explicit directory ACLs.
Empty secret fields intentionally fail startup. No real key/password is included.
Asset/ops drop-ins grant only needed path writes. Runtime database roles have no
SUPERUSER/CREATEDB/CREATEROLE/REPLICATION/BYPASSRLS/schema CREATE; tables belong to
NOLOGIN DDL owners. Revoke cross-domain connection and schema permissions, enforce
SCRAM (not trust), and test real least-privilege access. Remote PG requires verified
TLS. Migration metadata access should be revoked where not needed by runtime.

`schema-manifest.mjs` lists explicit fresh DDL separately from historical upgrades
already incorporated into base schemas. Never concatenate both lists blindly.
This includes platform lifecycle 003, coach lifecycle 004 and device lifecycle
004 in the upgrade inventory; fresh schemas already contain their tables. The
platform upgrade deliberately refuses unreconciled legacy events. Every listed
file is hash-bound, including upgrade-only files; none is applied by this tool.
No service startup runs DDL. The five-database full-source migration is not a
cross-database atomic transaction: fence all writers and use a common cut/watermark.

## Actual Report Producers

| Gate | Existing producer / status |
| --- | --- |
| Code artifact | `release-artifact.mjs`; reused verifier and explicit approved hash/commit |
| PostgreSQL regressions | `verify-postgres.sh`; native `postgres-service-regressions` summary and real process exit code |
| Independent owners | `postgres-services-e2e.mjs`; native `compiled-independent-services-http-mqtt` report, real roles/DBs/Broker, required passed assertions and cleanup |
| Import/readback | `postgres-acceptance.mjs`; native five-database/full-source/resource/claims report, preserving outstanding production gates |
| Five-database restore/resources | `postgres-acceptance.mjs`; actual dumps, isolated restore, database fingerprints, resource trees and write durability probes |
| Host capabilities | `host-preflight.mjs`; actual OS/ports/capacity/access/Node/PG/FFmpeg checks, capability-only and releaseReady=false; see [host guide](../host-preflight.md) |
| Runtime host acceptance / Broker authority / write-state | Still require real candidate/Nginx/TLS/WSS/role, Broker and write-state producers; capability preflight cannot satisfy these gates |

The original staging importer still reports `single-database-five-schemas` and
cannot satisfy five-independent-database deployment. The separate acceptance
producer now provides five-database restore/resource proof. Its native
`productionEligible:false`, `sourceProvenanceAuthenticated:false` and remaining
production-source-provenance/production-authorization gates are retained, not
promoted. It does not assert compatible release-artifact recovery or frozen JSON
restorability; absent proof remains false. Isolated acceptance is not a deployment
permit or proof that the authorized production source was rehearsed.
An E2E report's `finalAcceptance:false` is retained: it can satisfy the E2E gate
without falsely satisfying source migration, physical TV or deployment acceptance.

## Local Acceptance

```sh
node --test tools/migration/postgres-deployment/deployment.test.mjs tools/migration/release-gate.test.mjs
node tools/migration/postgres-deployment/deployment.mjs schemas --repo "$PWD"
node tools/migration/postgres-deployment/deployment.mjs render --out "$PWD/outputs/pg-review-new"
```

Tests use synthetic reports only to verify refusal/command-generation logic;
they do not constitute a successful final release or real restore.

In the existing GitHub PostgreSQL workflow, after the final clean checkout and
artifact/manifest have been prepared, the following wrapper can replace the
regression command and add the independent E2E command (workflow is NOT modified
by this task). Output must be outside the checkout, for example RUNNER_TEMP:

```sh
node tools/migration/postgres-deployment/capture-report.mjs --kind postgres-regressions --repo "$GITHUB_WORKSPACE" --manifest "$RUNNER_TEMP/manifest.json" --out "$RUNNER_TEMP/pg-evidence"
node tools/migration/postgres-deployment/capture-report.mjs --kind owner-e2e --repo "$GITHUB_WORKSPACE" --manifest "$RUNNER_TEMP/manifest.json" --out "$RUNNER_TEMP/pg-evidence"
```

The wrapper requires CI=true, matching GITHUB_SHA/repository/run ID/attempt, a
clean final checkout and explicit isolated PG opt-in. It calls the existing real
scripts, refuses nonzero exit, validates their native JSON, and writes ordinary
hash-bound receipt/report JSON. It cannot turn mock handlers or a 503-only test
into independent E2E. The acceptance integration can call `saveProducerResult`
twice on the same actual `postgres-acceptance.mjs` result, for `migration-readback`
and `backup-restore`; each receipt records that exact producer and native report.
Keep its referenced dumps/resource trees in the contained private evidence root.
No signing service is needed. No changes to another agent's workflow or producer
were made here, so integrating these capture steps is still outstanding.

Download the completed GitHub run JSON through the existing authenticated CI
artifact/release workflow. `validateCiRun` checks `head_sha`, repository full name,
ID, attempt, completed/success and `.github/workflows/postgres.yml`. Approved commit,
archive digest and run identity are supplied independently at invocation, not
trusted solely because a bundle contains them. This is the same hash/provenance
trust model as existing release tooling, not proof against a malicious CI operator.

```sh
node tools/migration/postgres-deployment/deployment.mjs check --repo "$PWD" --mode prepare --evidence-dir /local/pg-evidence --expected-commit FULL_SHA --expected-sha256 ARCHIVE_SHA256 --repository OWNER/REPO --run-id RUN_ID --run-attempt ATTEMPT
node tools/migration/postgres-deployment/deployment.mjs plan --repo "$PWD" --mode prepare --evidence-dir /local/pg-evidence --expected-commit FULL_SHA --expected-sha256 ARCHIVE_SHA256 --repository OWNER/REPO --run-id RUN_ID --run-attempt ATTEMPT
```

Missing/mismatched reports cause nonzero exit and NO command output. Plans are JSON
argv arrays plus explicit manual prerequisites, not shell scripts. Materializing
templates and installing them is not performed by `plan`. Refresh/revalidate before
each phase. As no complete approved final evidence bundle exists, no passing
end-to-end production plan is claimed.

## Report Files And Bindings

Evidence directory contains `manifest.json`, the verified runtime archive and its
existing `.provenance.json`, GitHub run JSON, preserved old Nginx API fragment,
native reports/receipts and five real custom-format `.dump` archives. All referenced
paths must be relative and contained even after symlink resolution.

Manifest fields: version=1, commit, artifact={path,sha256}, ciRun={path,sha256},
sourceSnapshotSha256, sourceHashEncoding=`JSON.stringify(parsedSnapshot)`,
legacyApiPath, topology={kind:`five-databases`,targetId,assetStorage:`local|oss`,
legacyApiUnit,apiInclude:`/etc/nginx/snippets/infini-api-selected.conf`,
legacyJsonSha256,legacyApiSha256}. `legacyJsonSha256` is the frozen file's raw-byte
digest, separate from the importer's parsed-source digest.

Each `<kind>.json` receipt contains schemaVersion=1, kind, commit, run={repository,
id,attempt}, exitCode, createdAt, producer={path,sha256}, report={path,sha256}, and
artifact/source/schema/template/topology hashes. `capture-report.mjs` derives these
mechanically, not from manual success assertions. Producer hash must match the
approved artifact's committed source manifest. The native report is separately
read and hashed; changed files, wrong runs, skips, failed cleanup or missing
required cases fail closed. Receipts expire after 24 hours; write-state must be
refreshed within 60 seconds. Host capability observation time is additionally
limited to fifteen minutes (capture within five minutes). For host reports,
`run` references the approved CI build and `execution.location=target-host`
records where measurement occurred; no GitHub runner environment is required
on that host. Do not place live credentials in reports.

Host capability integration accepts the explicit native
`non-destructive-host-capabilities` schema from `host-preflight.mjs`, preserves
remaining gates, and refuses to promote it to runtime release readiness. Other
host executor report contracts are versioned native JSON: schemaVersion=1,
kind, ok, actual assertion records {name,status}, details. Their contracts are
NOT claims that those remaining producer implementations exist. Native
acceptance reports separately cover five restored domains, archive hashes,
consistent cut, resource/field readback and key recoverability. Compatible
release-artifact recovery still needs real proof, not an inferred flag. Host
details cover Nginx/static/WSS/media probes; role isolation; FFmpeg capabilities; Broker
exclusive publishing/old-session revocation; and persisted write-state. Keep all
missing producer work visible in release status, never hand-author passing reports.

## Capability And Compatibility Checks

FFmpeg defaults to `dev-fd` with inherited `/dev/fd/3` and the `file` protocol,
preserving seekability on builds lacking `fd:`. Actual report `ffmpeg.os` records
ID, versionId and prettyName. Verify the exact binary as asset's OS user inside its
sandbox: tail-moov and faststart MP4s render valid JPEGs; guarded file reads reject
unsafe references. A version string or executable bit is insufficient. Explicit
fd mode needs actual fd protocol support. OSS also needs allowlisted HTTPS source
rendering and verified TLS (https/tls/tcp), never a TLS bypass.

Broker fragment is review/merge only, not a replacement Mosquitto configuration.
Preserve device read/telemetry/pairing permissions and all listeners. Only the new
publisher may write control/session topics; ops remains read-only. Revoke old
publisher identities AND live sessions; audit wildcard/pattern/plugin grants and
test allow/new versus deny/old. Set the explicit authority env only after proof.
Publisher has Restart=no and no automatic failover: a PG advisory lock is not
Broker fencing, and uncertain publications require reconciliation before restart.

Nginx fragment changes only a reviewed API include. Both existing `/infini/api/`
and direct `/api/` routes reach gateway's `/api/`; preserve deployed exact aliases.
Do not install alongside duplicate existing API locations. Preserve 443 TLS/WSS
and `/mqtt`, all static coach/course/admin/apps/download/simulator roots, existing
`/_infini_media/` internal alias and http-level limit/log/map definitions. Asset
X-Accel prefix/mediaRoot must match the existing bind mount. Never ignore
X-Accel-Redirect. Verify HEAD, Range/206, direct internal denial, WSS Upgrade/101,
static hashes and nginx -t before reload. Do not replace the whole server block.

## Recovery Boundary

`prepare`: only never-opened PG state; candidate owners/gateway, no publisher.
Before `open-writes`, persist irreversible everOpened=true with openingCommit and
initialOpenPending=true, BEFORE starting publisher (it can itself write). Keep
admission fenced until publisher readiness and public probes pass. Any ambiguous
switch counts as opened; marker monotonicity is future executor responsibility.

`rollback-before-writes`: only with fresh never-opened/drained proof, all publishers
stopped/fenced, and restorable frozen legacy JSON/resources. After any PG write
window, old JSON is forbidden. `recover-pg` generates only five isolated restore
argvs using operator-pinned recovery PGSERVICEFILE/PGPASSFILE, matching resources
and keys, and compatible artifact. Restore watermark must include all acknowledged
writes through the drained watermark; no stale-backup data loss is accepted.
No automatic reopen is generated. Main operator decides final PG recovery after
readback, reservations/session/outbox reconciliation. These are validated plan
constraints, not an implemented durable production state machine.
