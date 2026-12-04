# Persistent PostgreSQL Import Stage

`executePersistentImport(options)` in `postgres-persist.mjs` creates and retains
one new PostgreSQL 17 database containing five relational owner schemas. It is
an offline **persistent stage**, not five delivered runtime databases. There is
no cutover, service startup, resource copy, automatic retry, or automatic DROP.
The caller prepares the approved selected snapshot and verifies resources first.
This executor does not select, omit, rewrite, or approve source records.

## Frozen API

```js
import { randomBytes } from 'node:crypto';
import { executePersistentImport } from './postgres-persist.mjs';

const result = await executePersistentImport({
  snapshot,
  expectedSourceSha256, // SHA256(JSON.stringify(snapshot)), selected snapshot
  database: `infini_import_${randomBytes(12).toString('hex')}`,
  admin: {
    host: '/run/infini-pg-verify', port: 55439,
    user: 'infini_pg_verify', password: '', database: 'postgres'
  },
  artifactDirectory, // existing absolute normalized path, caller-owned 0700
  key,              // caller-provided 32-byte Uint8Array or Buffer
  keyId,            // nonempty preservation key identifier
  allowCreate: true,
  cutoff,           // explicit positive epoch milliseconds, not in the future
  historicalCourses: [], // optional; default []
  exceptionManifest,    // optional; passed unchanged to the existing importer
  historyPolicy         // optional; passed unchanged to the existing importer
});
```

The database name must be at most 63 characters and match
`^infini_import_(?:[a-z][a-z0-9_]{0,15}_)?[a-f0-9]{16,32}$`.
Admin configuration accepts exactly `host`, `port`, `user`, `password`,
`database`; explicit Unix sockets or literal loopback IPs only, maintenance
database `postgres` only. No ambient connection URL or remote host is accepted.
Empty admin password supports existing peer authentication. **The generated
owner must separately be able to authenticate with its stored password.**
An all-users peer-only socket will reject that owner; configure a narrowly
scoped SCRAM rule before invoking. The executor never edits HBA or changes it
to trust, and never uses admin credentials for schema/data import.

Successful return fields: `state: 'succeeded'`,
`delivery: 'persistent-five-schema-stage'`, `database`, `owner`, `targets`,
`credentialsPath`, `receiptPath`, `sourceSha256`, `fullFieldReadback: true`,
`runtimeReady: false`, `productionEligible: false`, `autoCutover: false`.
Targets are `import_platform`, `import_course`, `import_coach`,
`import_device`, and `import_asset`.

## Durability and Recovery

Before connecting, the executor exclusively writes and fsyncs:

- `persist.lock`: permanent one-run marker; reusing a directory is rejected.
- `credentials.json`: new owner connection/password, key ID and **keyBase64**,
  target schemas, source digest and maintenance endpoint (no admin password).
- `receipt.json`: exact target/owner, phase, creation states, source counts,
  commit/readback state and explicit outstanding runtime gates.

All three files are mode `0600` in the caller's `0700` directory. Symlink path
components and pre-existing credential/receipt files are rejected. Receipt
updates use a new fsynced file and atomic rename, followed by directory fsync.
Back up this private directory securely: the key is required to decrypt
preserved source fields. Do not publish it in a bundle, repository, or logs.

The new random-password owner is NOSUPERUSER, NOCREATEDB, NOCREATEROLE,
NOINHERIT, NOREPLICATION, NOBYPASSRLS. The database uses template0 and initially
disallows all connections; PUBLIC database privileges are removed before
connections are enabled. PUBLIC privileges on public schema are also removed.
As always, cluster administrators retain authority over the database.

The existing `initializeTargetSchemas` performs DDL in one transaction;
`importSnapshot` performs the five-domain source import plus readback in one
transaction. `backfillImportedReferences` follows as a distinct committed
protocol, **not part of the source-import transaction**. A fresh connection
runs `verifyImportedSnapshot` after backfill. Success requires all four phases.

Failures retain any new role/database, including successfully committed rows.
Errors expose only `code`, `safeCode`, and `receiptPath`, never driver details
or source field values. `receipt.json` marks failure and the last phase.
Creation state `attempting` means the outcome may be unknown (for example,
connection loss after server-side CREATE); inspect catalogs and actual owner
before any manual action. A crash can leave a pending receipt, and a disk
failure can leave the previous receipt: neither authorizes an automatic retry.
An existing database/role collision causes no mutation of that target.

## Tests

```sh
node --test tools/migration/postgres-persist.test.mjs
```

The real PostgreSQL test runs with either
`INFINI_POSTGRES_PERSIST_TEST_ALLOW_CREATE=1` or the standard gate's
`INFINI_POSTGRES_TEST_ALLOW_CREATE=1`, an explicit existing private
`INFINI_POSTGRES_PERSIST_TEST_ARTIFACT_ROOT`, and `INFINI_POSTGRES_HOST`,
`INFINI_POSTGRES_PORT`, `INFINI_POSTGRES_USER`, `INFINI_POSTGRES_PASSWORD`.
It imports synthetic relational data and verifies it after disconnect, then
**retains the test database, owner, credentials and key**. It prints only the
receipt path. Repeated invocations intentionally create separate databases.
`verify-postgres.sh` supplies a private temporary artifact root when none is
configured. It retains that root independently of disposable report cleanup.
The second function argument is a dependency-injection seam for unit tests;
production callers must omit it.
