# PostgreSQL coach control

This is a business service backed by PostgreSQL 17, not a JSON-store facade.
Apply outbox/001-outbox.sql and then 001-coach-control.sql explicitly using a
migration identity. Runtime uses the shared PgUnitOfWork and non-owner DML role.
There is no startup DDL, automatic MQTT connection or production switch. The owner
factory only schedules durable course-reference release delivery, not Broker publishing.

## Interface

`new CoachControlService(uow, readPorts, options?)` accepts the shared transaction
port, typed venue/package/course readers, and an optional clock/topic/ID policy.
Default IDs keep `ps_<base36-time>_<10-character-token>`; stored IDs are never
rewritten on read or restart. Runtime options are internal, not client fields.

- `bind(venueId, packageId)`, `unbind(venueId, packageId)` and
  `setActivePackage(venueId, packageId, commandId?)` own bindings/current package.
  `packages(venueId)` returns the existing venue/items/packages shape. The venue
  directory port is consulted for initial identity; namespace changes require
  explicit reconciliation rather than silently moving topics or existing data.
- `preview(venueId, input)` and `startFromSchedule(venueId, input)` return the old
  session DTO. Input command IDs remain required where the legacy routes require
  them. Preview's schedule ID accepts the old numeric string normalization.
- `command(venueId, sessionId, action, input)` handles start/pause/resume/end/
  terminate and returns null for a session not owned by this venue.
- `current(venueId)`, `session(venueId, sessionId)` and `expire(venueId)` materialize
  clock transitions and enqueue them transactionally. Expire is a per-venue sweep;
  production scheduling/discovery is still a runtime integration responsibility.

The caller must authenticate/authorize the existing client and resource scope
before invoking this service. `courses.schedule(id, packageId)` must enforce
package membership and return a consistent schedule/course snapshot, the original
content/bundle checksums and script-derived duration. This service does not
recompute checksums, script resources, logical/physical screen mapping or plans.
External readers are never called while holding the venue transaction lock.
Read-port errors fail closed. Current/session/terminate do not need course reads.

## Transactions and compatibility

Every mutation and time materialization locks coach_venues first, then locks the
outbox stream when enqueueing or retiring pending intent. Active package has a
local binding FK; current session has a composite venue/session FK. A partial
unique index independently prevents two active sessions for one venue. Bindings,
sessions, the last 30 command records and outbox intents are separate rows, not
a database-sized blob. Only per-session metadata uses JSONB.

Course snapshots are read outside row locks. Reacquiring the venue lock checks
the captured revision; a concurrent control/package mutation returns
CONTROL_CHANGED instead of silently applying stale intent. There is no blind
HTTP or transaction retry. Package list hydration occurs after mutation commit;
if that external read fails, the mutation/outbox may already be committed and
the caller must reconcile by reading current state, not claim rollback.

Session state/version/command/time fields follow tv-store semantics: preview TTL
is strictly greater than two hours; terminal current TTL is inclusive at fifteen
minutes. Start delay is request plus 1000 ms clamped to 4000..30000 (default 6000).
Pause before start anchors at serverStartAtMs, resume only accumulates positive
pause duration, PAUSED does not auto-end. SCHEDULED activates at serverStartAtMs.
RUNNING ends when elapsed reaches expected duration, falling back to minutes.
Expiry is persisted even if a subsequent invalid command is rejected.

Same-preview new commands bump version; duplicate IDs do not touch version/time,
but both requests enqueue notifications. IDs are session-scoped with the legacy
30-command window, not global HTTP idempotency. Starting from schedule after a
terminal session can create a new session, including reused IDs in that new
session; this does not authorize replaying old outbox events.

Each explicit session operation enqueues legacy session_updated first (QoS 1),
then legacy control (QoS 0), retain=false through the outbox channel policy.
Auto expiry enqueues only session_updated, as the old sweeper did. Package changes
enqueue refresh_checksum with commandId/reason/coursePackageId. Binding changes
also enqueue refresh so an active-package fallback is observable. Payloads expose
no internal outbox/revision fields. Default notification validity is 30 seconds;
production rollout must review this bounded policy against client compatibility.

Terminal state retires this session's pending nonterminal events in the SAME
transaction, revokes their SQL lease and updates claim audit. Terminal priority
also means a duplicate old start targeting a terminal current emits a terminal
control, never another start. A command targeting a historical session does not
publish controls against a newer current session. These intentional safety rules
avoid retaining the legacy dispatcher's stale-command emission behavior.

## Boundaries and tests

SQL claim fencing is NOT MQTT/Broker publishing-right fencing. The sole-publisher
runtime below coordinates state and transport admission under PostgreSQL row locks.
An already admitted MQTT message cannot be recalled. Production still needs
exclusive Broker rights and cross-service venue ordering. Do not substitute a
remote GET-only guard or direct fallback and call it fenced.

coach-control.postgres.test.ts creates a random infini_rehearsal_coach_* database
and random low-privilege role, then cleans both. It exercises the actual SQL
business chain and outbox, rollback, contention, terminal retirement, clocks,
repeated requests, port outage and new-pool readback. Publishers/read ports in
these tests are doubles; this is not old-device/Broker/HTTP E2E acceptance.
coach-control.test.ts fixes the legacy DTO and both message envelopes as well as
time and command boundaries without importing JSON core.

The same INFINI_POSTGRES_* environment and TEST_ALLOW_CREATE=1 double opt-in used
by outbox applies. CI=true or partial configuration fails when parameters are
missing; an entirely unconfigured local unit-only run may skip real PG tests.
No gateway composition, production identity implementation or per-venue sweeper
scheduler is installed by this directory. The following adapters are explicit.

## HTTP owner and import

`createCoachHttpHandler({identity, control, devices, plans, now?})` in http.ts
returns `async (req, res, url) => Promise<boolean>`. It recognizes exactly the
coach-owned routes in compat-gateway/routes.ts and leaves other routes untouched.
IdentityPort is injected into the shared owner authenticator, preserving selected
browser cookies, CSRF/session checks, Bearer and superadmin compatibility. Normal
users cannot select another venue via payload/query. An unbound user's arbitrary
payload venue is NOT an authorization fallback. Identity/dependency failure is
503, not a false 401 or an empty success. Error responses do not expose SQL/secrets.

Console current returns only an active session. Legacy TV current is a PUBLIC
read-only scope lookup, including Android query selectors/common headers and the
Flutter SESSION-01 fixture without diagnostic/pair-token headers. It can return a
recent terminal or screen session. devices.resolve does not establish identity
and is never used to authorize writes. Explicit browser-session failures still
reject through the shared identity layer. Plan reads are typed and package-scoped; revision changes during the
read prevent stale enqueue. No JSON core/store is imported by this owner.

Success envelope keys are retained. A session write's mqtt field contains
sessionEvent:null, compatControl:null, errors:[], queued:true, while control/plan
data has topic/payload/transport:'outbox'/queued:true. These mean committed and
queued, NOT Broker acceptance or device delivery. Existing consumers need no new
required input fields. Raw playback control must match the authoritative current
session/state, rather than bypassing terminal state through a direct MQTT path.

`importCoachVenue(uow, {venue, bindings, sessions}, 'empty-only')` in import.ts is
an offline explicit operation, not an HTTP route. Callers map/audit source data
to SessionRecord explicitly. It preserves IDs, timestamps, checksums, metadata,
command records and binding order without normalization, expiry or notification.
Unknown session fields, invalid ownership/current references, duplicate bindings,
and pre-existing targets fail closed. The whole venue import rolls back on error;
it never upserts over live state or infers which original session should be current.

## Owner and internal reads

`createCoachOwner(ctx): Promise<OwnerApplication>` in owner.ts requires the coach
PostgreSQL UoW, shared identity and actual course/platform/device InternalRpcClient
instances. It has no fixture ports or JSON fallback. Readiness checks local tables
and required columns only, avoiding cyclic dependency readiness. The host owns the
pool. close() stops/drains the reference-release worker; it does not close the pool.

Explicitly authenticated internal POST APIs return `{data:...}` and no-store:
- `/internal/coach/active-package` `{namespace}` returns `{coursePackageId,revision}`.
- `/internal/coach/venue-packages` `{venueId}` returns
  `{coursePackageIds,activeCoursePackageId,revision}`. The platform alias is
  `/internal/coach/venues/packages/read`.
Both use a single SQL statement in a shared transaction. Missing venues return
zero/empty with revision `"0"`; DB errors reject, never become a successful empty
snapshot. Revision is a string. These reads never materialize expiry or touch rows.

Remote course endpoints are defined by COACH_DEPENDENCY_RPC in dependency-rpc.ts;
course owns scoped snapshots, legacy checksums, duration and plan projection.
Platform owns venue reads. Device lookup is trusted-service RPC but its public
selectors remain untrusted read scope, not mutation authorization. Malformed remote
DTOs and failed RPCs fail closed. Tests exercise real PG plus loopback HTTP RPC;
remote stubs in those contract tests are not full multi-owner E2E acceptance.
`/internal/coach/current` accepts `{accountNamespace}` for device/ops readers and
returns the legacy SessionDto or null. Unlike active-package, it intentionally
materializes clock transitions. Device callers must not hold device locks while
calling it, because publisher admission takes coach then device locks/gates.

## Durable package references

Fresh 001 includes reservation columns/releases. Existing candidates must explicitly
apply 003-package-reservations.sql. bind requires `readPorts.references`: it reserves
`{packageId,ownerId:venueId,operationId}` with the course owner BEFORE local commit.
The binding stores that operation ID. Reserved references already block deletion;
confirmation is not needed for safety. A duplicate local bind releases only the
unused fresh operation, not the reference protecting the existing binding.

Definitive local rollback queues `bind_rolled_back` compensation; unknown/committed
outcomes retain the reservation. A lost reserve response or a failed compensation
insert also retains a conservative guard requiring reconciliation. No blind retry
or reservation TTL is used. unbind writes `unbind_committed` release intent in the
same transaction as binding removal/active-package update/outbox enqueue. The worker
calls operation-scoped idempotent release outside DB locks, then marks completion.
Lost release ACKs leave pending rows for restart delivery. Duplicate deliveries are
possible and intentional. Owner schedules one bounded batch each second; failures
leave durable pending evidence and do not mark success. This is not the MQTT outbox.

After original-row import, explicitly call
`reserveImportedCoachBindings(uow,references,venueId)` before enabling deletion or
traffic. It attaches course reservations under the venue lock without changing
active sessions, timestamps, binding order, revision or notifications. It is restart
safe for attached rows, and uncertain remote operations remain conservative guards.
The owner refuses readiness while any binding lacks a reservation operation ID.
This backfill must run with course deletion disabled until all original references
are protected; readiness alone cannot stop a separately enabled course owner.

## Sole-publisher runtime

Apply additive 002-publisher-intent-revision.sql on previously initialized DBs.
Fresh 001 already has the column. Legacy unscoped intents with NULL revisions
are discarded as superseded, not guessed current. `CoachSolePublisher(uow,
control, transport, {owner, deploymentMode:'sole-publisher-no-automatic-failover',
leaseMs?, sendTimeoutMs?, retryMs?, maxAttempts?, maxConcurrentVenues?})` exposes
tick(venueId), stop(), close(). Scheduler/discovery and operational enablement are
external. Concurrent ticks for one venue coalesce; parallel venue work is bounded.

The runtime materializes expiry, claims the committed head, then locks venue and
stream in that order. Inside those locks it verifies head sequence, claim token,
DB deadlines, current session/version or venue revision, then synchronously admits
the frame and waits for its bounded transport result. Business writes cannot pass
the same venue lock during admission. Stale/expired events retire; unknown-owner
events fail closed, not silently discard another service's work. No nested UoW or
ordinary remote GET guard is used. This service is not a global cross-owner relay.

The transport must provide synchronous publishNow admission and synchronous stop
revocation/discard. `connectedMqttTransport(client)` transfers exclusive ownership
of an already-connected MQTT client, requires clean=true, reconnectPeriod=0,
queueQoSZero=false, preserves QoS 0/1 and retain=false, and refuses reuse or sends
after disconnect/stop. It creates no connection and reads no credentials. Do not
retain another writer/reconnect handle to that client. The old mqtt-client can host
this runtime, but its current asynchronous/buffering HTTP publishing endpoint is
NOT a compatible publishNow adapter; simply posting to it would permit late sends.

Timeout or uncertain DB/transport results permanently stop that runtime and revoke
its transport. An admission-attempted event remains uncertain until explicit
recovery; a recovered claim can duplicate a valid frame, which claim history shows
as unknown then published. There is no exactly-once claim or automatic failover.
If the transport cannot guarantee synchronous admission and cancellation of future
offline frames, it cannot implement this port. Broker-admitted/in-flight messages
still cannot be recalled; partitions are not made atomic with a DB transaction.

Production prerequisites remain: verified exclusive Broker ACL/client ownership,
old publishers/direct fallback disabled, new authority enabled only after old rights
are revoked, clock synchronization, bounded DB/transport settings, old-device late
message tests and cross-service ordering. The deploymentMode literal records these
requirements; it is not evidence that Broker rights were configured or verified.

## Independent publisher process

After build: `node dist/services/coach-control/publisher-main.js`.
`startCoachPublisherProcess(env)` exports `{close,completion,readiness,stopped}`.
It reuses explicit coach-owner configuration (`INFINI_SERVICE_NAME=coach`, owner
SQL/identity/RPC origins and token), but starts NO HTTP listener and loads no JSON
store. Existing MQTT_TOPIC_CONTROL/MQTT_TOPIC_SESSION prefixes are preserved.

Required publisher settings:
- `INFINI_COACH_PUBLISHER_MODE=sole-publisher-no-automatic-failover`
- `INFINI_COACH_BROKER_AUTHORITY=exclusive-rights-externally-verified`
- Unique `INFINI_COACH_PUBLISHER_ID` and `INFINI_COACH_MQTT_CLIENT_ID`
- Explicit `MQTT_URL`, `MQTT_USERNAME`, `MQTT_PASSWORD`; no URL credentials or
  anonymous mode. MQTT TLS verifies certificates; `INFINI_COACH_MQTT_TLS_CA` can
  supply PEM. Only numeric-loopback test MQTT may set
  `INFINI_COACH_MQTT_ALLOW_INSECURE_LOOPBACK=1` to use plaintext.
- `INFINI_COACH_DEVICE_DISPATCH=1` for unified device delivery, or explicitly `0`
  for control/session-only isolation. This setting has no silent default.

Optional positive bounded scheduler settings: INFINI_COACH_PUBLISHER_POLL_MS
(100), BATCH_SIZE (100), EVENTS_PER_VENUE (8), CONCURRENCY (4), LEASE_MS (5000),
SEND_TIMEOUT_MS (1000), with the same INFINI_COACH_PUBLISHER_ prefix. Send deadline
must fit SQL transaction timeout and lease. SQL timeout controls are
INFINI_COACH_DB_OPERATION_TIMEOUT_MS (5000) and
INFINI_COACH_DB_TRANSACTION_TIMEOUT_MS (10000).

A dedicated non-pool PG connection holds a fixed session advisory lock for this
coach database before connecting MQTT. A second local authority is rejected before
it can replace the first MQTT client. The process checks that connection on every
scan and stops on SQL/Broker failure, never reconnects MQTT or automatically fails
over. The lock only prevents accidental cooperating instances on this database;
it cannot fence a partitioned process at the Broker or a different database.
The authority setting records deployment verification; it does not perform it.

The process connects directly to the explicitly authorized Broker, not the old
mqtt-client HTTP gateway. MQTT_CLIENT_HTTP_TOKEN is therefore neither consumed nor
an authentication fallback. Internal device RPC uses INFINI_INTERNAL_TOKEN. Any
existing mqtt-client HTTP/direct publisher must be disabled/revoked by deployment;
there is no second forwarding path in this process.

With device dispatch enabled, one shared transport sends both domains. The process
first drains coach's ordered committed heads, then claims a device job. It locks
the authoritative coach venue, checks expiry/current idle for clear/install and
that no prior coach outbox head remains, and calls device admit. Device's durable
in-flight gate protects binding revision until settlement; it must never expire
open after uncertain admission. No callback to coach is allowed under device locks.
assign/unbind routing (including __unbound__/previous namespaces) remains device
owned and is not rewritten to the venue lock's namespace. In-flight uncertainty
stops the entire authority and retains the device gate; no automatic resend occurs.
This is coordinated admission, not a cross-database atomic transaction or a global
creation-time total order across domains.

QoS 0 control completion means MQTT transport handoff, not a PUBACK (QoS 0 has
none) or device delivery. QoS 1 session completion waits for its publish callback.
Tests additionally observe a real subscriber receiving the exact stored bytes.
The PostgreSQL suite starts its own temporary password/ACL-protected Mosquitto
listener and requires mosquitto/mosquitto_passwd on PATH (or explicit
INFINI_MOSQUITTO_BIN/INFINI_MOSQUITTO_PASSWD_BIN). It never skips that case when PG
testing is enabled; finally stops only that child and removes its private files.

## Platform lifecycle inbox

`CoachPlatformLifecycle(uow, controlTopic?).apply(event)` and the independently
authenticated POST `/internal/coach/platform-lifecycle` accept exactly:
`{eventId,revision,kind,venueId,name,accountNamespace,previousAccountNamespace}`.
eventId is a stable UUID; revision is the platform's per-venue contiguous positive
integer string, NOT its global SQL event ID. kind is venue.created/updated/deleted.
The factory registers this handler; no public bearer/cookie is internal authority.

Fresh 001 includes platform_revision/deleted and coach_platform_receipts. Existing
candidates must explicitly apply 004-platform-lifecycle.sql. Its additive DDL is
safe after fresh 001 too. Receipt ID, canonical payload SHA256 and venue revision
commit atomically with the application. Exact retries return the same applied ACK
without notifications or version changes; reused IDs/payload mismatches, gaps and
conflicting revisions fail closed. Imported projections accept first updated or
deleted revision 1. Deleted IDs never revive, even with a later created revision.

Creation installs an empty projection; course package binding remains independently
authorized/reserved. Name-only changes do not stop playback. Namespace changes stop
the current session, retain its original history namespace, clear current, cancel
ALL old pending control/session messages, and enqueue only a new-namespace refresh.
Deletion stops playback, clears current/active/bindings, records durable course
release intents, cancels pending messages, and keeps rows/history plus a tombstone.
No late old-namespace stop command is generated. The platform's permanent namespace
ownership ledger prevents a different venue from taking over a retired namespace.

Both destructive paths lock venue then outbox stream. Unresolved claimed/unknown
publication audit returns 503 COACH_LIFECYCLE_PENDING and rolls back the whole
application, with no ACK. Cancelling intent through ordinary terminate no longer
erases that uncertainty. Publisher completion records an observed outcome even
when a concurrent writer revoked its lease; it cannot settle a newer event/lease.
An unknown outcome still requires explicit authority reconciliation. This does not
recall already Broker-admitted/in-flight frames or claim exactly-once delivery.

The applied response means local SQL commit including durable notifications and
release intents, not completed Broker delivery or course release. Platform must
deliver strictly in venue order and aggregate coach AND device ACKs. The receiver
does not call platform/device/course over the network while holding its SQL locks.
