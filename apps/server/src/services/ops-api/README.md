# Ops Owner

`await createOpsOwner(ctx)` returns an `OwnerApplication`. It owns only GET
`/api/ops/overview`, `/api/ops/mqtt/events`, `/api/ops/tv-diagnostics` and
`/api/ops/mqtt/stream`. It has no database pool, DDL, implicit accounts, JSON-core
imports or public diagnostic-write endpoint. The process host owns HTTP and RPC.

## Configuration And Lifecycle

- `INFINI_DATA_ROOT` must be an explicit, normalized absolute directory in the
  process environment BEFORE imports, and equal `ctx.config.env.INFINI_DATA_ROOT`.
  The reused `mqtt-ops-log.readOpsEvents` captures this value on import. Mutating
  the process environment after imports is unsupported and rejected.
- `INFINI_DIAGNOSTIC_ROOT` is the explicit local directory shared with the asset
  diagnostic writer. Existing `TvDiagnosticFiles` is instantiated with this root;
  the legacy default singleton/timer is not started.
- `INFINI_POSTGRES_BACKUP_ROOT` must contain the five owner subdirectories and the
  explicit manifest described below. Nothing creates fictitious backups.
- Explicit `MQTT_URL` or `MQTT_WSS_URL` and `MQTT_USERNAME`/`MQTT_PASSWORD` are
  required. Only the existing loopback-only `MQTT_ALLOW_ANONYMOUS=1` permits no
  credentials in tests. Remote broker connections require TLS. No default public
  broker is contacted, and the old uncloseable subscriber is never started.
- `MQTT_CLIENT_FALLBACK_DIRECT` MUST be `0`. The overview reports false, matching
  the new single-publisher architecture. Ops is subscribe-only, never a publisher.
- `MQTT_LOG_RETENTION_DAYS` defaults to 7, minimum 3, maximum 365. The owner sweeps
  generated MQTT logs and diagnostics on startup/hourly. Diagnostic TTL remains
  the helper's 10 days. Explicit read/write roots must not be symlinks or writable
  by group/others. Directory permissions and shared-volume ownership are deployment
  responsibilities. Do not run this owner against an untrusted writable directory.

Factory initialization awaits the configured broker subscription. `readiness()`
checks local roots, backup evidence, retention status and local subscriber state;
it NEVER calls peer owners. Peer failures surface only on reads, avoiding mutual
readiness deadlocks. Shutdown disposes all SSE clients, cancels timers, ends MQTT,
drains queued writes and waits for an active sweep. It never closes shared PG.

## Explicit RPC Reads

- Device: existing POST `/internal/device/screens` with `{accountNamespace}`;
  returns its real five-screen projection. Empty namespace intentionally requests
  no device data and returns `requiresNamespace:true`, as before.
- Asset: POST `/internal/asset/ops/packages` with `{platform:'tv',limit:8}`;
  `createOpsAssetReadHandler(app, authorizeInternal)` uses the real registry
  application and reports actual local/OSS mode. It is installed on the asset owner.
- Each of platform/course/coach/device/asset installs
  `createOpsDatabaseStatusHandler(ctx)`. POST `/internal/<owner>/ops/database-status`
  with `{}` returns `{owner,backend:'postgresql',databaseSizeBytes}` using its own
  UoW's `pg_database_size(current_database())`. Authentication precedes parsing/SQL.
  Ops validates responses and sums all five. There is no cross-domain SQL or a
  platform database masquerading as the total system. Missing routes fail 503.

The legacy overview envelopes, filters, event/screen summaries and APK DTOs are
retained. Required read failure never yields mock zeros or a partial successful
overview. Aggregate reads are sequential, not a distributed point-in-time snapshot.

## Backup Evidence

The explicit root has `manifest.json` with this schema (the empty list is valid
only when the owner directories contain no archives):

```json
{"version":1,"backups":[{"owner":"course","file":"snapshot.dump","sizeBytes":12345,"sha256":"64-lowercase-hex-characters","createdAt":"2026-12-03T00:00:00.000Z"}]}
```

Files reside at `<root>/<owner>/<file>`, are regular `pg_dump` custom archives
(`.dump` or `.backup`), and must match PGDMP headers, byte sizes and streamed SHA-256.
Missing/duplicate/untracked/changed archives, unsafe files or a missing manifest
fail closed. Old JSON database backups do not count. A publisher should atomically
replace the manifest only after durable archive publication; transient mismatches
correctly make the status unavailable instead of claiming protection.

`dbSafety` retains backupCount/latestBackupAt/dbSizeBytes/usingExternalDataRoot and
adds backend, per-owner sizes/counts, `backupCountUnit:'owner-archive'`,
`backupVerification:'manifest-sha256'`, and
`restoreVerification:'not-verified-by-ops'`. `usingExternalDataRoot` describes whether
the configured backup root is outside the bundled storage directory, not a JSON
database location. Counts are archives, NOT complete backup sets. Integrity checks
are NOT restore drills or point-in-time recovery proof. Hashing all archives is
currently linear IO per readiness/overview; a signed/audited backup catalog and
capacity measurements remain operational work, not an implemented optimization.

## Authentication, SSE And Log Safety

All four routes require super-admin through the injected platform identity port.
Selected browser cookies, same-origin checks and session-change failures reuse
`authenticateOwnerRequest`. Legacy query Bearer is accepted ONLY on SSE and cannot
rescue an expired selected browser cookie or override a valid non-admin header.
Query credentials never enter request logs. Responses expose no filesystem paths.

SSE retains ready and data frames plus case-compatible filters; heartbeat comments
are harmless to EventSource. Every heartbeat rechecks identity and source health;
revocation/dependency failure closes the stream. Disconnect and owner shutdown
unsubscribe once. Stream count, frame size and backpressure are bounded; slow
clients reconnect rather than accumulating unbounded queues.

MQTT reads reuse the existing reader after strict path/date/symlink/permission/IO
checks and a 2048-file/64-MiB scan bound. Corrupt JSONL lines retain the helper's
skip behavior. A managed subscriber validates ingress segments, bounds each payload
and write queue, sanitizes credentials before disk and SSE, and publishes only
after append. Each device/day log is bounded at 16 MiB; persistence failures make
readiness fail until restart. This is diagnostic best-effort logging, not a durable
message-delivery audit or broker replay mechanism. File paths use the legacy local
calendar day; diagnostic paths remain Beijing dates. Deployment timezone must be
consistent across legacy writers and the ops owner.

Tests use only synthetic temporary logs. The joint test starts actual five-domain
owners with separate low-privilege PG databases and real platform identity RPC,
creates an actual pg_dump archive/manifest, compares exact PG sizes and checks
overview, rebooted log readers, corrupt evidence and a stopped asset dependency.
Its MQTT transport is injected; separate broker/network and independent-process
deployment E2E are not claimed by that test. No production logs are read.
