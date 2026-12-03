# PostgreSQL course schedules

Independent application/repository implementation, not an HTTP cutover. No JSON
store, StoreGateway, production database, or frozen course-catalog file is modified.
Apply `001-course-schedules.sql` explicitly in the course-service schema. Startup
does not apply migrations. The runtime role needs table CRUD, sequence USAGE and
SELECT; explicit restore also uses sequence UPDATE to avoid imported-ID collisions.

## API

`ScheduleRepository.importSchedules(records, firstSourceOrdinal = 0)` is the
explicit, atomic restore path. It preserves IDs, array order, known null/missing
fields, and unknown JSON extensions, and rejects duplicate IDs/ordinals. Import
chunks must pass the original array offset. `getScheduleRecord` reads raw snapshots.
Identity sequences may leave gaps after failure; they are never rewound/reused.

`CourseSchedulesService` exposes async methods with the legacy names:

- `listSchedulesByScope(scope, options)`
- `listSchedulesByWeekDate(date, options)`
- `saveSchedule(payload, user, options)`
- `deleteSchedule(id)`
- `copyWeekSchedules(payload, user, options)`
- `copyLastWeekSchedules(packageId, user)`
- `pruneFutureDeletedCourseSchedules(options)`

Return values are the old data DTOs; HTTP status/envelope wrapping remains with the
future HTTP adapter. Conflict errors carry `statusCode = 409`. A missing course on
save returns null. Delete is idempotent. `HISTORY` means all dates descending in
the old implementation, not only past dates. Other unrecognized scopes list all
dates ascending. Week reads default to the current Beijing date, Monday through
Sunday, with `weekEndExclusive` on the following Monday. SQL filters the week
before projection; source ordinal breaks equal-time ties exactly as the old array.

## Content port and locking

Inject `ScheduleCourseContentPort.readSnapshot(tx)`. It supplies serialized course
basics (ID, owner package, name, version, description, topic, rotationType,
stationRules) and ordered package records. Use the real
`PostgresScheduleCourseContentPort`, or `createPostgresCourseSchedulesService(uow,
clock)` for the production composition. It calls course-content's
`readScheduleContentSnapshot(tx, clock)` with the SAME executor. There is no JSON
file, remote course call, fixture/default-data fallback or second UoW.
Dependency failures reject the operation. Scripts are never returned in schedule
DTOs. The current content reader DOES load full script revisions and content rows
inside PG to apply the existing serialized rules; script-free SQL summary
projections/capacity optimization remain unfinished and are not claimed here.

The port must use the supplied `PgExecutor`, not open a second transaction. The
schedule repository takes `course_schedule_guard` singleton row first: FOR UPDATE
for all mutations/import/copy/prune, FOR SHARE for reads. This deliberately coarse
course-domain lock protects empty target ranges against concurrent inserts; locking
only existing target rows would not prevent two copies into an empty week. Guard
absence is an error, never a default allow.

Course-content now participates in this guard-first order for reads, writes and
imports, followed by catalog allocator, content allocators and package row locks.
`createCourseScheduleReferencePort()` supplies real schedule references to content
deletion via `readSchedules(tx, id)`; it never opens a UoW. Content's default
same-DB reference adapter is also supported. A missing guard/table is an error.
The joint PG suite tests deletion versus schedule creation, future-deletion
rejection and past-history retention. This is one course DB transaction domain,
not a remote/distributed lock protocol. Package deletion still needs its separate
venue-reference fence; this module does not fabricate that external state.

For composed writes, acquire `lockCourseScheduleDomain(tx, 'write')` first and use
content's `saveCourseInTransaction`/`deleteCourseInTransaction` and this service's
`saveScheduleInTransaction`. The caller owns commit/rollback. Never call ordinary
UoW-opening APIs inside that callback, nor acquire SHARE before planning a write.
Joint tests assert rollback across the real course, package-link and schedule rows.
Platform identity/client authorization stays outside the course DB through the
caller's trusted authorization port; there are no platform-schema joins here.

## Compatibility and historical data

- Package scope/grants/GLOBAL use the frozen course-catalog read policy. Writes
  reproduce the legacy package resolution: an existing owner remains unchanged
  when edited through GLOBAL; unbound users cannot select that GLOBAL package.
- A saved date takes precedence over beginTime and is converted to Beijing
  midnight. Schedule version is a stored snapshot, while current course name and
  other basics are projected on read. Raw historical names/versions remain stored
  after a course disappears; the DTO then says the course was deleted.
- Copies accept only past/current source weeks and current/future target weeks,
  both Mondays, and reject equal weeks. Only existing courses are copied. Into
  the current week, today and later dates are eligible (not just future times).
- Target conflicts cover the eligible date range only. Explicit `replaceExisting`
  retains the legacy truthiness rule; without it, a conflict is 409 and changes
  nothing. Replacement does not remove elapsed days or another package's rows.
  `copyLastWeekSchedules` retains its old automatic replacement behavior.
- Pruning removes missing-course rows for today/future or empty dates, while
  retaining past deleted-course snapshots. It is explicit, never a startup action.
- Unknown import fields live in `extensions`; summaries expose only known DTO
  fields and never a script, even if a historical extension contains one.

Known migration boundaries: persisted IDs must be positive safe integers (the old
JSON code could admit other numeric values); non-JSON/invalid scalar import data
is rejected rather than silently converted. `begin_time` preserves original text;
`begin_at` is a derived query column. Malformed imported timestamps remain available
in raw reads but are excluded from week SQL ranges and must be audited before
cutover. The legacy full-array projection could throw even on an invalid timestamp
outside the selected week. Failed save projection now rolls back atomically; the
old JSON implementation could persist invalid input before throwing. No attempt is
made to reproduce that partial-write bug. Authenticated HTTP/client authorization
is still required: null-user legacy semantics and the unfenced HTTP delete route
must not be exposed without the gateway's existing authorization boundary.

## Verification

`tests/course-schedules.postgres.test.ts` directly compares the original JSON
schedule-store using its shared client fixture in an isolated temporary data root.
It covers week/date/package DTOs, both scopes, default Beijing boundaries, import,
save/update/delete, GLOBAL write ownership, copy validations/conflicts/replacement,
deleted-course filtering, current-week date clipping, copy-last-week, pruning,
concurrent copies/ID allocation, partial-import and overwrite rollback, and reconnect.
Unit tests supplement date and summary policy boundaries.

`tests/course-schedules.integration.postgres.test.ts` installs catalog/content/
schedules DDL into one random database, imports real content, and uses the actual
SQL adapter (not the fixture port). It covers live course updates, package scope,
single-UoW reads, copy conflicts, overwrite rollback, composed cross-module
commit/rollback, real deletion references and deletion-versus-scheduling concurrency.

Use the shared `INFINI_POSTGRES_HOST/PORT/USER/PASSWORD/DATABASE` administrator
configuration plus `INFINI_POSTGRES_TEST_ALLOW_CREATE=1`. The test creates its own
random `infini_rehearsal_schedules_*` database and non-admin `schedule_*` runtime
role, and cleans them in afterAll even after failure. CI=true or any partial PG
configuration forces missing parameters to fail. No required configured test skips.

## HTTP composition

`createCourseSchedulesHttpHandler(service, identity)` returns the shared owner
signature `(request,response,url) => Promise<boolean>`. It owns GET `/api/schedules`,
GET `/api/schedules/week`, POST `/api/schedules`, POST `/api/schedules/copy-week`,
POST `/api/schedules/copy-last-week`, and DELETE `/api/schedules/:id`. Unsupported
routes/methods return false for the host/content owner. Existing 200/201 `{data}`,
404 missing-course, 400 `{message}`, 409 overwrite-conflict, and `{ok:true}` delete
contracts are preserved. Schedule save scope precedence is query, header,
requestCoursePackageId, currentCoursePackageId, then payload coursePackageId;
copy retains its payload-only package selection. Never auto-confirm copy-week.

Authentication uses the injected shared `IdentityPort`. Writes require a user;
legacy GET/DELETE retain optional authentication. Selecting a browser client still
requires its own cookie/session/CSRF checks. This optional DELETE behavior is a
documented legacy security boundary, not a new permission model. Infrastructure
errors propagate to the host's sanitized 503 response, without session clearing.
Malformed JSON uses the common host's 400 boundary, not the old accidental raw
parser error response. Known business errors retain their original messages.

`CourseTvSnapshotService` and `createCourseTvSnapshotHandler(service,
authorizeInternal)` own POST `/internal/course/tv-snapshot`, exported as
`COURSE_TV_SNAPSHOT_PATH`. Authorization must be explicitly injected and is checked
before body parsing/SQL; no token/env defaults or allow fallback exist. Input is
`{date?,timeZone?,coursePackageId?,scheduleId?}`; output is
`{data:{schedules,courses,actions}}`. The whole read holds the course guard and uses
one PgExecutor. Daily mode defaults to Beijing today and filters the active package;
GLOBAL permits cross-package course content but does not mix explicitly owned
other-package schedules. Legacy unowned schedules use explicit links/owner/GLOBAL
membership. Missing active package returns empty arrays. By-ID mode intentionally
ignores date/active-package narrowing, matching the old GET-by-ID behavior; private
service authentication remains mandatory. Missing/deleted courses are omitted.

Only selected courses and their script-referenced action id/media are returned.
No global action dump or asset-service media lookup occurs. The TV owner performs
the final media resolution and bundle/checksum presentation. The underlying content
reader still loads whole-domain rows internally; bounded response selection is not
a claim of optimized SQL projection. The HTTP PG suite verifies authentication,
status/envelopes, scope precedence, rollback, browser errors, real missing-table
failure, TV selection and catalog/TV lock ordering with a local ephemeral server.
The identity and external venue ports in that suite are explicit test doubles;
the catalog/content/schedule business services use real PostgreSQL.

Public host registration, platform RPC deployment, package/venue deletion fencing,
outbox/MQTT effects, query capacity optimization and production cutover remain with
their owners and are not claimed complete here.
