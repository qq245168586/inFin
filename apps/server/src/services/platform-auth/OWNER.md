# Platform process factory

Export: `createPlatformOwner(context): Promise<OwnerApplication>` in owner.ts.
The process CLI may dynamically load this export directly. The factory returns
two handlers (shared local database-size RPC, then public/private platform routes), readiness and close.
It starts no listener, creates no pool, runs no DDL, seeds no accounts, and does
not close the borrowed context.uow. The host/process owns that lifetime.

## Required construction inputs

- context.config.name must be platform; context.uow must exist.
- context.config.internalToken must pass the shared strong-token validator.
- context.config.env.INFINI_PRESERVATION_KEY_HEX must be exactly 64 hex characters.
- context.config.env.INFINI_PRESERVATION_KEY_ID must be an explicit nonempty,
  non-placeholder key identifier. Neither preservation value has a default.
- context.rpc('course'), context.rpc('coach') and context.rpc('device') must construct configured clients.
  The standard composition therefore needs INFINI_OWNER_COURSE_ORIGIN and
  INFINI_OWNER_COACH_ORIGIN and INFINI_OWNER_DEVICE_ORIGIN. InternalRpcClient enforces its transport/secret bounds.
- Public Basic and MQTT configuration remains explicit as documented in HTTP.md.

The factory constructs a real PostgresVenueProfileAdapter, browser and console
session adapters, keyed protected-field codec, account/venue repositories and
the durable local lifecycle writer. The HTTP handler creates its IdentityPort
from those local adapters. context.identity is never read: using a remote
platform identity inside platform would create a self-RPC dependency.

Readiness validates local runtime table shapes and the two-recipient delivery
invariant without calling another owner. It fails with ServiceDependencyError if schema/privileges
are missing. This prevents cyclic readiness probes and does not pretend that
remote owners are available. Their failures surface as 5xx on affected requests.
After local readiness it starts the durable lifecycle retry timer. close stops
the timer and drains its worker; it never closes the borrowed UoW.

The shared `ops-api/database-status.ts` handler serves authenticated
`POST /internal/platform/ops/database-status` with an empty object body and
`{data:{owner:'platform',backend:'postgresql',databaseSizeBytes}}`. The size comes
from `pg_database_size(current_database())`, not a JSON file or an estimate of
other owners. Ops owns five-owner aggregation and the explicit backup-manifest
inventory, including the legacy dbSafety fields. This factory does not invent
backup counts or claim restore verification; missing backup evidence is an ops
readiness/status error, independent of local platform schema readiness.

## Required dependency RPC contracts

Constants live in dependency-rpc.ts (PLATFORM_DEPENDENCY_RPC). These endpoints
must be implemented by the corresponding owners and protected by the common
internal credential. All requests are POST and responses use the standard data
envelope. No external database connection is handed to this factory.

### Course

POST /internal/course/packages/existing

Request: `{ "ids": [2, 1, 9] }`

Response: `{ "data": { "ids": [1, 2] } }`

Only existing requested package IDs may be returned. IDs are unique positive
safe integers; missing packages are absent. Platform restores the original
requested order for user-package grants. Invalid/widening responses fail, and
empty requests do not make an RPC call.

### Coach

POST /internal/coach/venues/packages/read

Request: `{ "venueId": "venue-a" }`

Response: `{ "data": { "coursePackageIds": [1], "activeCoursePackageId": 1,
"currentCoursePackageId": null } }`

currentCoursePackageId is optional. Active/current may be null or zero for no
selection; positive active must belong to coursePackageIds. The endpoint must
explicitly return empty binding state for an uninitialized/new venue, e.g.
`{ "data": { "coursePackageIds": [], "activeCoursePackageId": null } }`.
Null/malformed responses are NOT silently turned into default bindings by
platform. Unknown response fields are not forwarded.

Both RPCs are owner-local read-only projections. They must NOT call platform
identity/venues internally. Account package validation may hold local account
locks; venue projection reads occur outside platform transactions. Venue mutation
does not read coach before commit: its complete snapshot is persisted first.

Lifecycle writes use POST /internal/coach/platform-lifecycle and
/internal/device/platform-lifecycle after local commit. Both receivers must ACK
the exact eventId/revision before HTTP claims completion. Durable retries and
the pending-operation response are documented in LIFECYCLE.md.

## Tests

platform-owner.test.ts exercises configuration rejection, local identity, no
startup I/O, borrowed pool ownership, readiness and strict dependency DTO parsing.
platform-http.postgres.test.ts also starts the actual factory against PostgreSQL
17 with a non-admin runtime role, shared host and real authenticated loopback
RPC clients. Course/coach test servers implement the wire contracts only; they
are not evidence that those owners' real endpoints have been delivered.
platform-lifecycle.postgres.test.ts uses three real independent PostgreSQL databases
and actual coach/device receiver HTTP handlers, including lost ACK and restart.
Separate process/Broker delivery remains covered by the other owners' suites.
