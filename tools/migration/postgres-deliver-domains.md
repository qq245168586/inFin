# Persistent PostgreSQL domain delivery

`executeDomainDelivery(options, dependencies?)` exports the five schemas produced
by `postgres-persist.mjs` into five new permanent PostgreSQL 17 databases:
`platform`, `course`, `coach`, `device`, and `asset`. It does not switch any API,
start services, modify source JSON/media/backups, or delete any database or role.
There is deliberately no automatic command-line entry point.

## Inputs

- `allowCreate: true`: explicit authorization for new local targets only.
- `admin`: explicit `{host, port, user, password, database: 'postgres'}`.
- `source`: the persistent import connection, with an `infini_import_*` random
  database name. Both connections accept only loopback IPs or normalized absolute
  Unix socket directories; remote hosts, connection strings and extra PG options
  are rejected. Local tunnels still require operator review: loopback alone does
  not prove that a server is non-production.
- `targets`: exactly `{platform: 'import_platform', course: 'import_course',
  coach: 'import_coach', device: 'import_device', asset: 'import_asset'}`.
- `snapshot`, `expectedSourceSha256`, `historicalCourses` (default `[]`), `cutoff`,
  optional `exceptionManifest` and `historyPolicy`: the original import evidence.
  The same manifest audit and parsed-JSON digest checks are reused.
- `key`: 32-byte `Uint8Array`; `keyId`: original preservation key identifier.
- `artifactDirectory`: existing, canonical absolute, owner-controlled `0700`
  directory, without symlink ancestors. Use a fresh private directory per run.
- Optional trusted `pgDump` / `pgRestore` binary paths (defaults `pg_dump` /
  `pg_restore`); both binaries and servers must report PostgreSQL 17.

Call the exported function from a reviewed server-local runner. Input snapshots
are passed in memory, not rewritten. Never commit credentials or artifact paths
containing sensitive evidence. The administrator must be able to create roles
and databases and `SET ROLE` to the newly created DDL owners; a restricted admin
without that capability fails closed and leaves recoverable artifacts.

## Guarantees and Limits

Before the first database mutation, all five randomly named databases, runtime
accounts, passwords, DDL owners and the preservation key are recorded in
`credentials.json` (`0600`). Files are exclusively created without following
symlinks, then fsynced; the directory is fsynced as well. The receipt is also
durable before DDL. Atomic receipt updates retain the previous receipt if an
update fails. A lock file prevents reuse or concurrent execution of one directory.

The source connection and `pg_dump` use read-only transactions. All five custom
archives use one exported repeatable-read snapshot, held open until all dumps
finish. Source import receipts must agree on the original digest, committed
state and historical evidence digest. The persistent import must remain offline
and immutable during delivery: MVCC snapshots do not freeze sequence counters or
prevent concurrent source DDL by other sessions. The executor never changes the
source's server-wide settings, ACLs, schemas or data.

Each new database starts with connections disabled, revokes PUBLIC database
permissions, and has a separate `NOLOGIN` DDL owner. Its runtime login has no
owner membership, superuser, database/role creation, replication or RLS bypass
rights. Runtime grants are CONNECT, schema USAGE, table SELECT/INSERT/UPDATE/DELETE,
and sequence USAGE/SELECT, without TRUNCATE, DDL or grant options. Future schema
migrations must explicitly grant any new runtime permissions.

Restore runs as the DDL owner, with no source ownership/ACLs and in one transaction.
The empty template `public` schema is retained as `delivery_empty_public`; the
restored domain schema is renamed to `public`. There are no DROP statements.
PUBLIC table, sequence and function privileges are revoked. Each domain gets a
fresh connection using its runtime login; privilege checks precede
`verifyOwnerSnapshot`, which compares all original fields and historical evidence
using the original preservation key. A false or incomplete verifier result fails.
The target verifier is SELECT-only but takes `SELECT FOR SHARE` locks, so its
transaction cannot use PostgreSQL READ ONLY mode. Source connections and dumps
remain strictly read-only; no existing source database is used for target checks.

Receipt states distinguish attempted creation from acknowledged creation, so a
network timeout is not mistaken for an absent database. Failures are sanitized:
raw driver errors, SQL, row contents and subprocess stderr are not logged. Every
new database, role, dump, credentials file and receipt is retained on failure.
No automatic retry, compensation, DROP, role removal, or cutover occurs. Inspect
the recorded phase and actual cluster state before any separately authorized
manual recovery. Do not retry the same artifact directory.

Success means database delivery and full-field readback only. `runtimeReady` and
`productionEligible` remain false. Media byte integrity, backup restoration,
application/API acceptance, runtime configuration and production authorization
remain separate gates. This module does not claim that all APIs have switched.

## Isolated Tests

```sh
node --test tools/migration/postgres-deliver-domains.test.mjs
```

The default tests inject `createClient`, `pgCommand` and `verifyOwnerSnapshot`; they only write
synthetic private temporary files and never open database or network connections.
They cover read-only source SQL, a shared dump snapshot, permissions, durable
credential ordering, random independent targets, failure retention, redaction,
collision rejection, verifier failure and unsafe inputs.

## Real PG17 Integration

The opt-in test uses only synthetic records across all fourteen source collections.
It creates a fresh persistent stage with `executePersistentImport`, calls the
delivery executor without mocks, then calls the real `verifyOwnerSnapshot` again
for each domain and asserts its exact `{owner, sourceSha256, fullFieldReadback}`
return contract. It checks actual schema/table/sequence ownership, NOLOGIN login
rejection, PUBLIC ACL removal, forbidden DDL/TRUNCATE/SET ROLE, permitted inserts
(rolled back), denied cross-domain connections, and private nonempty dumps.
Source row/sequence fingerprints, owners and ACLs must be unchanged afterward.
No media files or existing JSON/backups are read or modified.

The standard `verify-postgres.sh` variables enable the real test without any
domain-specific setup: `INFINI_POSTGRES_TEST_ALLOW_CREATE=1` plus explicit
`INFINI_POSTGRES_HOST`, `INFINI_POSTGRES_PORT`, `INFINI_POSTGRES_USER` and
`INFINI_POSTGRES_PASSWORD` (empty is permitted). Only loopback IPs or normalized
absolute local socket paths are accepted. These must identify an isolated test
cluster, never a production endpoint or tunnel. Binary paths reuse
`INFINI_PG_DUMP_PATH` / `INFINI_PG_RESTORE_PATH`, defaulting to PATH binaries.

The test creates a private retained `mkdtemp` directory under the canonical
temporary root, or the existing `INFINI_POSTGRES_PERSIST_TEST_ARTIFACT_ROOT` when
provided. It never initializes, starts, stops or deletes a cluster or any database.
For example, with PG17 binaries on PATH:

```sh
env INFINI_POSTGRES_TEST_ALLOW_CREATE=1 \
  INFINI_POSTGRES_HOST=/private/tmp/infini-postgres-e2e.dfAEvo \
  INFINI_POSTGRES_PORT=55437 INFINI_POSTGRES_USER=postgres \
  INFINI_POSTGRES_PASSWORD='' \
  node --test tools/migration/postgres-deliver-domains.test.mjs
```

Stage/delivery directories are printed as test diagnostics and retained, including
on failure. Each run uses new random databases; no cleanup or shutdown occurs.
The old `INFINI_DOMAIN_PG_TEST_ALLOW_CREATE` / `SOCKET` / `DATA` / `ARTIFACT_ROOT`
options remain supported; standard gate configuration takes precedence. An explicit
legacy DATA path is checked against `SHOW data_directory`. No skips occur when
either create flag is enabled; invalid configuration fails instead.
