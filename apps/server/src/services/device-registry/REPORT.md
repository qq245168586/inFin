# Device Domain Delivery

## Implemented

- Real PostgreSQL-owned relational screen, credential, binding-history, job and
  encrypted maintenance-preservation tables; explicit schema migration only.
- Bind/enroll, exact-token pair-bind, reassign, heartbeat, unbind, screen/device
  lists and diagnostic authentication, preserving the legacy snapshot fields and
  physical 1-5 numbering (2/4 horizontal). No JSON store imports or fallback.
- Mandatory permission/venue/session/package ports. Permission defaults are not
  supplied. Source/target ownership is rechecked after locking; rejected or failed
  dependencies cannot produce empty-success data or implicit authorization.
- Per-device enrollment/mutation serialization and database-enforced unique
  venue/physical-slot occupancy. Slot conflicts return 409 without deleting peers.
- Device-bound HMAC pair digests, authenticated encrypted import preservation,
  unbind credential revocation and cancellation of old-binding pending intents.
- Durable clear-cache/install intent after online/idle, owner, current-session and
  package checks. Legacy command fields and admin assignment source/topic fanout
  are preserved; ordinary device bind does not emit assignment commands.
- Explicit maintenance import preserving numeric IDs, tvScreenID value/type,
  source snapshots and supplied historical binding events. Sequence advancement,
  collision rejection, complete rollback and authorized audit readback included.
- Injectable createDeviceHttpHandler(config), returning async(req,res,url), covering the 12 public device
  routes, with route-specific legacy envelopes, browser/Bearer authentication,
  explicit device policy ports and no constant-allow owner permission adapter.
- createDeviceOwner(ctx) constructs the real SQL registry, verified-user venue
  permissions and authenticated remote venue/session/package read adapters.
  Root key and key ID are explicit; startup performs SQL readiness without DDL.
- Installed-client bind/heartbeat use a separate legacy-presence capability, not
  diagnostic authentication. Android bound empty pairToken and Flutter unbound
  first-heartbeat enrollment work without invented Basic/header requirements.
  Existing binding stays authoritative; revoked diagnostic credentials stay
  rejected. This is NOT strong device authentication: anonymous enrollment and
  telemetry forgery remain protocol risks, explicitly recorded in README.md.
- Four service-token/operation-authorized internal capabilities: scoped screens,
  sanitized binding lookup, diagnostic verification and delivery operation jobs.
- Standard owner RPC now adds POST resolve-namespace, lookup, screens and
  diagnostics/authenticate behind authorizeInternal, using lookup-only principal.
  Diagnostic rejection returns data:null for asset composition; query selectors
  are never authentication. Old operation-jobs GET is not mounted by the factory.
- The factory mounts the shared ops database-status handler at authenticated
  POST /internal/device/ops/database-status {}. It reports only this owner's
  pg_database_size(current_database()), without remote RPC or DDL. Existing
  /internal/device/screens remains the overview screen-read source.
- Per-request operation_id job correlation, explicit existing-schema upgrade,
  durable device_job_dispatch state machine and owner delivery-confirmation waiter.
- Service-token claim/admit/settle RPCs connect to Halley's coach sole publisher,
  using one transport, coach venue/session lock and durable device binding gate.
  Unknown outcomes never auto-unlock/replay. Expired/stale/changed-package tasks
  cannot receive admission; confirmed-not-sent retry is bounded and persisted.
- HTTP task retry coalescing preserves one job/operation for identical commands
  on the same binding during the 120-second lifetime. This is a bounded policy,
  not an indefinite exactly-once guarantee for clients without idempotency IDs.
- Platform lifecycle receiver at /internal/device/platform-lifecycle stores
  stable UUID/hash receipts and continuous per-venue revision strings. Name-only
  changes preserve bindings. Namespace change/delete detach the exact old scope,
  revoke pairing and cancel jobs without moving devices. IDs/tvScreenID/history
  survive; tombstones block resurrection and unknown dispatch gates force 503.

## Verification

- PostgreSQL version observed: 17.9 (Homebrew), existing local rehearsal instance.
- Final device suite: 62/62 passed (9 credential/permission cases and 53 real-PG
  cases), including loopback HTTP contracts for all 12 public device routes and
  ten owner-factory cases, nine dispatch cases and eight lifecycle cases.
  This is device-domain coverage, not a whole-backend
  or production acceptance result.
- True PG tests cover non-admin runtime grants, simultaneous slot acquisition,
  same-device registration, source/target permission revocation, bad credentials,
  heartbeat/session correction, pool restart, heartbeat/unbind races, pending-task
  persistence/cancellation, late SQL failure rollback, encrypted import readback,
  ID/history retention, import collision rollback and command DTO/source fanout.
- Owner tests use real PG and authenticated loopback upstreams: explicit-key/
  identity/schema failure, factory restart, Android empty credentials, Flutter
  enrollment, unchanged bound credential, revocation, read-only namespace lookup,
  bad diagnostic token, venue isolation, missing delivery and unavailable/malformed
  session rollback. Package and venue RPC paths are exercised independently.
- Ops database status was checked both directly through owner handlers and through
  the shared runtime host: missing/wrong/user credentials reject, non-POST is 405,
  selectors are 400, size matches this real isolated PG database, no-store is set,
  and no upstream RPC is issued. Internal tokens still cannot authorize public admin.
- Dispatch tests cover competing claims/admissions, stale tokens, rollback,
  durable unknown gates/restart, live-session/revision/package/expiry, HTTP token
  boundaries, actual receipt waiting, retry coalescing and coach/device lock order.
- Lifecycle tests cover concurrent duplicate ACKs, payload conflicts, revision
  gaps, name-only preservation, exact namespace detach, tombstones/restart,
  stale-credential denial, in-flight/unknown refusal, late receipt rollback and
  deletion versus queued registration under the shared/exclusive lifecycle fence.
- Real platform outbox/dispatcher and device owner HTTP were joined across two
  isolated PG databases. A lost ACK after device commit remained pending, retried
  with the same event identity without duplicate history, then allowed the next
  venue revision. Both receipts and tombstone persisted. Coach was an explicit
  recipient stub in this test, not a full cross-owner process acceptance claim.
- Real Mosquitto test uses separate coach/device PG databases and actual shared
  sole-publisher adapters. Final run uses authenticated publisher/ops ACL roles,
  no anonymous fallback. Subscriber observed original clear/install topic/payload,
  QoS 0 and retain=false. HTTP retry produced no second job/frame; live coach
  session blocked clear after the coach outbox drained; disconnected Broker left
  unknown quarantine and stopped authority. QoS 0 receipt is a successful
  transport callback, NOT Broker PUBACK or TV execution acknowledgement.
- TypeScript check passed with the repository's strict=false setting. The HTTP
  handler imports the existing shared identity and untyped legacy HTTP helpers.
- Final read-only cleanup check: 0 infini_rehearsal_device_* databases and 0 roles.
  All test pools/processes finished; the shared PG instance was not stopped.
- No gateway/service-runtime/outbox edits, root HTTP registration, client build,
  production request, commit or deployment was performed.

## Integration Work Still Required

The factory supplies venue/session/package adapters; coach now provides
POST /internal/coach/current {accountNamespace} -> {data:DeviceSession|null}.
Missing dependencies remain 503, not empty success. Platform venue and asset
package endpoints exist. No full live
snapshot or binary-on-device acceptance has been performed. Wire behavior was
compared against the checked-out Java/Flutter sources; no new client package was
built. Wrong-token pairing fallback, silent slot replacement and stale-credential
resurrection are intentionally rejected; public reports cannot move an existing
binding. Those restrictions need integration acceptance, not a claim of unchanged
legacy behavior. Current/daily GET has no added diagnostic authentication.

The shared CLI must configure context identity/RPC/UoW and the explicit keys;
the sole publisher must enable INFINI_COACH_DEVICE_DISPATCH=1. Existing databases
require explicit migrations/003_dispatch.sql plus new table/sequence grants.
Lifecycle consumers additionally require migrations/004_venue_lifecycle.sql and
runtime DML on device_venue_lifecycle_state/device_venue_lifecycle_receipts.
Fresh schema.sql already contains both upgrades. Platform sender integration is
coordinated with Dewey; the real sender-to-device HTTP path, lost ACK retry and
per-recipient ordering are verified. Full sender process restart and both actual
recipients remain separate acceptance work. Namespace change intentionally detaches instead
of leaving legacy dangling bound rows; this security difference is explicit.
No historical pending jobs are enrolled automatically. Production unknown-job
recovery requires operator reconciliation of Broker rights and outcome; there is
no automated gate-reset endpoint. Full independent-process E2E remains the main
integration task: publisher-main automatic scheduling with all separately hosted
owners is not inferred from the real HTTP/factory/dispatcher transport test.

createDeviceOwner now wires delivery confirmation. Missing publisher or failed/
unknown/timed-out confirmation is 502, not pending-as-success. Admin bind/unbind
retain best-effort notification after persistence. Committed intent is not rolled
back because the caller stopped waiting. Standalone handler construction still
returns 503 if its required delivery port is omitted. OUTBOX-BRIDGE.md records
the exact coordinated admission contract and remaining operational boundaries.
No Halley outbox/coach, gateway, runtime or client implementation was edited here.

No production device role, migrations, key backup/rotation, source-data audit or
cutover has been applied. This report is device-domain implementation evidence,
not proof that the whole backend migration is ready to release.
