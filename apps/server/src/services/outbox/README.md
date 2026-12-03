# Outbox core integration contract

The core is dependency-free policy, not a running dispatcher. The PostgreSQL 17
adapter is in `postgres.ts`. `enqueue(tx, draft)` requires an adapter bound to the caller's
active business transaction. It neither commits nor publishes. Payload is the
already-adapted legacy JSON string; internal IDs/sequences are never injected
into MQTT payloads. Control uses QoS 0, session uses QoS 1, both retain false.

## Required adapters

- `OutboxTransaction.append`: share the business connection/transaction, lock the
  venue ordering row, allocate an increasing sequence, enforce unique event ID
  and venue/sequence, and reject use after transaction close. Business rollback
  must roll back outbox insertion too. Do not silently deduplicate old client
  retries: repeated previews may legitimately produce separate notifications.
- `OutboxRepository`: committed-only reads, atomic per-venue head claim and
  bounded exclusive lease, including concurrent calls by the same owner. Keep
  fences lossless and never reuse them. Use authoritative DB time for expiry
  checks; `now` is the policy clock, not permission to trust a worker's stale
  clock. A pending/backoff head blocks every successor but not other venues.
  Increment attempts durably for due claims, including crash recovery, but not
  backoff inspections. Every settlement is fenced CAS and releases the lease.
  Terminal states are published, expired, superseded, dead. Retain audit rows;
  terminal retirement is not physical deletion.
- `CurrentStateGuard`: compare authoritative session/package/control intent,
  not just payload type. Obsolete preview/start must be superseded by terminal
  or replacement intent even during backoff. Serialize state mutation with
  publication admission; a simple remote GET followed by send is insufficient.
- `FencedPublisher`: enforce active venue ownership at the actual publishing
  authority, reject expired event/lease at admission, bound pending operations
  by the earlier deadline, disable stale offline buffering, and revoke old
  publisher rights on takeover. Sending a token in an ordinary MQTT payload
  does not implement fencing. Do not adapt the existing direct fallback as-is.

One `tick(venueId)` processes one head. Scheduler/discovery, adapter timeouts,
shutdown and metrics belong to the integration layer. No lease extension is
performed. Long operations lose ownership and cannot acknowledge later. The
guard must invoke its callback once at most; if superseded, never invoke it.
All services producing events for a venue need a shared ordering authority or
an explicitly coordinated admission protocol, not independent local sequences
merged by timestamp.

## Delivery limits and verification

This is not exactly-once. Publish followed by lost acknowledgement can duplicate
a still-valid message. QoS 0 success is not proof of delivery. Broker-admitted
messages may arrive late and cannot be recalled; old-client current-session and
terminal-state behavior still requires real compatibility/E2E validation.

`tests/outbox.test.ts` uses a transactional contract double and a fenced publisher
double. It verifies policy and failure boundaries, not Broker authorization.
`tests/outbox.postgres.test.ts` exercises real PostgreSQL 17 rollback, committed
visibility, concurrent enqueue/claim, lock waits, fencing CAS, backoff, expiration,
acknowledgement uncertainty and new-process/new-pool readback. Application restart
is not a database crash/recovery test. Publisher and current-state guard are doubles in these tests.
Before enabling dispatch, prove Broker takeover fencing and current-state/transport
atomic admission, then run legacy-client protocol and full E2E tests. No gateway,
startup, business write path, production configuration or runtime publisher is wired.

## PostgreSQL integration

Apply `001-outbox.sql` explicitly using a migration account, never via runtime
startup. Tables store one stream, event or claim per row, not an entire business
database blob. Payload stays TEXT with an IS JSON check to preserve original
serialized bytes. Runtime requires SELECT/INSERT/UPDATE on these three tables,
not DDL, superuser, schema ownership or sequence privileges.

Inside `PgUnitOfWork.transaction(tx => ...)`, write business rows and call
`enqueue(new PostgresOutboxTransaction(tx), draft)` on that SAME `tx`. Never
construct a second UoW transaction for enqueue. Pass the shared UoW to
`new PostgresOutboxRepository(uow)`. The structural query/transaction ports match
the shared `data/postgres` API and also permit fault injection in tests.

All writers and relay operations lock the stream row. Pending events are selected
by ascending sequence; there is no per-venue SKIP LOCKED that could bypass a head.
The DB reads `clock_timestamp()` after lock acquisition, not transaction-start
`CURRENT_TIMESTAMP`. Worker-supplied times cannot extend/revive SQL leases. Lease
durations are 1..300000 milliseconds. Fences remain bigint strings end to end.
The event sequence/attempt counts deliberately cap at JS safe integers; overflow
fails closed instead of silently losing order. No automatic transaction retry.

Every claim is persisted, including backoff inspections (`due=false`). Reclaiming
an unacknowledged lease marks its claim `unknown`, not failed or delivered. A
successful settlement atomically updates event, claim and lease. A failure leaves
all three unchanged; a later valid retry can duplicate an already-admitted send.
SQL leases only fence SQL claims/acknowledgements. They do NOT revoke MQTT rights.
Cross-service ordering authority remains unconnected.

For opt-in real tests set INFINI_POSTGRES_HOST, INFINI_POSTGRES_PORT,
INFINI_POSTGRES_USER, INFINI_POSTGRES_PASSWORD and optionally
INFINI_POSTGRES_DATABASE (admin connection only, defaults to postgres), plus
INFINI_POSTGRES_TEST_ALLOW_CREATE=1. Explicit HOST and creation opt-in are required;
partial configuration fails, not skips. No production config is discovered. The test admin
must be allowed to create random `infini_rehearsal_outbox_*` databases and random
login roles, both removed in finally cleanup. Runtime tests use a random non-owner
DML role. Unix sockets and explicit loopback TCP work. Configured connection or
setup failures fail the suite, never silently skip. CI=true forces this suite to
run and fail on missing configuration. Only an entirely unconfigured, non-CI
local unit run may skip. The final gate must supply the variables and cannot
count an unconfigured/skipped run as verification.
