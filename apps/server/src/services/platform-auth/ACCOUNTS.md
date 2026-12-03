# Platform accounts and venues

## Composition

- `PostgresAccountRepository(uow, venueProfile, protection, packageCatalog)`:
  list/get/create/upsert/update/delete accounts; list console/venue accounts;
  package/client grants; venue account creation, binding and unbinding; password
  reset and authenticated own-password change.
- `PostgresVenueRepository(uow, coachProfile, lifecycle)`:
  list/get/create/update/delete venue profiles.
- `PostgresVenueProfileAdapter`: SQL-only implementation for the browser and
  legacy auth adapters. Explicit venue ID takes precedence over namespace lookup.
- `PostgresPlatformLifecycleOutbox`: durable local venue lifecycle records in
  `platform_domain_events`; PostgresPlatformLifecycleDispatcher delivers to both
  authenticated coach/device receivers with durable per-recipient settlement.

Public repository calls require `{ accessToken, context? }`, not a caller-supplied
user ID or role. Each transaction checks the persisted session, absolute/access
expiry, exact browser context or legacy client, current client grants, and current
role. Administrative routes require stored role=superadmin. A historical admin
username is not an admin override after demotion. Self reads and own-password
change use the authenticated user's ID; password change also verifies the old
secret. All other account mutations require superadmin.

Administrative writes take a transaction advisory lock before authorization and
row locks. This serializes the low-volume account control plane, including last
admin and concurrent binding checks. The last superadmin cannot be deleted or
demoted. Roles are restricted to superadmin, venue, editor. No constructor seeds,
runs DDL, acquires a connection, or imports JSON storage.

Password, role, client grants, package grants, binding and unbinding changes revoke
all browser and Bearer sessions of the affected user in the same transaction.
Deletion cascades credentials/grants/sessions. Failed projection reads, writes or
event recording roll back local changes. Unknown storage errors reject and are
not translated into credential/permission denials. New account and venue DTOs
are explicit allowlists; protected preserved fields are never queried by them.

## Compatibility conflicts

Generic account DTOs omit `password`, `passwordPlain`, and `passwordDigest`.
The explicitly authorized legacy management decorator preserves user.password
for non-superadmin targets after rechecking the actor in SQL. Only the original
superadmin account/venue management routes use it; browser/internal identities
never do. Values come from encrypted credential envelopes, including create/reset;
digest-only imports do not acquire a fabricated password. See HTTP.md for the
retained display/copy risk and the separate reset-only UX follow-up.

Most legacy profile, normalization and binding DTO semantics are retained and
compared against the isolated JSON fixture. New intentional safety behavior:
session revocation on security changes, enforced actor roles, a role allowlist,
last-admin protection, and rejection of nonexistent new venue bindings.
Account deletion has no corresponding old admin-store method; it is new CRUD.
Username remains immutable under update (upsert uses it as the lookup key).
Empty client-grant lists retain the legacy default-to-both meaning, not deny-all.

## Domain ownership

`CoachVenueProfilePort.readVenuePackages` supplies coursePackageIds,
activeCoursePackageId and optional currentCoursePackageId. It is read-only and
may fail; the repository never writes the coach database or substitutes imported
legacy package data as a live projection. Venue create/update rejects these three
coach-owned payload fields with `COACH_OWNED_FIELD`. The coordinator must send
separate coach commands for package changes/default-package setup. A newly
created venue is not claimed to have a persisted default coach binding until the
coach domain actually handles it.

`CoursePackageCatalogPort.existingPackageIds` validates account package grants
against the owning catalog, preserving the old filtering/deduplication/order
behavior of setUserCoursePackages. Account package permissions remain in the
ordered platform `user_package_grants` relation, not the coach venue binding.

Deleting a venue atomically detaches platform accounts, revokes their sessions,
removes local grants, and records venue.deleted with its namespace. Unlike the
old monolith, it does not directly delete TV screens or write coach bindings.
The dispatcher delivers those effects after commit to real coach/device receivers.
Events remain delivered_at=NULL until BOTH durable receipt ACKs are confirmed. Global
schedules are not modified. Venue profile reads never return unknown preserved
fields; themeConfig is an explicit platform-owned field.

## DDL and import

Fresh targets use schema.sql. Existing first-generation PostgreSQL auth targets
apply migrations/002-platform-accounts.sql once; do not apply it after fresh DDL.
Existing account targets also require explicit migrations/003-platform-lifecycle.sql;
it refuses legacy event rows that lack reconstructable payload/revision evidence.
The transactional migration adds typed user metadata, venues, one-venue-per-user
grants, and domain events. It widens encrypted preservation record IDs to text
for nonnumeric legacy venue IDs without changing existing ciphertext or AAD.
Existing passwords, sessions, ordered grants and IDs are not rewritten.

Import `{ users, authSessions, venues }` explicitly through the maintenance-role
`PostgresLegacySessionImporter`. Venue IDs (including strings), theme, timestamps,
and profile fields are preserved; unknown fields, original namespace spelling and
coach-owned fields are encrypted per field. Coach-owned fields are preserved for
recovery only, not written into live coach tables. Importing explicit venues also
creates local user_venue_grants and rejects dangling bindings atomically.

For older auth-only imports, import missing venues explicitly first, then run
`restoreAccountMetadata()` offline: it decrypts preserved userType/createTime into
new nullable columns and creates validated binding rows. Existing non-null typed
metadata is not overwritten. Missing referenced venues fail the transaction;
there is no implicit venue/account creation. Preservation records remain intact.
Do not run import/metadata restoration concurrently with live writers.

Grant runtime DML on business tables and USAGE/SELECT on their identity sequences.
Do not grant runtime access to platform_legacy_fields or DDL. Maintenance requires
preservation-table DML and sequence UPDATE for explicit ID synchronization.

## Verification

`tests/platform-accounts.postgres.test.ts` requires the same explicit PG17 test env
and TEST_ALLOW_CREATE=1 as the auth suite, and fails rather than skips when absent.
It uses random non-admin runtime and maintenance roles, compares isolated legacy
fixtures, exercises SQL profiles, authorization, rollback, concurrent writes and
revocation, reconnection, encrypted import and the original-schema upgrade. Its
own random databases and roles are removed in finally; shared instances and
production are never stopped or changed.
