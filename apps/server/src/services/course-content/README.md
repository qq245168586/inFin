# PostgreSQL Course Content

This is a course-domain repository with composable owner HTTP handlers, not an
activated production service or cutover. Runtime modules never import JSON core, load db.json, seed
accounts, or run DDL. The old implementation is imported only by isolated tests.

## Interface

```ts
import { CourseContentRepository, readCourseScope } from './course-content/index.js';

const content = new CourseContentRepository(uow, undefined, clock);
const actions = await content.listActions(user, { coursePackageId });
const course = await content.saveCourse(payload, user, { coursePackageId });
const snapshot = await catalog.readScopeSnapshot(readCourseScope);
```

`uow` is the existing PostgreSQL transaction/query port for the SAME course
database used by catalog and schedules, never a separate content database. All
public operations return promises. Ordinary methods own a UoW transaction;
saveCourseInTransaction(tx, ...) and deleteCourseInTransaction(tx, ...) explicitly
participate in an existing transaction without opening another. `clock` is an
optional function returning an ISO timestamp.

Legacy names and DTO rules are retained:

- listActionTypes / addActionType, listLessonTypes / addLessonType.
- listActions / getActionById / saveAction / deleteAction.
- listCourses / listCourseSummaries / getCourseById / saveCourse / deleteCourse /
  listCourseOptions.
- listTemplates / getTemplateById / saveTemplate / deleteTemplate, with warmup,
  cooldown, training and whole-course variants.

Domain-only additions saveActionType/saveLessonType and deleteActionType/
deleteLessonType complete type CRUD. Renaming into an overlapping same-name type
retains the existing target ID, unions package links, remaps dependent IDs in
order and tombstones the source. Deleting a referenced type is refused. These
methods are not new HTTP routes. Legacy add still returns an overlapping existing
type without silently rewriting historical duplicates or other package scopes.

Public HTTP authenticates through an explicitly injected IdentityPort. As in the legacy internal
API, null user means a trusted unscoped caller for actions/courses/types; template
operations require a user. getActionById/getCourseById have no user argument and
must not be exposed as an authorization bypass. Ownership fields use the current
actor on save, exactly as before; authorship is not a newly invented ACL.

## Owner HTTP And Metadata

```ts
const metadata = createCourseMetadataService(content,
  createCourseCatalogMetadataPort(catalogRepository, clock), scheduleService);
const handler = createCourseContentHttpHandler(content, identity, { metadata, media });
// handler(request, response, url): Promise<boolean>
```

The handler owns the legacy GET/POST action-types and lesson-types, and
GET/POST/GET-by-ID/PUT/DELETE actions, courses and templates. It also owns course
options and GET/HEAD action thumbnails. Metadata is optional composition:
createCourseMetadataHttpHandler(metadata, identity) can instead be registered
separately for GET /api/meta and /api/editor/bootstrap. Unmatched routes/methods
return false before authentication or reading the request body. No import,
unscoped detail or internal TV route is registered here.

Authentication uses service-runtime.authenticateOwnerRequest, preserving selected
browser cookie/session/CSRF semantics and the legacy optional-auth read/template
routes. No identity fallback is constructed. JSON write bodies must be objects,
are bounded at 16 MiB, and are read only after authentication. Pure rule failures
are ContentValidationError with legacy 400 messages. SQL, transaction and identity
failures propagate to createOwnerServer's sanitized 503 handling; they do not
clear cookies, become an empty result, or retry a write.

ContentMediaPort.sendActionThumbnail(request,response,authorizedAction) receives
only a visible action. It must implement successful file/HEAD/range responses and
the legacy 404 `message` for an unavailable thumbnail. Missing action/video is
rejected before this port. Missing/failed media ports return the legacy sanitized
thumbnail 503 response. This directory does not implement asset bytes or ffmpeg.

Metadata ports are CatalogMetadataPort.listCoursePackagesForUser(user) and
SchedulesMetadataPort.listSchedulesByScope(scope,{user,coursePackageId}). Use the
real catalog read adapter and real schedules service in the SAME course DB.
readEditorContent runs content DTOs and visibility in one guarded transaction:
summary by default, full for all visible courses, or mixed with only an authorized
requested course expanded. Disabled include flags retain empty arrays/group DTOs.
There is no partial success on a required dependency failure. Catalog and schedule
port calls are sequential independent reads; the complete aggregate is not a
single cross-port point-in-time snapshot. Do not wrap these transaction-owning
ports inside another UoW.

## Trusted TV Read

readTvContentInTransaction(tx, courseIds) returns `{courses, actions}`. Courses
use the existing full serializer in source order; duplicate IDs are deduplicated,
missing IDs are ignored. Actions contain only id/media and only those referenced
by selected course scripts. The caller owns the SAME course database transaction
and shared course guard. There is no nested UoW or public handler. Hilbert's
CourseTvSnapshotService selects schedules under that guard and calls this reader;
only the credential-protected internal owner endpoint may expose the result.

TV reads now select only requested live course IDs and their current script
revisions, plus ordered lesson-type edges with the SAME ID predicate. The shared
lossless decoder retains extensions, field order, null/missing semantics and script
text property order. Only the first referenced lesson-type name and referenced
actions' id/name/media columns are queried; templates, package links, allocator
rows and unrelated scripts are not loaded. Legacy warmup/screen/cooldown shapes
are inspected for IDs without preliminary conversion, which would consume the
shared engine's generated IDs. Serialization is performed once per selected course
through the existing rules. The shared course guard still protects these reads.

A real PG regression includes 200 unrelated 32-KiB scripts and one malformed
unrelated document; query capture proves none reaches the TV serializer. Persisted
script bundles match the original JSON TV implementation byte-for-byte, including
unknown-field order and checksums. Legacy courses without stored scripts retain
the shared engine's existing generated-ID behavior; this change does not invent
stable IDs for that legacy format. Bundle hashing, resource retrieval and resource
consistency still belong to the TV/asset owners.

## Deletion Fence

The previous outer withCourseDeletionGuard callback has been removed. By default
the repository uses postgresCourseScheduleReferences.readSchedules(tx, courseId)
to query the real course_schedules table using the transaction's own client. An
injected CourseScheduleReferences must use that same tx, never open another UoW.
The shared course_schedule_guard row is acquired before any catalog/content lock
and held until commit. Today/future/undated or invalid-date schedules block
deletion; older references survive via a tombstoned course. Missing migrations or
reference-query failures fail closed; there is no empty-reference fallback.

readScheduleContentSnapshot(tx, clock?) returns source-ordered packages with their
ordered courseIds, and serialized course basics: id/coursePackageId/name/version/
description/topic/rotationType/stationRules. It matches ScheduleCourseContentPort,
does no cross-database queries and never opens a UoW. It now reads package columns
and links, lightweight course IDs/owners, and a course-basics projection. Modern
scripts return only metadata/rule aliases, pod screen rules and group IDs/counts;
video cards, sections, plans and unknown script documents are not transported.
No actions, templates or content allocator rows are read for modern courses.
The existing pure serializer computes basics without computing unused durations.

A composed writer must call lockCourseScheduleDomain(tx, 'write') before any
other course-domain locks or snapshot reads. Do not first acquire FOR SHARE and
then upgrade to a write lock. Do not call the full schedule snapshot from inside
catalog.readScopeSnapshot, which has already taken package locks; the existing
readCourseScope helper remains the appropriate minimal callback there.

Action deletion checks all active course scripts, not just the caller's package.
Type deletion checks active dependent actions/courses/templates. Database rows
and historical links are retained rather than cascaded away.

## Storage And Import

Apply course-catalog/001-course-packages.sql, course-content/001-course-content.sql
and course-schedules/001-course-schedules.sql in ONE database/schema using a
separate migration role. Runtime now requires all three migrations, including
the shared schedule guard. Runtime needs DML/SELECT only; no DDL privileges.

- Separate actions, action_types, lesson_types, courses and templates tables have
  explicit scalar columns. Package links, type links and action tags have their
  own ordered relation tables. Target package/type foreign keys reject missing
  restored targets. Duplicate historical edges retain their original positions.
- Course script revisions are immutable serialized TEXT plus SHA-256; updates
  append only when the serialized script changes. Metadata/summary/media and
  template documents are separate fields, not an entire database JSON blob.
- Unknown fields use per-entity extensions_text; field_order and null_arrays
  retain missing versus null, original object key order and relation order.
  Scripts use TEXT, not JSONB, to preserve JSON.stringify field order. This does
  not preserve source-file whitespace or JSON numeric spelling.
- The trusted import/export APIs are insertRecord(entity, record, sourceOrdinal?),
  importRecords(entity, records, sourceOrdinals?) and getRecord(entity, id).
  Import packages, types, actions, courses, then templates. All records in one
  importRecords call commit or roll back together. IDs must be positive safe
  integers; unsupported data fails instead of being coerced silently.
- Import does not normalize, regenerate scripts, merge IDs or rewrite package
  course lists. Duplicate IDs/ordinals and unresolved target foreign keys reject
  the batch. This is not an idempotent migration/checkpoint tool; a migration
  orchestrator must provide its own source audit, ledger and reconciliation.
- Unknown imported fields survive subsequent normalized saves. Known fields and
  public DTOs still follow legacy normalization. Read-time serialization never
  writes back to the imported row. Newly allocated IDs do not reuse tombstones.

Course save changes the course, script revision, ordered lesson-type links,
package course lists and inferred action course tags in one database transaction.
GLOBAL access is granted only by the existing scope rules and does not move
existing resources into the GLOBAL package. Name/version conflict checks retain
the legacy JavaScript normalization and cross-package scope, not database collation.

## Concurrency And Limits

Every operation locks course_schedule_guard FIRST (FOR SHARE on reads, FOR UPDATE
on writes/imports). Writes then lock the catalog allocator, content allocators in
entity order, then current package rows. Selective course reads instead take SHARE
locks on the catalog allocator and package rows in source order; they do not lock
content allocation counters. Content records are reconstructed into a
detached transaction-local snapshot for the copied legacy rules; only changed
entities/relationships are written back. No in-memory snapshot is authoritative
between requests. This keeps concurrent CRUD/type merges and multi-table writes
correct across processes, and coordinates with the existing catalog repository.

Ordinary course lists/details first apply the unchanged CoursePackageScope rules
to package grants and ID/owner columns, before selecting document rows and ordered
type links by allowed IDs. listCourseOptions additionally intersects the requested
package set, preserving its legacy difference from null-user listCourses. GLOBAL
access widens the read without changing stored owners. Full detail/TV paths keep
the lossless TEXT decoder and property order; no projected record is ever saved.

listCourseSummaries uses a SQL projection of section durations, pod timings and
group screen/card presence, then the shared summary engine. It does not trust
stored summary_text, discard SWITCH semantics or reimplement duration math in SQL.
Course options use the smaller basics projection. Topic fallback queries only the
first referenced lesson-type ID/name; old no-script conversion queries only
referenced action ID/name, never their media documents.

Editor bootstrap uses the same scoped course reader: summary by default, selected
full ID for mixed mode, or all visible full courses when explicitly requested.
Disabled action/template flags now avoid those table reads. Included actions,
types and templates still use full entity reads followed by existing rule filters.
All editor content remains on one guarded transaction and the save path is unchanged.

Performance boundaries remain explicit: the SQL projection must still read/parse
each selected TEXT script inside PostgreSQL; this is a transport/application heap
reduction, not a materialized or indexed duration read model. Schedule port callers
currently request ALL course basics and packages, and the scope pass still scans
lightweight course IDs/owners. Legacy no-script/root-training shapes and TEXT JSON
with escaped NUL/surrogates fall back to lossless reads for only those course IDs.
Mutation snapshots and other standalone entity readers still load full content.
The domain guard continues to serialize writes; this is not yet a high-throughput
or paginated repository. Capacity/latency measurements, schedule caller ID selection
and more granular locking/projections remain deployment gates, not completed work.
Other writers must follow the same locks; ad-hoc SQL is outside this contract.

## Verification And Remaining Integration

legacy-rules.ts copies only the required core/content-store functions, with a
typed public boundary and checked local symbols; heterogeneous legacy JSON fields
remain dynamically typed. Existing course-catalog scope, record-order and shared
script conversion/validation/summary functions are reused. Fixture golden tests
compare the original isolated JSON implementation against both the copied rules
and real PostgreSQL DTO/scope results. Importing the runtime entry is separately
tested not to create a JSON database or backups.

The real tests use the group's explicit INFINI_POSTGRES_* configuration and
TEST_ALLOW_CREATE=1, fail closed in CI, create random rehearsal databases and
non-admin roles, and clean them in finally. They cover CRUD, all template kinds,
scopes, type reference merges, unknown fields/order, FK failures, concurrent IDs,
rollback after intermediate writes and client-pool reopen/readback. Joint tests
install all three DDL sets in one database, compare saveCourse's complete related
changes to the original golden, check database/client identity in composed
transactions, and exercise both deletion-first and scheduling-first races.

HTTP tests start an ephemeral loopback owner server over a real low-privilege PG
repository with real catalog/schedules metadata adapters. They compare complete
metadata/editor DTOs to isolated original JSON fixtures (including mixed full-ID
and unauthorized scopes), and exercise CRUD, GLOBAL ownership, authorship,
cookie/session/CSRF states, dependency failures, rollback and media authorization.
Identity and thumbnail bytes are injected test ports, not a claim of full remote
identity or real-media E2E. The separate TV reader test checks caller-client
identity and reference-limited output. Production host/RemoteIdentityPort wiring
and whole-client E2E remain the host agent's integration work.

Still required outside this directory: gateway/service wiring, ensuring every
additional course-domain writer follows the shared guard protocol (including
catalog operations that combine schedule reference checks), migration ledger/full
production snapshot reconciliation, publication/outbox integration where needed, whole-client
E2E and capacity checks. No production data, deployment, package files or commits
were changed by this implementation.
