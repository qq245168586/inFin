# PostgreSQL Migration And Service Boundaries

Status: Shipped for backend/API scope on 2026-12-09. Database choice changed by the user on 2026-12-03.
This is the active database plan; the MySQL documents retain historical evidence.
On 2026-12-09 the user authorized downtime and new PostgreSQL databases as the
sole runtime authority. The old JSON and files are preserved only as migration
verification/recovery evidence, never as a runtime fallback. Public admission is
open on the new services; 262 production HTTPS checks and both required CI runs
passed. See the [release evidence and untested boundaries](backend-postgresql-release-20261209.md).

## Ownership

| Service | Owned schema and writes |
| --- | --- |
| Platform | Accounts, credentials, client/package grants, browser and legacy sessions, venue profiles |
| Course | Packages, actions, types, templates, courses, scripts and schedules |
| Coach | Venue package bindings, active package, current playback session and control intent |
| Device | Identities, screen slots, binding credentials, heartbeats and jobs |
| Asset | Media/APK metadata and diagnostic indexes; binary files remain outside PostgreSQL |
| TV API | Read aggregation only; no alternate writer for course/control state |
| MQTT dispatch | Delivery attempts, admission and publisher ownership; unchanged external topics |
| Compatibility gateway | Existing external routes, headers and response contracts; no database ownership |

Production uses five independent databases on one PostgreSQL 17.9 instance.
Each owning service has a separate
runtime role, no superuser/DDL grants and no cross-domain writes. Cross-service
references are explicit ports, not hidden SQL joins. Course/schedule writes stay
in one transaction domain; active package and playback intent stay in another.

## PostgreSQL Rules

- Development baseline: PostgreSQL 17, with exact installed/CI version recorded in
  each report. Do not infer compatibility from a MySQL test or silently use an
  embedded substitute. Production minor version is selected during deployment review.
- Use locked `pg` dependencies and a shared connection/transaction wrapper. A
  transaction owns one checked-out client through COMMIT/ROLLBACK; `pool.query`
  is not a transaction boundary. No automatic retry after ambiguous COMMIT.
- Acquisition uses a bounded FIFO independent of the physical pool size, with
  one queue/connect deadline, cancellation and late-client disposal. Overload
  still fails closed; increasing pool size or serializing one endpoint is not
  a substitute for testing concurrent callers under the actual two-slot budget.
- Explicit migrations only; startup checks readiness, never synchronizes schemas.
- Parameterized `$1` queries, identity sequences/RETURNING, PostgreSQL row locks
  and SQLSTATE handling replace MySQL placeholders/insertId/error codes.
- Preserve externally numeric IDs as numbers only within the safe integer range.
  Internal bigint fences remain lossless strings. Import sets identity sequences
  past existing IDs without renumbering any account, course, schedule or device.
- Scalar fields and relationships are columns/tables. Unknown fields require an
  explicit audited preservation field; never store the entire source DB as one blob.
- Ordered links and source ordinals preserve API list tie order. Missing fields,
  null and empty arrays are separate migration cases, not interchangeable defaults.
- Script text and checksum-sensitive serialization remain byte/order preserving.
  `jsonb` is used only where key order cannot affect an existing protocol checksum.
- UTC instants and millisecond precision are explicit; schedule week boundaries
  still use Asia/Shanghai. Do not inherit the database server's timezone.

## Transaction And Message Flow

```mermaid
sequenceDiagram
  participant Client
  participant Gateway
  participant Owner
  participant PG as PostgreSQL
  participant Relay
  participant Broker
  Client->>Gateway: Existing HTTP request
  Gateway->>Owner: Existing identity and scoped operation
  Owner->>PG: BEGIN, lock owned aggregate
  Owner->>PG: Business change + outbox insert
  Owner->>PG: COMMIT
  PG-->>Owner: Commit confirmed
  Owner-->>Client: Existing response contract
  Relay->>PG: Claim committed head with bounded ownership
  Relay->>Owner: Validate current intent and publication admission
  Relay->>Broker: Existing MQTT topic/payload/QoS, retain=false
  Relay->>PG: Fenced delivery acknowledgement
```

SQL leases alone are not Broker fencing. No runtime may bypass the single
publication authority using direct fallback. Expired/superseded start events
must not execute after termination. Publication followed by lost acknowledgement
can duplicate a valid event; do not claim exactly-once or TV delivery from QoS 0.

## Migration And Final Gate

1. Freeze a read-only source snapshot and resource manifest; explain all historical
   orphan references and duplicates without auto-merging or deleting records.
2. Import into a new isolated PostgreSQL database under an explicit migration role.
   Preserve credentials, original IDs, source order and old session fields. Exclude
   only the explicitly approved obsolete history; preserve the unmodified source
   and the bound exclusion receipt. Never invoke JSON startup normalization as an importer.
3. Compare every reconstructed object, ordered relation, checksum and resource hash.
4. Start compiled independent processes and the gateway. Run client API contracts,
   full business chains, SQL failure/concurrency/restart and MQTT transport tests.
5. Restore a backup into isolation and verify post-migration writes survive the
   chosen rollback path. Old JSON restoration over newer writes is prohibited.
6. Bind final CI evidence and artifacts to the exact commit. No final release label
   while any required service is a fixture, returns 501, writes JSON or skips tests.

References: [requirement](../requirements/REQ-20261203-backend-postgresql.md),
[transactions](https://node-postgres.com/features/transactions),
[JSON representation](https://www.postgresql.org/docs/current/datatype-json.html).
