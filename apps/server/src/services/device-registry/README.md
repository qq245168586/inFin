# PostgreSQL Device Registry

Device-owned application/repository and injectable HTTP handler. No root-main or
listener wiring, JSON-store import/fallback, automatic migration, production
connection or client package change. The compatibility gateway is untouched.

## Owner HTTP Handler

createDeviceHttpHandler(config) returns
`async (req, res, url): Promise<boolean>`. Recognized device routes return true;
unknown routes return false without consuming the request or writing a response.
DEVICE_HTTP_ROUTES covers the 12 public device routes in the gateway manifest.
This module does not register routes in service-runtime or create a listener.

Required configuration: registry, identity (shared IdentityPort), deviceIdentity
and serviceAuthorization. No permission-allow implementation is synthesized.
Control-console requests reuse authenticateOwnerRequest, preserving legacy
Bearer 403 envelopes, asynchronous browser auth, same-origin CSRF checks,
client-cookie isolation, session-change 409 and session-expiry 401. Identity
dependency failures/timeouts return 503, not a fabricated auth rejection.

Device bind/heartbeat require the explicit deviceIdentity policy port. Its name
does not make a legacy presence grant an authenticated identity. The owner
factory issues an opaque per-request grant limited to legacy-presence and one
deviceId; it cannot authorize console control, pairing, diagnostics or imports.
The shared helper retains its tv-android exemption; no new client header/package
is required. See Installed-Client Compatibility below for the weaker legacy trust
boundary and the distinct credential-protected registry API.

Envelopes remain route-specific: TV mutations `{ok:true,data}`, raw TV screen
lists, admin `{data}`, and task publisher receipts (plus package for install).
Superadmins may select venueId or accountNamespace query aliases. Ordinary users
remain in their identity namespace. Unbind/tasks accept deviceId or screenNumber.
Invalid bodies, missing devices and offline/non-idle conflicts retain error
statuses instead of fabricating successful empty data.

Coach control/task routes requiring publication need DeviceDeliveryPort.confirm.
An absent port returns 503 before mutation. Failed, pending or timed-out
confirmation returns 502, never queue-as-success. Admin bind/unbind retain legacy
persisted-state/best-effort notification behavior. This delivery port is an
explicit dependency for the standalone handler; createDeviceOwner now supplies
the durable DeviceJobDispatch waiter. Missing/offline publisher is 502 after the
bounded wait, not false success or an unimplemented 503 placeholder.

All internal endpoints require serviceAuthorization.authorize(req, operation)
to validate a service token AND operation grant. Public users/cookies/Bearer
tokens cannot substitute for a service principal. Registry permissions still
apply to that principal; no internal query bypasses them.

| Internal method/path | Operation grant | Response |
| --- | --- | --- |
| GET /internal/device/screens?accountNamespace=... | screens | Scoped TV/coach list |
| GET /internal/device/lookup?deviceId=... | lookup | Sanitized binding or null |
| GET /internal/device/lookup?accountNamespace=...&screenNumber=... | lookup | Physical-slot lookup |
| POST /internal/device/diagnostics/authenticate | diagnostic-auth | Verified asset diagnostic identity from body `{headers}` |
| GET /internal/device/operations/:operationId/jobs | operation-jobs | Private job correlation; registry delivery-read permission also required |

This legacy injectable handler provides no internal write endpoint or service
secret. The factory additionally mounts the token-protected dispatch endpoints
described below. JSON bodies default to a 1 MiB cap; identity/service/delivery
dependencies default to a five-second deadline. No failed write is retried.

## Runtime Factory and RPC

`createDeviceOwner(ctx): Promise<OwnerApplication>` consumes the shared runtime's
OwnerContext and borrowed PgUnitOfWork. It returns handlers and SQL readiness,
does not listen or create/migrate tables, and does not close the borrowed pool.
Startup fails without identity ports, device UoW, valid internal token or either
explicit secret: INFINI_DEVICE_CREDENTIAL_KEY_HEX (64 hex characters) and
INFINI_DEVICE_CREDENTIAL_KEY_ID (non-placeholder identifier, 1-128 characters).
The persistent root key and key ID must match the explicit importer. Encrypted
preservation authenticates key ID as well as device ID; no silent key fallback.

ctx.rpc must supply configured platform, coach and asset clients. Shared CLI
configuration uses INFINI_OWNER_PLATFORM_ORIGIN, INFINI_OWNER_COACH_ORIGIN and
INFINI_OWNER_ASSET_ORIGIN. `createDeviceRemotePorts(ctx)` exposes the same typed,
validated read adapters for contract checks. DEVICE_DEPENDENCY_RPC names:

- venue: POST /internal/platform/venues/read, `{venueId}` or `{namespace}`.
- currentSession: POST /internal/coach/current, `{accountNamespace}`; expects
  a DeviceSession or null. Coach now supplies this endpoint. Calls occur before
  device write locks to avoid a publisher/coach lock inversion. Failures remain
  503 without persisted heartbeat writes or a fabricated empty session.
- package: POST /internal/asset/package, `{id}`; expects a validated package or null.

The standard factory mounts `createDeviceInternalHandler(registry,
authorizeInternal, trustedServicePrincipal)` first. DEVICE_RPC exports four
canonical POST paths, each returning `{data}` and requiring a verified service
token before parsing input or querying SQL:

- resolveNamespace: /internal/device/resolve-namespace, selector
  `{accountNamespace,deviceId,screenNumber}` -> matched bound namespace, otherwise
  explicit requested namespace (or empty string), never a global default.
- lookup: /internal/device/lookup, same selector -> sanitized screen or null.
- screens: /internal/device/screens, `{accountNamespace}` -> scoped list.
- diagnosticAuth: /internal/device/diagnostics/authenticate, `{headers}` ->
  verified diagnostic identity or null for rejected device credentials.

lookup and screens also accept GET query aliases. Namespace/device lookup mirrors
legacy behavior: an explicitly supplied namespace constrains device-ID matching;
the query itself is never authentication. The service principal has only lookup
permission; it cannot perform public mutations. Diagnostic checks still verify
stored device credentials. The older operation-jobs GET in the injectable HTTP
handler is NOT mounted by the factory; a separately authorized delivery adapter
uses the dedicated dispatch endpoints instead. No public token or browser session
substitutes for service auth.

The factory also mounts the shared ops database-status handler:
POST /internal/device/ops/database-status {} returns
`{data:{owner:'device',backend:'postgresql',databaseSizeBytes}}`. It requires the
internal token, accepts no database/owner selectors and reads only this UoW's
`pg_database_size(current_database())`. No cross-owner RPC, DDL or readiness
recursion is involved. Ops overview reuses /internal/device/screens; there is no
separate ops/screens endpoint.

## Platform Lifecycle

The owner mounts POST /internal/device/platform-lifecycle behind explicit internal
token authorization. DEVICE_PLATFORM_LIFECYCLE_PATH exports the path. Exact body:
`{eventId,revision,kind,venueId,name,accountNamespace,previousAccountNamespace}`.
eventId is a stable UUID; revision is a positive lossless decimal string, continuous
PER VENUE (not the global outbox ID). First revision 1 may be created, updated or
deleted for imported venues. Later events must be exactly previous revision + 1.
The response is `{data:{eventId,revision,status:'applied'}}` only after SQL commit.
Same UUID and payload hash retries return the stored ACK; changed payload, gaps,
stale unseen events or resurrection after deletion return 409. Service auth is
checked before parsing; bad body is 400, wrong method 405, SQL/gate failure 503.

Name-only changes preserve devices. Namespace changes deliberately detach screens
matching previousAccountNamespace, revoke pair credentials and cancel old pending
jobs; they do NOT auto-migrate screens to the new namespace. Delete does the same
and persists a venue tombstone. Screen ID, legacy tvScreenID and binding history
remain; operational previous namespace is cleared to prevent old-scope control.
Historical from-namespace/screen remain in device_binding_history. This is an
explicit security difference from legacy rename leaving dangling bound screens.

Lifecycle state/receipt, detach, revocation, history and cancellation are one SQL
transaction. A shared registry/dispatch versus exclusive lifecycle advisory fence
prevents concurrent registration bypassing the namespace scan. Local tombstones
also reject stale remote venue snapshots during later registration. No platform
RPC is called by the consumer. in_flight/unknown publishing gates yield 503 and
roll back the whole event; they are never cleared to fake delivery completion.

Platform owns per-recipient ordered retries and permanent namespace ownership;
it must not reuse a retired namespace for another venue ID. Existing device DBs
require explicit migrations/004_venue_lifecycle.sql. Fresh schema already includes
device_venue_lifecycle_state and device_venue_lifecycle_receipts; grant runtime
SELECT/INSERT/UPDATE on both, not DDL. Readiness fails if these tables are absent.

## Installed-Client Compatibility

Source comparison (no client files changed): Android ApiClient sends
X-Infini-Client: tv-android and app version, with no Basic auth. Android
MainActivitySessionInfrastructureController sends empty body pairToken when
bound. Flutter runtime_ports sends the token in the body; ApiIdentity.toHeaders
adds device/pair headers but deliberately omits X-Infini-Client. Neither transport
is required to invent diagnostic headers for current/daily or bind/heartbeat.
Android's client label on non-whitelisted reassign remains INVALID_CLIENT 400;
an unlabeled unauthenticated console mutation remains legacy 403. Scoped
clear-cache misses remain 404, without disclosing another venue's device.

The owner maps only public bind/heartbeat to reportLegacyTvPresence. Unknown
heartbeat can enroll a device, as installed Flutter presence requires. Existing
bindings stay authoritative even when the report is stale; unbound devices return
empty namespace/screen 0, and cannot reclaim a revoked assignment. Pair codes in
bound reports cannot overwrite stored credentials. After unbind, a fresh unbound
pair code can replace the revoked verifier; the old code cannot reactivate it.
Explicit pair-bind and diagnostics remain credential protected. The separate
bindTvScreen/heartbeatTvScreen registry methods still require exact credentials.

Legacy presence is intentionally NOT authenticated: deviceId/query/header labels
are not proof of identity. Anonymous callers can claim an unused device ID/slot
or forge telemetry for a known ID, matching the installed protocol's weak trust
boundary. It grants no admin/control/read permissions. Strong device authenticity
requires a separately agreed protocol/security migration; it is not claimed here.
Occupied slots still conflict; existing bindings are not silently moved by a
public report. These deliberate restrictions require integration acceptance.

## Integration Surface

Construct PostgresDeviceRegistry with the shared PgUnitOfWork, DevicePorts,
DeviceCredentialProtection and an optional clock/dependency timeout. The
protection constructor requires an explicit persistent 32-byte root key. Do not
generate a replacement key at every service start: existing pair digests depend
on it. Key backup, access control and rotation are deployment responsibilities.

All methods take an actor supplied to the mandatory permissions.authorize port:

| Method | Additional inputs | Result |
| --- | --- | --- |
| bindTvScreen | payload, target namespace | Legacy screen snapshot |
| bindTvScreenByPairing | payload, target namespace | Legacy screen snapshot |
| reassignTvScreen | payload, target namespace | Legacy screen snapshot |
| heartbeatTvScreen | payload | Legacy snapshot + serverNowMs/sessionOutdated/session |
| unbindTvScreen | payload, current namespace | Legacy snapshot or null |
| listTvScreens | namespace | generatedAt, five screens, unboundDevices |
| listTvDevices | venueId/onlineOnly filters | generatedAt, decorated devices |
| authenticateTvDiagnosticUpload | normalized HTTP headers | Device diagnostic identity |
| requestDeviceTask | clear-cache/install-package, payload, namespace | Internal pending job receipt and original command payload |

The HTTP integrator must retain existing route envelopes/status handling. Snapshot
and list data retain legacy field names and omit private credentials/internal IDs.
Physical screen numbers remain 1-5: 2 and 4 are HORIZONTAL, 1/3/5 VERTICAL. There
is no logical/physical remapping. Online age remains 35 seconds. Heartbeats cannot
change bindings or overwrite server session authority; current session is read
through the session port, with the original preview/version correction behavior.

## Permission and Dependency Rules

- Missing ports fail construction. Only literal true from authorize grants access;
  null, undefined, truthy values or absent actors are not implicit authorization.
  The port itself must validate the actor; passing a deviceId is not authentication.
- Mutations authorize before SQL and again after locking the actual source row.
  Bind/reassign include both source and target namespaces and physical slots.
  The owner adapter must enforce source AND destination permissions.
- List-devices is a privileged administrative operation; its global scope must
  not be granted to an ordinary venue account. List-screens is venue scoped.
- Credential-protected heartbeat/diagnostic policy must explicitly authorize the
  device action, then the registry checks its stored pair digest/binding. The
  distinct legacy-presence adapter is limited as documented above.
- Venue, session and package ports are mandatory, never JSON fallbacks. Ordinary
  port errors/deadlines become 503; permission rejection is 403. The default port
  deadline is five seconds, bounded separately from the shared SQL transaction.
  Transport adapters must also release/cancel their own underlying requests.
- A task requires an online IDLE device, no authoritative active venue session,
  and, for installation, a TV package supplied by the asset port. Caller-provided
  package URLs/checksums are ignored. User credentials are never put in jobs.

## Persistence and Locking

Run schema.sql explicitly with a migration role in the device-owned database or
schema. Runtime needs USAGE on that schema, SELECT/INSERT/UPDATE on device_screens,
device_pair_credentials, device_binding_history, device_jobs and
device_job_dispatch, and USAGE/SELECT
on their identity sequences. Do not grant runtime DDL or access to
device_import_preservation. Set the role's search_path to the device schema when
sharing a database. No tables in another domain are read or written here.

Device rows, credentials, append-only application history and task intents are
separate relational tables. Telemetry uses scalar columns, not a source-store
blob. The only JSON text is a queued wire command or authenticated encrypted
maintenance preservation. The runtime does not read preservation data.

A per-device transaction advisory lock serializes initial enrollment as well as
existing-device changes. A partial unique index enforces one device per physical
venue slot. Collision returns 409 and rolls back the entire operation; no other
device is silently deleted. Row changes, credentials, history and job intent are
committed together, with no automatic write retry or external publication inside
the transaction.

Pair credentials use device-bound keyed SHA-256 digests and timing-safe comparison.
The maintenance snapshot uses AES-256-GCM with device-ID AAD and a distinct derived
key. Pair-bind must match an existing unbound device and the exact current token.
Unbind revokes that token, clears binding/playback fields, preserves previous
location/history and cancels pending jobs from the old binding revision. A stale
heartbeat cannot rebind. Fresh, explicitly authorized enrollment with a different
token is needed before pairing again. Runtime endpoints never return pair tokens.

## Explicit Import

PostgresDeviceImporter is maintenance-only, separately permissioned with action
import. It is not called on startup. Run it during an offline device-writer
freeze, under a maintenance role with preservation and sequence UPDATE rights.
It preserves supplied safe numeric id values, advances the identity sequence,
and retains tvScreenID value/type in explicit columns. Unknown/original fields,
including credentials, remain in an encrypted preservation row; authorized
readPreservedSnapshot supports exact audit readback. No import silently overwrites
an existing ID/device/slot or repairs collisions.

Existing previous binding fields produce an import history entry; an explicit
LegacyBindingHistory array preserves additional source events. Missing source
history cannot be invented. Legacy records lacking pair credentials import as
revoked, never as anonymous devices. All imported rows/history are one transaction.
Invalid records/collisions roll back, without touching a live source store.

## Intentional Security Differences

The legacy JSON upsert could replace an occupied device and pairing could fall
back after a wrong token. Those paths are intentionally rejected. Only the explicit
legacy-presence adapter permits anonymous enrollment; revoked credentials cannot
resume diagnostic access after unbind, and an unknown venue filter cannot broaden
a list to all devices. These
are explicit security differences requiring old-client acceptance at integration;
no new client package was built or deployed in this task.

## Reliable Dispatch

device_jobs is durable pending intent, NOT an MQTT delivery acknowledgement.
Assignment, unbind, clear-cache and install commands retain original command
field names. Console mutations/task calls accept an optional typed source
(coach-web by default, admin-web for the admin adapter). Admin assignment queues
the original unbound/target/previous namespace fanout; coach pairing targets the
unbound namespace. Ordinary device self-bind queues no assign command. Repeated
explicit reassignment can queue another notification without changing the binding.
Source is supplied by the authorized route adapter, never copied from JSON input.

The owner now supplies DeviceJobDispatch.confirm and authenticated POST endpoints
/internal/device/dispatch/claim, /admit and /settle (full paths share the dispatch
prefix). DEVICE_DISPATCH_RPC exports their constants. New jobs are enrolled in
device_job_dispatch atomically; historical jobs are never automatically replayed.
Claim/admit recheck binding revision, lifetime, online/idle and package validity.
Coach's sole publisher holds its venue/session lock through transport admission;
device's durable in_flight gate blocks conflicting writes until definite settlement.
Unknown results retain the gate indefinitely, stop the publisher and cannot be
automatically replayed or unlocked. This is not a distributed transaction or proof
of Broker fencing. See OUTBOX-BRIDGE.md for exact DTOs and operational boundaries.

Only successful transport callback plus durable published receipt resolves HTTP
success. Original controls use QoS 0: this is neither Broker PUBACK nor proof of TV
execution. Offline/failed/unknown/timeout is 502. Identical task retries coalesce on
the same binding for 120 seconds (unknown/in-flight continue coalescing); no client
change is required, but this also suppresses intentional duplicate clicks in that
window. No unbounded exactly-once guarantee is claimed without client request IDs.

INFINI_DEVICE_DELIVERY_TIMEOUT_MS optionally sets wait time (4000ms default,
1-60000ms). The shared sole publisher must explicitly enable
INFINI_COACH_DEVICE_DISPATCH=1 and configure its authority/Broker/PG endpoints.
Device never owns a second MQTT transport. MQTT_TOPIC_CONTROL configuration must
match the publisher; its established default remains infini/tv/control.

The fresh schema now includes operation_id for exact request-to-job correlation.
Existing device schemas must explicitly apply migrations/002_operation_id.sql;
it backfills each old job with its own UUID and does not publish/replay it. The
handler never auto-migrates. Schema and root-runtime wiring remain operator work.
Existing schemas also require migrations/003_dispatch.sql and runtime grants for
the new table/sequence. It intentionally leaves pre-migration jobs unenrolled.

## Tests

From apps/server, with explicit isolated PostgreSQL 17 test configuration:

```sh
pnpm exec vitest run tests/device-registry.test.ts tests/device-registry.postgres.test.ts
```

Required: INFINI_POSTGRES_HOST, PORT, USER, PASSWORD (under the same prefix) and
INFINI_POSTGRES_TEST_ALLOW_CREATE=1. INFINI_POSTGRES_DATABASE selects the control
database (default postgres). Tests create random infini_rehearsal_device_* databases
and roles, use a non-admin runtime role, and close/drop only their own resources.
They never stop the shared instance. Missing real-PG configuration fails the gate;
there is no skip, SQLite substitute or production fixture.
