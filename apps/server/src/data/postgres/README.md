# PostgreSQL Runtime Foundation

This module does not activate PostgreSQL in an existing application path. It does
not import the JSON store, initialize tables, or execute schema migrations.

## Integration

```ts
import { createPgUnitOfWork } from './data/postgres/index.js';

const db = createPgUnitOfWork({
  host: config.host, port: config.port,
  user: config.user, password: config.password, database: config.database,
  tls: { ca: config.ca },
});

await db.transaction(async tx => {
  const { rows, rowCount } = await tx.query<{ id: string }>(
    'UPDATE example SET value = $1 WHERE id = $2 RETURNING id', [value, id],
  );
  // Pass tx to every repository participating in this SAME transaction.
});
const health = await db.healthCheck();
await db.close();
```

`createPostgresUnitOfWork` is an alias for `createPgUnitOfWork` for existing agent
integration. `PgExecutor.query<R extends QueryResultRow>(sql, params)` returns
the normal pg `QueryResult<R>` object, not a mysql2 tuple. Each transaction uses
one checked-out client. Do not use pool.query for business transactions.

## Configuration And Privileges

- All of host, port, user, nonempty password and database are explicit. No
  connection string or credential environment fallback is accepted. Unix socket
  directories go in host. Root/postgres are rejected; operators must also verify
  that any other runtime role is NOSUPERUSER and has only the required grants.
- TCP requires verified TLS. Explicit `allowInsecureLoopback: true` is available
  only for literal 127.0.0.1/::1 test connections, not DNS names or remote hosts.
- Dedicated roles need only schema USAGE and required table/sequence privileges.
  Administrative migration credentials are separate. SELECT 1 health does not
  establish schema readiness, migration version or least-privilege compliance.
- Defaults: 5 connections, 5s connect/acquisition, 10s per SQL operation, 30s
  callback lifetime. All are configurable positive integers. The adapter rejects
  saturation immediately instead of allowing an unbounded pool wait queue.
- Server statement and idle-in-transaction timeouts complement client deadlines.
  Startup pins UTC and overrides PGOPTIONS. No startup DDL is executed. The
  database's configured default isolation level is used; workflows needing a
  stable snapshot must lock appropriately or deploy an explicit role default.
- Standard pg type parsing is unchanged (including bigint/numeric strings).
  Repositories own DTO conversion. Preserve scripts needing field order as text,
  not jsonb. This module does not reinterpret business records.

## Safety Contract

- Only WITH/SELECT/INSERT/UPDATE/DELETE enter the repository executor. The driver
  always uses extended query protocol, including parameterless SQL, so PostgreSQL
  rejects multiple statements. This whitelist is not a SQL security parser;
  audited SQL, safe identifiers and minimum database grants remain mandatory.
  Repositories must not use session-mutating functions, SELECT INTO or functions
  with hidden external effects. Do not interpolate user input into SQL.
- Nested transactions across any UoW instance in the same async context are
  rejected and poison the outer transaction. Every statement error marks it
  rollback-only even if caught. Started statements are drained before completion;
  late handles are invalid. Await every repository operation.
- No automatic retry, including deadlocks (40P01) and serialization failures
  (40001). Retry requires a separately established business idempotency contract.
- A lost COMMIT reply raises PG_COMMIT_UNKNOWN with outcome=unknown and destroys
  the client. A COMMIT reply tagged ROLLBACK is explicitly not success. A release
  failure after successful COMMIT reports outcome=committed. Neither is a safe
  signal to replay business work. Reconcile using an application operation ID.
- Rollback/disposal failures preserve primary and cleanup errors. Do not serialize
  driver errors, causes, SQL or credentials directly into HTTP responses/logs.
- Deadlines, server cancellation and transport failures destroy clients via
  release(true). JavaScript callback promises cannot be forcibly cancelled; late
  SQL is rejected, but external effects cannot be undone. Publish through outbox
  after commit, not directly inside transaction callbacks.
- Leased client error events are captured. Idle pool errors are counted without
  exposing driver messages; health includes idleErrorCount for monitoring.
- close() refuses new transactions and drains active operations. Calling it from
  a transaction is rejected. A driver shutdown error is surfaced, not suppressed.

## Verification

The existing root test glob includes tests/postgres-transaction.test.ts. Unit
tests inject the driver boundary. Real tests require INFINI_POSTGRES_HOST and
INFINI_POSTGRES_TEST_ALLOW_CREATE=1 together, plus explicit PORT, USER, PASSWORD
under the same INFINI_POSTGRES_ prefix. DATABASE defaults to postgres only for the
test administrator. Only local socket/loopback instances are allowed.

No test configuration means real tests are visibly skipped during local unit-only
development. Partial explicit configuration fails instead of silently skipping.
CI=true requires the real tests even without configuration, so missing variables
fail closed. Final CI must set both enable variables and check that real tests run.
Each case creates a random infini_rehearsal_* database and a random DML-only role;
all fixture DDL is administrator-only and finally cleanup drops only those names.

Foundation tests are not business migration or complete client E2E acceptance.
