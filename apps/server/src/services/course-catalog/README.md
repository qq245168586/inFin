# Course package repository

This is an independent PostgreSQL 17 repository, not a production cutover. It does not
import the JSON store or change StoreGateway. HTTP handlers are explicit factories,
not automatically registered by importing the module. Apply
`001-course-packages.sql` explicitly to an empty course-service schema using a
migration account; startup must never apply it. Runtime needs CRUD and identity
sequence USAGE/SELECT privileges; the explicit restore path also needs sequence
UPDATE for setval. The transaction port matches `data/postgres`'s PgUnitOfWork.
This unshipped DDL replaces the earlier draft; existing rehearsal databases must
be rebuilt, not assumed to have the new columns or a compatible sequence.

## Storage and behavior

- Known scalar fields use relational columns. Nullable legacy strings (including
  timestamps) are not reformatted. `absent_fields` distinguishes missing keys from
  null; `extensions` contains only unknown JSON fields. `course_ids_null` preserves
  null versus an empty relation. `insertRecord` is the explicit restore API; it
  rejects collisions rather than overwriting IDs. Invalid integer IDs fail loudly.
- `course_package_links` preserves explicit order and even raw duplicate entries.
  There is no foreign key to courses: historical/dangling references are retained.
  The public serializer deduplicates, as JSON does. Ownership via a course's own
  package ID is a separate relationship, not synthesized into these links.
- `save` ignores caller-supplied courseIds, preserves existing explicit links,
  keeps createTime, and refreshes updateTime. A non-existing payload ID creates a
  new auto-allocated ID rather than using the supplied ID, matching legacy intent.
  PostgreSQL identity and INSERT RETURNING allocate IDs; IDs can have gaps and are not reused after
  tombstoning. The old JSON max+1 allocator could reuse the last deleted ID.
  Explicit imports advance the identity sequence under the same allocator lock
  as new records. Sequence changes are not transactional; rollback may leave gaps
  but never rewinds the sequence. All writers must use this repository protocol.
- `insertRecord(record, sourceOrdinal)` accepts the zero-based source array index.
  Out-of-order restore calls must supply it. Sequential calls may omit it to append.
  A locked allocator row assigns append positions; a unique constraint rejects
  duplicates. Updates preserve position and tombstones retain it. List reads first
  restore ordinal order, then call the original `sortByNewest` comparator, including
  its updateTime/createTime/epoch fallback and invalid-date NaN behavior. Do not
  replace this with a SQL timestamp cast/order or sort serialized timestamps.
- A blank name becomes the default package name. The old post-normalization
  "name required" branch is effectively unreachable. Unknown access scopes map
  to PACKAGE_ONLY, not GLOBAL. courseCount counts explicit deduplicated links,
  not all courses owned by the package.
- Delete rejects default packages, then venue bindings, then any schedule
  (including past schedules). Courses alone do NOT block legacy deletion.
  It tombstones the package and keeps its links. It neither deletes courses nor
  rewrites user grants, active venue state, or cross-schema rows.
- Reads lock parent rows in a transaction before reading ordered links. Updates
  read and merge under the same lock, so two writes do not overwrite stale state.
  Any failure rejects the transaction callback; the injected UoW rolls back.

## Required integration work

`CoursePackageReferences.withDeletionGuard` is mandatory. Its implementation must
fence creation of venue/schedule references through commit, and reject dependency
failures. A one-shot remote read or stale projection does not implement this
contract. The tests supply controlled references; a production cross-service
fencing protocol and adapters are NOT implemented here. Lock ordering between
the reference guard and future course/schedule writers must be agreed before use.

`scope.ts` implements read-only legacy rules over a copied snapshot: valid user
grants, explicit requested scope, GLOBAL, course owner IDs and explicit links.
An unbound GLOBAL package cannot grant access. A granted GLOBAL package without
an explicit request exposes all existing course IDs but does not expand the
package menu. Explicit PACKAGE_ONLY restricts even superadmins. Unknown access
scope remains PACKAGE_ONLY. Dangling explicit course IDs are preserved for a
PACKAGE_ONLY package; GLOBAL allows only currently existing courses.

`application.ts` exposes admin `list/get/save/delete` separately from `listForUser`
and `readScope`. Every API requires a trusted actor and an injected authorizer;
there is no default authorization or reference guard. The admin operations are
not grant-filtered automatically: the authorizer must enforce the existing admin
route/client policy. Read scope obtains package and course-owner projections
through one transaction. The injected course reader must stay inside this course
domain and obey parent-lock ordering with writers. No cross-schema query is used.
The pure scope's null-user unrestricted behavior is retained for compatibility,
but the application boundary rejects a missing actor/user. Do not deserialize a
client-supplied role or legacy superadmin username as trusted identity.

The restore API preserves JSON-shaped data, but unsupported scalar types and
non-positive/fractional/unsafe IDs are rejected for explicit migration review.
The legacy numeric coercion admitted fractional IDs. The repository intentionally
validates IDs more strictly than HTTP compatibility
helpers; gateway handling for invalid IDs remains a separate integration step.
No real snapshot restoration, full authorization flow, endpoint cutover, or
production deployment is claimed by these tests.

## Public HTTP

`createCourseCatalogHttpHandler(application, identity)` returns
`(request, response, url) => Promise<boolean>` for GET/POST
`/api/admin/course-packages` and PATCH/DELETE `/api/admin/course-packages/:id`.
Unowned routes/methods return false without consuming bodies or authenticating.
The injected `IdentityPort` is required by the shared owner authentication helper;
superadmin checks preserve the existing role/privileged-name policy. Application
authorization remains independently required. List/create/patch return `{data}`
with 200/201/200. Missing patch is 404; blocked/missing deletion is 409 with the
original `{ok:false,message}`; successful deletion is 200 `{ok:true}`.
Business validation is 400. Infrastructure failures propagate to the common host
503 boundary without leaking SQL/RPC details or clearing browser cookies.

`createCourseCatalogMetadataPort(repository)` supplies the separate optional-auth
legacy read `listCoursePackagesForUser(user|null)` for the content metadata owner.
It uses real SQL and the existing grant rules, not the administrative actor API.
`readCoursePackageScope(tx,id)` is a same-transaction TV scope helper: callers take
the course guard first, then it takes the catalog allocator and package rows in
source order before the content reader. Do not take an arbitrary package row ahead
of this lock order.

The venue reference fence remains an explicit dependency. HTTP tests use a named
test venue fence and real PG schedule/course references; they do not implement or
claim a production cross-service venue-deletion protocol.

## Verification

From apps/server:

```sh
INFINI_POSTGRES_HOST=/path/to/isolated/socket-directory \
INFINI_POSTGRES_PORT=5432 INFINI_POSTGRES_USER=test_admin \
INFINI_POSTGRES_PASSWORD=test_password INFINI_POSTGRES_DATABASE=postgres \
INFINI_POSTGRES_TEST_ALLOW_CREATE=1 pnpm exec vitest run tests/course-catalog*.test.ts
```

The opt-in SQL suite creates a random `infini_rehearsal_*` database and a random
least-privilege runtime account using an explicitly configured test administrator.
DDL is executed only by that administrator. It cleans both in finally. HOST may
be a Unix socket directory or CI loopback TCP (127.0.0.1/::1). There is no fixed
temporary-directory check. With HOST present, missing port/user/password/creation
opt-in is a failure, not a skip. CI=true or any partially configured PostgreSQL
test environment also forces the suite to run and fail on missing parameters.
Only unconfigured, non-CI unit development skips it. Final verification must supply the environment
and report the real SQL suite as passed, never count a skip as PG coverage.

The scope oracle test reuses `createMockDatabaseState`, the fixture underlying
course-web/admin-web/coach-web client contracts, and directly compares the original
JSON core functions for baseline, GLOBAL and unknown-scope variants. It does not
claim HTTP/session parity, venue binding/active package behavior, resource-write
authorization, schedule scope, or the other clients' complete end-to-end contracts.
# Owner Composition And Durable Venue References

`createCourseOwner(ctx)` in `owner.ts` composes catalog, content, metadata/editor,
schedules and the private TV snapshot with the same course PostgreSQL UoW and
injected platform IdentityPort. It performs readiness reads, never DDL. The host
owns UoW shutdown. Install `002-course-package-references.sql` explicitly after
catalog 001; content 001 and schedules 001 are also required. Missing reference
storage fails readiness and deletion closed.

The production composition uses `DurableCoursePackageReferences`, not an empty
reference callback or a remote coach GET. Deletion holds the course schedule guard
and package row lock, reads actual historical schedule references plus durable
venue references, and commits the tombstone in that same transaction. Course
ownership alone still does not prevent deletion, matching the JSON contract.

Private POST endpoints, all requiring the configured internal credential:

- `/internal/course/package-references/reserve`
- `/internal/course/package-references/confirm`
- `/internal/course/package-references/release`

Input is `{packageId:number, ownerId:string, operationId:string}`; release also
requires `reason: "bind_rolled_back" | "unbind_committed"`. Success is HTTP 200
`{data:{packageId,ownerId,operationId,state}}`, business conflict 409, malformed
input 400, unknown dependency/commit outcome 503. Owner and operation IDs are
1-200 ASCII characters from letters/digits/colon/dot/underscore/slash/hyphen,
starting with a letter or digit. Use a durable, globally namespaced owner such
as `coach:venue:17` and a new operation ID for each binding incarnation.

Reserve before attempting the coach local commit. Both reserved and confirmed
rows prevent deletion. Confirm after known successful commit; an absent reserve
cannot be confirmed. Only a definitely rolled-back bind may release with
`bind_rolled_back`. An unbind must commit locally before a durable outbox releases
its exact old operation with `unbind_committed`. Unknown commit outcomes must
retain the reservation for reconciliation. There is no timeout or automatic
expiry. Retries are idempotent; released operation keys remain tombstones and
cannot be reserved again, including release-before-reserve delivery. Never
release every operation for an owner: a delayed old release must not remove a
newer binding's protection. Internal callers are trusted to attest the definitive
local outcome; this service cannot independently prove a remote rollback.

Remaining integration gates: coach reservation/outbox wiring and reconciliation,
backfill of every existing venue binding before enabling package deletion,
cross-service rollout fencing, and explicit asset thumbnail transport. The
content handler currently fails thumbnail requests with 503 when transport is
absent; the gateway's asset-owned thumbnail route uses the authorized action RPC
below. This composition is not a production rollout or a claim of complete
cross-owner workflows.

## Internal Owner Reads

`COURSE_READ_RPC` is exported from `index.ts`. All are POST-only, credential
protected before parsing/querying, and return HTTP 200 `{data: ...}` (including
`null` for absent/invisible data). Invalid input is 400; dependency failure is 503,
never a JSON or empty-data fallback.

- `/internal/course/package`: `{coursePackageId}` -> serialized active package or null.
- `/internal/course/packages/existing`: `{ids}` -> `{ids}`; deduplicated, requested order,
  no tombstones; maximum 4096 IDs, bound SQL parameters.
- `/internal/course/coach-schedule`: `{scheduleId,coursePackageId}` ->
  `{scheduleId:string,courseId,courseName,coursePackageId,duration,estimatedDurationMs,
  scheduledStartAtMs,contentChecksum,bundleChecksum}` or null. Active package,
  schedule and course visibility are checked under the course guard in one
  transaction. GLOBAL does not override explicitly owned schedules. Legacy
  unowned schedules require membership through package links/course ownership or
  GLOBAL; their response scope is the requested package without changing the
  old bundle's hashed fields.
- `/internal/course/coach-plan`: `{venueId,coursePackageId,courseId}` -> `{name,plan}`
  or null. Same-transaction active-package/course check; plan is the serialized
  `script.plan` (empty sections fallback), preserving its order. Coach owns venue
  authorization and revision validation; course never calls back to coach/platform.
- `/internal/course/action-for-thumbnail`: `{actionId,actor,coursePackageId?}` ->
  `{id,updateTime,media}` or null. Requires an explicit actor supplied by the
  authenticated asset service; uses contentRepo.getVisibleAction for the existing
  grants/request-scope/GLOBAL rules, never the unscoped getActionById.

Schedule hashes reuse tv-api's exact `buildScheduleBundle`. Duration uses the
shared script summary and original ready-duration rules. Only referenced media
URLs are queried through asset RPC `/internal/asset/media-by-urls`, after the
course transaction has ended. `createCourseOwner` therefore requires a configured
asset RPC origin; no media credentials/filesystem paths or asset SQL in course.
Readiness remains owner-local to avoid recursive peer-health checks. Ops installs
`/internal/course/ops/database-status` for a real local PostgreSQL size read.

The true-PG owner test runs separate course/asset databases and real HTTP servers,
compares checksums/plan/duration with an isolated old JSON golden, exercises
thumbnail permission boundaries, and verifies asset outage returns 503.

