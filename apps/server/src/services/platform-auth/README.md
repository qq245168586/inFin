# Platform authentication / PostgreSQL 17

Implements browser sessions, legacy console Bearer login/rotation/identity,
account/venue repositories, and explicit account/session/venue import. See
`ACCOUNTS.md` for repository authorization, migration and cross-domain boundaries.
HTTP production composition, remote coach/device consumers, snapshot acquisition
and production cutover remain outside this module.

## Composition

Construct `PostgresBrowserSessionAdapter(uow, venueProfilePort)` and inject it
into the HTTP session handler. `PostgresConsoleAuthAdapter(uow, venueProfilePort,
protection)` implements the legacy login/refresh/user-info methods. Both use a
structural subset of `PgUnitOfWork`: `query<T>` returns `pg.QueryResult<T>`.
The venue port must use SQL/service-owned data, never a JSON-store fallback.
Match an explicit venue ID first, otherwise normalized namespace. Return null for
missing venues and reject on storage failure. No constructor runs SQL or seeds.

After browser Cookie validation rewrites authorization to an internal Bearer,
downstream handlers must call `getUserByAccessToken(token, { browserClient })`
with the exact authenticated browser client. Missing context, a different browser
client, or a legacy client context rejects browser-internal tokens. Do not map
course/admin/ops into editor-web on this path. Legacy callers can omit context,
or use `{ client }` to enforce the normalized legacy client. Legacy tokens cannot
be used in browser context. Gateway wiring remains the HTTP owner's task.

Legacy login returns `{ user, token }`; refresh returns the original token DTO.
`client`, `clientType` and `client_type` payload aliases retain their priority.
Only trimmed/lowercased coach-web maps to coach-web; all other legacy names map
to editor-web. Rotation replaces only same-user/client Bearer sessions and never
browser sessions. Browser refresh keeps its internal access token stable.

Apply `schema.sql` explicitly using migration credentials, not runtime credentials.
Coordinate table ownership with other platform migrations before applying it to
an existing schema. This is fresh-schema DDL, not an in-place ALTER script for a
previous rehearsal. The former JSON course_package_ids column is represented by
ordered `user_package_grants` rows. No table contains a whole-database JSON blob.
Runtime needs DML and identity-sequence privileges, but no DDL or maintenance-table
access. Restrict `platform_legacy_fields` to an offline maintenance role.

## Import contract

Call `PostgresLegacySessionImporter(uow, protection).importSnapshot({ users,
authSessions })` explicitly with an offline target and no concurrent writers.
It inserts atomically, refuses collisions instead of overwriting, never seeds,
and rejects invalid references/types instead of silently dropping records.
IDs and passwordDigest are preserved; password hashes are not recomputed.
Existing users are not edited. Sequence synchronization runs after all inserts;
PostgreSQL sequence gaps after rollback are harmless, but import must not race
runtime writers. Re-running an already-imported snapshot fails on collisions.

`coursePackageIds` becomes a deduplicated ordered relation; the original list,
including duplicates and string IDs, is preserved separately. `allowedClients`
becomes ordered client grants with its original value also preserved.
Empty/missing grants retain the old both-clients fallback, NOT deny-all semantics.
Unknown user/session fields and transformed fields (role/client/kind/timestamps)
are preserved individually, not discarded or exposed through auth DTOs.

For existing browser and Bearer sessions, preserve `id`, `userId`, `browserClient`,
`browserId`, `browserTokenHash`, `accessToken`, `refreshToken`, and `tokenType`
in the corresponding snake_case columns. Convert create/expiry ISO timestamps
to epoch milliseconds without changing the instant. No raw Cookie token is
stored. Absent kind means legacy Bearer. Existing expired sessions are imported
unchanged, but cannot authenticate. Creation/expiry instants are never reset.

Provide `AesGcmProtectedFields(keyBytes, keyId)` with an externally managed 32-byte
key. AES-256-GCM envelopes bind entity, ID and field name as authenticated data;
moving ciphertext to another record/field fails authentication. Keep the key
outside the DB, source snapshot, repository and logs. `readPreservedFields` is an
explicit maintenance-only recovery API, not part of public authentication.
The old passwordPlain value has its own encrypted credential envelope. For exact
legacy compatibility, non-superadmin legacy user DTOs still contain `password`;
browser profiles never do. Do not log legacy DTOs. Removing this legacy exposure
requires a separate client-contract change, not silent migration data loss.

Authentication preserves the legacy trimmed plaintext-or-MD5 input behavior,
SHA-256 Cookie hashes, public browser IDs, and unrotated internal access tokens.
The existing HTTP layer owns the unchanged per-client Cookie names/attributes.
Leases are 12 hours with a 15-day absolute deadline and a 60-second refresh
write threshold. Legacy rotation issues a fresh 15-day refresh deadline, matching
the old behavior; browser absolute expiry never slides. Revoked/expired rows cannot refresh; expired rows may remain
for an explicit retention job rather than causing global cleanup during login.
SQL failures reject and must be mapped to infrastructure errors, never 401.

## Tests

From apps/server:

```sh
pnpm exec vitest run tests/platform-auth.unit.test.ts
pnpm exec vitest run tests/platform-auth.postgres.test.ts
```

The integration gate requires explicit `INFINI_POSTGRES_HOST`,
`INFINI_POSTGRES_PORT`, `INFINI_POSTGRES_USER`, `INFINI_POSTGRES_PASSWORD` (may be
empty for test trust auth), and `INFINI_POSTGRES_TEST_ALLOW_CREATE=1`.
`INFINI_POSTGRES_DATABASE` selects the administrative connection and defaults to
postgres only in the test harness. HOST supports local Unix sockets and CI TCP.
Missing configuration fails, never skips. The suite verifies server major version
17, creates random `infini_rehearsal_platform_*` databases and separate non-admin
runtime/maintenance roles with random passwords. Runtime cannot read preservation
fields or create tables. The suite closes connections and drops only its own
databases and roles in finally. It never stops a shared server.
Unit tests are not evidence that PostgreSQL SQL, locks or import rollback work;
the real-PG gate must pass separately with zero skips.
# Unbound legacy Bearer clients

Historical falsy session.client (missing/null/empty string/false/0) is imported as
SQL NULL, not editor-web. Truthy values retain old normalization: whitespace or
unknown strings bind editor-web; coach-web aliases bind coach-web. Original
absence/type/value remains protected for exact source readback. Browser client,
Cookie hashing and browser-context checks are unchanged.

An unbound legacy access token resolves only within current user client grants;
an explicit legacy context must be granted, and a browser context is never
accepted. With no legacy context the existing identity lookup remains available,
without inventing an editor binding. Repository actor checks use the same rule.
First successful refresh validates the requested legacy client, locks the user,
consumes the old session, and issues a bound token atomically. Concurrent refresh
requests cannot bind the same old credential to both clients. Failed grants or
SQL leave the old credential untouched. Existing bound tokens never gain this
unbound treatment and cannot refresh/authorize another client.

Consuming the old unbound token is deliberate single-use rotation: the old JSON
implementation could leave it reusable after a coach refresh. The fix preserves
first-client selection without retaining that replay loophole.

Fresh schema.sql includes nullable client with no implicit default. Existing
pre-004 targets require explicit migrations/004-legacy-unbound-client.sql, not
startup DDL. It leaves all existing bindings untouched. Already-coerced editor
rows cannot be safely inferred as unbound; for isolated rehearsal, re-import the
unchanged original capture into new empty targets instead of guessing corrections.

