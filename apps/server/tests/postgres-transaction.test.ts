import { describe, it, expect, vi } from 'vitest';
import { EventEmitter } from 'node:events';
import { randomBytes } from 'node:crypto';
import { Client, type Pool, type QueryResult } from 'pg';
import { PgUnitOfWork, validatePgConfig, createPgUnitOfWork } from '../src/data/postgres/index.js';
import type { PgClientPort, PgExecutor } from '../src/data/postgres/index.js';
import { adaptPgPool } from '../src/data/postgres/driver.js';

function result(command: string): QueryResult {
  return { command, rowCount: 0, oid: 0, rows: [], fields: [] };
}
function fixture() {
  const client: PgClientPort = {
    query: vi.fn(async (sql: string) => result(sql.split(' ')[0]) as any),
    release: vi.fn(),
  };
  const pool = { connect: vi.fn(async () => client), end: vi.fn(async () => {}) };
  const uow = new PgUnitOfWork(pool, { acquireTimeoutMs: 30, operationTimeoutMs: 30, transactionTimeoutMs: 100 });
  return { client, pool, uow };
}
const commands = (client: PgClientPort) => vi.mocked(client.query).mock.calls.map(call => call[0]);

describe('PostgreSQL unit of work', () => {
  it('uses one client and returns pg results without exposing lifecycle controls', async () => {
    const { client, pool, uow } = fixture();
    const value = await uow.transaction(async tx => {
      expect(Object.keys(tx)).toEqual(['query']);
      const value = await tx.query<{ id: number }>('INSERT INTO items(id) VALUES ($1) RETURNING id', [7]);
      expect(value).toHaveProperty('rows');
      return 42;
    });
    expect(value).toBe(42);
    expect(pool.connect).toHaveBeenCalledTimes(1);
    expect(commands(client)).toEqual(['BEGIN', 'INSERT INTO items(id) VALUES ($1) RETURNING id', 'COMMIT']);
    expect(client.query).toHaveBeenCalledWith('INSERT INTO items(id) VALUES ($1) RETURNING id', [7]);
    expect(client.release).toHaveBeenCalledExactlyOnceWith();
  });
  it('rolls back business errors and returns the original failure', async () => {
    const { client, uow } = fixture(); const error = new Error('business');
    await expect(uow.transaction(async () => { throw error; })).rejects.toBe(error);
    expect(commands(client)).toEqual(['BEGIN', 'ROLLBACK']);
    expect(client.release).toHaveBeenCalledExactlyOnceWith();
  });
  it('retains a thrown undefined as a failure', async () => {
    const { client, uow } = fixture();
    await expect(uow.transaction(async () => { throw undefined; })).rejects.toBeUndefined();
    expect(commands(client)).not.toContain('COMMIT');
  });
  it('discards failed BEGIN connections without running work', async () => {
    const { client, uow } = fixture(); const work = vi.fn();
    vi.mocked(client.query).mockRejectedValue(new Error('begin'));
    await expect(uow.transaction(work)).rejects.toThrow('begin');
    expect(work).not.toHaveBeenCalled();
    expect(client.release).toHaveBeenCalledExactlyOnceWith(true);
  });
  it('does not replay after an unknown commit outcome', async () => {
    const { client, uow } = fixture(); const work = vi.fn(async () => 1);
    vi.mocked(client.query).mockResolvedValueOnce(result('BEGIN')).mockRejectedValueOnce(new Error('connection gone'));
    await expect(uow.transaction(work)).rejects.toMatchObject({ code: 'PG_COMMIT_UNKNOWN', outcome: 'unknown' });
    expect(work).toHaveBeenCalledTimes(1);
    expect(commands(client)).toEqual(['BEGIN', 'COMMIT']);
    expect(client.release).toHaveBeenCalledExactlyOnceWith(true);
  });
  it('does not report a COMMIT command that returned ROLLBACK as success', async () => {
    const { client, uow } = fixture();
    vi.mocked(client.query).mockResolvedValueOnce(result('BEGIN')).mockResolvedValueOnce(result('ROLLBACK'));
    await expect(uow.transaction(async () => 1)).rejects.toMatchObject({ code: 'PG_COMMIT_ROLLED_BACK', outcome: 'not-committed' });
    expect(client.release).toHaveBeenCalledExactlyOnceWith(true);
  });
  it('retains rollback errors with the original cause', async () => {
    const { client, uow } = fixture(); const original = new Error('work'); const rollback = new Error('rollback');
    vi.mocked(client.query).mockResolvedValueOnce(result('BEGIN')).mockRejectedValueOnce(rollback);
    await expect(uow.transaction(async () => { throw original; })).rejects.toMatchObject({ errors: [original, rollback] });
    expect(client.release).toHaveBeenCalledExactlyOnceWith(true);
  });
  it('reports successful commit separately from subsequent release failure', async () => {
    const { client, uow } = fixture();
    vi.mocked(client.release).mockImplementationOnce(() => { throw new Error('release'); });
    await expect(uow.transaction(async () => 1)).rejects.toMatchObject({ code: 'PG_RELEASE_FAILED', outcome: 'committed' });
    expect(commands(client)).not.toContain('ROLLBACK');
    expect(client.release).toHaveBeenLastCalledWith(true);
  });
  it('retains destruction failures without losing primary failures', async () => {
    const { client, uow } = fixture(); const failure = new Error('BEGIN'); const cleanup = new Error('destroy');
    vi.mocked(client.query).mockRejectedValue(failure);
    vi.mocked(client.release).mockImplementation(() => { throw cleanup; });
    await expect(uow.transaction(async () => 1)).rejects.toMatchObject({ errors: [failure, cleanup] });
  });
  it('poisons an outer transaction after caught nesting, including across instances', async () => {
    const a = fixture(); const b = fixture();
    await expect(a.uow.transaction(async () => {
      await b.uow.transaction(async () => 1).catch(() => {});
    })).rejects.toMatchObject({ code: 'PG_NESTED_TRANSACTION' });
    expect(b.pool.connect).not.toHaveBeenCalled();
    expect(commands(a.client)).toEqual(['BEGIN', 'ROLLBACK']);
  });
  it.each(['40P01', '40001', '23505'])('never retries SQLSTATE %s, even when caught by work', async code => {
    const { client, uow } = fixture(); const failure = Object.assign(new Error('statement'), { code });
    vi.mocked(client.query).mockResolvedValueOnce(result('BEGIN')).mockRejectedValueOnce(failure).mockResolvedValueOnce(result('ROLLBACK'));
    const work = vi.fn(async (tx: PgExecutor) => { await tx.query('SELECT 1').catch(() => {}); });
    await expect(uow.transaction(work)).rejects.toBe(failure);
    expect(work).toHaveBeenCalledTimes(1);
    expect(commands(client)).toEqual(['BEGIN', 'SELECT 1', 'ROLLBACK']);
  });
  it.each(['COMMIT', 'ROLLBACK', 'BEGIN', 'SET ROLE admin', 'CREATE TABLE t(id INT)', 'CALL p()', 'SAVEPOINT x', '/* comment */ COMMIT'])('blocks transaction/session/DDL command %s', async sql => {
    const { client, uow } = fixture();
    await expect(uow.transaction(tx => tx.query(sql))).rejects.toMatchObject({ code: 'PG_UNSAFE_STATEMENT' });
    expect(commands(client)).toEqual(['BEGIN', 'ROLLBACK']);
  });
  it('allows common table expressions and parameterized sequence functions', async () => {
    const { client, uow } = fixture();
    await uow.transaction(async tx => {
      await tx.query('WITH pending AS (SELECT 1) SELECT * FROM pending');
      await tx.query('SELECT setval($1, $2)', ['sequence', 4]);
    });
    expect(commands(client)).toHaveLength(4);
  });
  it('rejects expired handles and allows separate async roots', async () => {
    const a = fixture(); const b = fixture(); let handle: PgExecutor;
    await Promise.all([a.uow.transaction(async tx => { handle = tx; }), b.uow.transaction(async () => 2)]);
    await expect(handle!.query('SELECT 1')).rejects.toMatchObject({ code: 'PG_TRANSACTION_CLOSED' });
  });
  it('waits for unawaited statements before committing', async () => {
    const { client, uow } = fixture(); let finish: (value: QueryResult) => void;
    vi.mocked(client.query).mockResolvedValueOnce(result('BEGIN')).mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
    const task = uow.transaction(async tx => { void tx.query('SELECT 1'); });
    await new Promise(resolve => setTimeout(resolve, 0));
    expect(commands(client)).not.toContain('COMMIT');
    finish!(result('SELECT')); await task;
    expect(commands(client)).toContain('COMMIT');
  });
  it('catches unawaited SQL rejection and rolls back', async () => {
    const { client, uow } = fixture();
    vi.mocked(client.query).mockResolvedValueOnce(result('BEGIN')).mockRejectedValueOnce(new Error('SQL failed'));
    await expect(uow.transaction(async tx => { void tx.query('SELECT 1'); })).rejects.toThrow('SQL failed');
    expect(commands(client)).not.toContain('COMMIT');
  });
  it('discards an operation timeout without returning a broken connection to the pool', async () => {
    const { client, uow } = fixture();
    vi.mocked(client.query).mockResolvedValueOnce(result('BEGIN')).mockImplementationOnce(() => new Promise(() => {}));
    await expect(uow.transaction(tx => tx.query('SELECT 1'))).rejects.toMatchObject({ code: 'PG_TIMEOUT' });
    expect(client.release).toHaveBeenCalledExactlyOnceWith(true);
  });
  it('bounds callback lifetime and prevents late SQL', async () => {
    const { client, uow } = fixture(); let handle: PgExecutor;
    await expect(uow.transaction(async tx => { handle = tx; await new Promise(() => {}); })).rejects.toMatchObject({ code: 'PG_TIMEOUT' });
    await expect(handle!.query('SELECT 1')).rejects.toMatchObject({ code: 'PG_TRANSACTION_CLOSED' });
    expect(client.release).toHaveBeenCalledExactlyOnceWith(true);
  });
  it('treats a timed-out COMMIT as unknown, never as rolled back', async () => {
    const { client, uow } = fixture();
    vi.mocked(client.query).mockResolvedValueOnce(result('BEGIN')).mockImplementationOnce(() => new Promise(() => {}));
    await expect(uow.transaction(async () => 1)).rejects.toMatchObject({ code: 'PG_COMMIT_UNKNOWN', outcome: 'unknown' });
    expect(commands(client)).toEqual(['BEGIN', 'COMMIT']);
    expect(client.release).toHaveBeenCalledExactlyOnceWith(true);
  });
  it('retains the original failure when ROLLBACK times out', async () => {
    const { client, uow } = fixture(); const original = new Error('business');
    vi.mocked(client.query).mockResolvedValueOnce(result('BEGIN')).mockImplementationOnce(() => new Promise(() => {}));
    await expect(uow.transaction(async () => { throw original; })).rejects.toMatchObject({
      errors: [original, expect.objectContaining({ code: 'PG_TIMEOUT' })],
    });
    expect(client.release).toHaveBeenCalledExactlyOnceWith(true);
  });
  it.each(['57014', '08006', '57P01', 'ECONNRESET'])('discards a failed transport/cancelled query (%s)', async code => {
    const { client, uow } = fixture(); const failure = Object.assign(new Error('connection'), { code });
    vi.mocked(client.query).mockResolvedValueOnce(result('BEGIN')).mockRejectedValueOnce(failure);
    await expect(uow.transaction(tx => tx.query('SELECT 1'))).rejects.toBe(failure);
    expect(client.release).toHaveBeenCalledExactlyOnceWith(true);
    expect(commands(client)).not.toContain('ROLLBACK');
  });
  it('bounds health checks without exposing error details', async () => {
    const { client, uow } = fixture();
    vi.mocked(client.query).mockImplementation(() => new Promise(() => {}));
    expect(await uow.healthCheck()).toMatchObject({ ok: false, code: 'PG_TIMEOUT' });
    expect(client.release).toHaveBeenCalledExactlyOnceWith(true);
  });
  it('discards connections arriving after acquisition timeout', async () => {
    const { client, pool, uow } = fixture(); let finish: (value: PgClientPort) => void;
    vi.mocked(pool.connect).mockImplementation(() => new Promise(resolve => { finish = resolve; }));
    await expect(uow.transaction(async () => 1)).rejects.toMatchObject({ code: 'PG_TIMEOUT' });
    finish!(client); await new Promise(resolve => setTimeout(resolve, 0));
    expect(client.release).toHaveBeenCalledExactlyOnceWith(true);
  });
  it('propagates acquisition failure and never calls work', async () => {
    const { pool, uow } = fixture(); const work = vi.fn();
    vi.mocked(pool.connect).mockRejectedValue(new Error('connect'));
    await expect(uow.transaction(work)).rejects.toThrow('connect'); expect(work).not.toHaveBeenCalled();
  });
  it('checks health with SELECT 1 and redacts driver errors', async () => {
    const { client, uow } = fixture();
    expect(await uow.healthCheck()).toMatchObject({ ok: true });
    expect(commands(client)).toEqual(['SELECT 1']);
    vi.mocked(client.query).mockRejectedValue(new Error('secret password'));
    const health = await uow.healthCheck();
    expect(health).toMatchObject({ ok: false, code: 'PG_UNAVAILABLE' });
    expect(JSON.stringify(health)).not.toContain('secret');
  });
  it('drains work and closes only once', async () => {
    const { pool, uow } = fixture(); let finish: (value: number) => void;
    const task = uow.transaction(() => new Promise(resolve => { finish = resolve; }));
    await new Promise(resolve => setTimeout(resolve, 0));
    const closing = uow.close(); expect(pool.end).not.toHaveBeenCalled();
    await expect(uow.transaction(async () => 1)).rejects.toMatchObject({ code: 'PG_CLOSED' });
    finish!(1); await task; await closing; await uow.close();
    expect(pool.end).toHaveBeenCalledTimes(1);
    expect(await uow.healthCheck()).toMatchObject({ ok: false, code: 'PG_CLOSED' });
  });
  it('rejects close inside a transaction and surfaces pool shutdown failure', async () => {
    const { pool, uow } = fixture();
    await expect(uow.transaction(() => uow.close())).rejects.toMatchObject({ code: 'PG_CLOSE_IN_TRANSACTION' });
    vi.mocked(pool.end).mockRejectedValue(new Error('shutdown'));
    await expect(uow.close()).rejects.toThrow('shutdown');
  });
});

describe('explicit PostgreSQL configuration', () => {
  const config = { host: '/tmp/postgres-test', port: 5432, user: 'course_runtime', password: 'unit-test-only', database: 'course' };
  it.each(['host', 'port', 'user', 'password', 'database'] as const)('requires %s without environment defaults', name => {
    const incomplete = { ...config }; delete incomplete[name];
    expect(() => validatePgConfig(incomplete)).toThrow();
  });
  it.each(['postgres', 'root'])('rejects built-in administrative user %s', user => {
    expect(() => validatePgConfig({ ...config, user })).toThrow();
  });
  it('requires verified TLS for non-loopback TCP', () => {
    expect(() => validatePgConfig({ ...config, host: 'db.internal' })).toThrow();
    expect(() => validatePgConfig({ ...config, host: 'db.internal', allowInsecureLoopback: true })).toThrow();
    expect(validatePgConfig({ ...config, host: 'db.internal', tls: {} }).poolOptions.ssl).toMatchObject({ rejectUnauthorized: true });
    expect(validatePgConfig({ ...config, host: '127.0.0.1', allowInsecureLoopback: true }).poolOptions.ssl).toBe(false);
  });
  it.each([0, -1, NaN, Infinity, 0.1, 2_147_483_648])('rejects invalid timeout %s', operationTimeoutMs => {
    expect(() => validatePgConfig({ ...config, operationTimeoutMs })).toThrow();
  });
  it('constructs and closes without connecting or executing DDL', async () => {
    const uow = createPgUnitOfWork(config); await uow.close();
  });
  it('does not inherit PGOPTIONS or connection credentials from the environment', () => {
    vi.stubEnv('PGOPTIONS', '-c role=admin');
    vi.stubEnv('PGPASSWORD', 'wrong');
    try {
      const { poolOptions } = validatePgConfig(config);
      const client = new Client(poolOptions);
      expect((client as any).connectionParameters.options).toBe('-c timezone=UTC');
      expect((client as any).connectionParameters.password).toBe(config.password);
    } finally { vi.unstubAllEnvs(); }
  });
});

describe('pg driver boundary', () => {
  function driver(queueLimit?: number) {
    const client = Object.assign(new EventEmitter(), { query: vi.fn(async () => result('SELECT')), release: vi.fn() });
    const pool = Object.assign(new EventEmitter(), { connect: vi.fn(async () => client), end: vi.fn(async () => {}) });
    return { client, pool, port: adaptPgPool(pool as unknown as Pool, 1, { queueLimit }) };
  }
  it('forces extended protocol for parameterless queries and copies parameter arrays', async () => {
    const { client, port } = driver(); const lease = await port.connect();
    const params = Object.freeze([1]);
    await lease.query('SELECT $1', params); await lease.query('SELECT 1; COMMIT');
    expect(client.query).toHaveBeenCalledWith({ text: 'SELECT $1', values: [1], queryMode: 'extended' });
    expect(client.query).toHaveBeenCalledWith({ text: 'SELECT 1; COMMIT', values: [], queryMode: 'extended' });
    expect((vi.mocked(client.query).mock.calls[0] as any)[0].values).not.toBe(params);
    lease.release();
  });
  it('explicit zero queue bounds admission and restores capacity after release', async () => {
    const { client, pool, port } = driver(0); const lease = await port.connect();
    await expect(port.connect()).rejects.toMatchObject({ code: 'PG_POOL_EXHAUSTED' });
    expect(pool.connect).toHaveBeenCalledTimes(1);
    lease.release(); lease.release();
    expect(client.release).toHaveBeenCalledTimes(1);
    const next = await port.connect(); next.release();
  });
  it('restores capacity after connection rejection', async () => {
    const { pool, port } = driver();
    vi.mocked(pool.connect).mockRejectedValueOnce(new Error('connect'));
    await expect(port.connect()).rejects.toThrow('connect');
    const lease = await port.connect(); lease.release();
  });
  it('handles leased-client error events and discards instead of reusing', async () => {
    const { client, port } = driver(); const lease = await port.connect();
    const failure = new Error('connection failure'); client.emit('error', failure);
    await expect(lease.query('SELECT 1')).rejects.toBe(failure);
    lease.release();
    expect(client.release).toHaveBeenCalledWith(true);
    expect(client.listenerCount('error')).toBe(0);
  });
  it('handles and counts idle errors without logging credentials', () => {
    const { pool, port } = driver();
    expect(() => pool.emit('error', new Error('private detail'))).not.toThrow();
    expect(port.idleErrorCount?.()).toBe(1);
  });
});

const testHost = process.env.INFINI_POSTGRES_HOST;
const testEnabled = process.env.CI === 'true' || ['HOST', 'PORT', 'USER', 'PASSWORD', 'DATABASE', 'TEST_ALLOW_CREATE']
  .some(name => Object.hasOwn(process.env, `INFINI_POSTGRES_${name}`));

function testAdminConfig() {
  if (!testHost || process.env.INFINI_POSTGRES_TEST_ALLOW_CREATE !== '1') throw new Error('Real PostgreSQL tests require HOST and INFINI_POSTGRES_TEST_ALLOW_CREATE=1');
  if (!testHost.startsWith('/') && !['127.0.0.1', '::1'].includes(testHost)) throw new Error('Rehearsal PostgreSQL must use an explicit local socket or loopback');
  const port = Number(process.env.INFINI_POSTGRES_PORT);
  const user = process.env.INFINI_POSTGRES_USER;
  const password = process.env.INFINI_POSTGRES_PASSWORD;
  if (!Number.isInteger(port) || port < 1 || port > 65535 || !user || password === undefined) throw new Error('Explicit PostgreSQL test PORT, USER and PASSWORD are required');
  return { host: testHost, port, user, password, database: process.env.INFINI_POSTGRES_DATABASE || 'postgres', connectionTimeoutMillis: 5_000 };
}

describe.runIf(testEnabled)('isolated real PostgreSQL transactions', () => {
  async function withDatabase(work: (uow: PgUnitOfWork, config: Parameters<typeof createPgUnitOfWork>[0]) => Promise<void>) {
    const adminConfig = testAdminConfig();
    const suffix = randomBytes(10).toString('hex');
    const database = `infini_rehearsal_tx_${suffix}`;
    const user = `tx_${suffix}`;
    const password = randomBytes(24).toString('hex');
    const admin = new Client(adminConfig);
    await admin.connect();
    const config = { host: adminConfig.host, port: adminConfig.port, user, password, database, allowInsecureLoopback: true, connectionLimit: 1 };
    let bootstrap: Client | undefined;
    let uow: PgUnitOfWork | undefined;
    try {
      // Only locally generated hexadecimal identifiers/passwords are interpolated in test DDL.
      await admin.query(`CREATE ROLE "${user}" LOGIN PASSWORD '${password}' NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION`);
      await admin.query(`CREATE DATABASE "${database}"`);
      bootstrap = new Client({ ...adminConfig, database });
      await bootstrap.connect();
      await bootstrap.query('REVOKE CREATE ON SCHEMA public FROM PUBLIC');
      await bootstrap.query('CREATE TABLE items (id integer PRIMARY KEY, value text NOT NULL)');
      await bootstrap.query(`GRANT USAGE ON SCHEMA public TO "${user}"`);
      await bootstrap.query(`GRANT SELECT, INSERT, UPDATE, DELETE ON items TO "${user}"`);
      uow = createPgUnitOfWork(config);
      await work(uow, config);
    } finally {
      try { await uow?.close(); }
      finally {
        try { await bootstrap?.end(); }
        finally {
          try { await admin.query(`DROP DATABASE IF EXISTS "${database}" WITH (FORCE)`); }
          finally {
            try { await admin.query(`DROP ROLE IF EXISTS "${user}"`); }
            finally { await admin.end(); }
          }
        }
      }
    }
  }

  it('pool=2 completes three concurrent pg_sleep transactions without exhaustion', async () => {
    await withDatabase(async (_, config) => {
      const small = createPgUnitOfWork({ ...config, connectionLimit: 2 });
      const work = vi.fn((tx: PgExecutor) => tx.query('SELECT pg_sleep(0.05)'));
      try {
        const results = await Promise.allSettled([small.transaction(work), small.transaction(work), small.transaction(work)]);
        expect(results.map(r => r.status === 'fulfilled' ? 'ok' : r.reason.code)).toEqual(['ok', 'ok', 'ok']);
        expect(work).toHaveBeenCalledTimes(3);
      } finally { await small.close(); }
    });
  }, 20_000);

  it('real pool=2 queue=2 bounds a six-request burst and never replays accepted writes', async () => {
    await withDatabase(async (_, config) => {
      const small = createPgUnitOfWork({ ...config, connectionLimit: 2, acquireQueueLimit: 2 });
      const work = vi.fn(async (tx: PgExecutor, id: number) => {
        await tx.query('SELECT pg_sleep(0.05)');
        await tx.query('INSERT INTO items(id,value) VALUES ($1,$2)', [id, 'once']);
      });
      try {
        const results = await Promise.allSettled(Array.from({ length: 6 }, (_, id) => small.transaction(tx => work(tx, id))));
        expect(results.map(r => r.status === 'fulfilled' ? 'ok' : r.reason.code)).toEqual(['ok', 'ok', 'ok', 'ok', 'PG_POOL_EXHAUSTED', 'PG_POOL_EXHAUSTED']);
        expect(work).toHaveBeenCalledTimes(4);
        expect(await small.transaction(tx => tx.query('SELECT count(*)::int AS count FROM items'))).toMatchObject({ rows: [{ count: 4 }] });
        expect(await small.healthCheck()).toMatchObject({ ok: true, pool: { connectionLimit: 2, queueLimit: 2, queueRejected: 2, inUse: 0, waiting: 0 } });
      } finally { await small.close(); }
    });
  }, 20_000);

  it('real acquisition timeout removes queued work and recovers the same small pool', async () => {
    await withDatabase(async (_, config) => {
      const small = createPgUnitOfWork({ ...config, connectionLimit: 1, acquireQueueLimit: 1, acquireTimeoutMs: 50 });
      let started!: () => void;
      const ready = new Promise<void>(resolve => { started = resolve; });
      const first = small.transaction(async tx => { started(); await tx.query('SELECT pg_sleep(0.15)'); });
      const work = vi.fn(async (tx: PgExecutor) => tx.query("INSERT INTO items VALUES (1,'must-not-run')"));
      try {
        await Promise.race([ready, first]);
        await expect(small.transaction(work)).rejects.toMatchObject({ code: 'PG_TIMEOUT', outcome: 'not-committed' });
        await first; expect(work).not.toHaveBeenCalled();
        expect(await small.transaction(tx => tx.query('SELECT count(*)::int AS count FROM items'))).toMatchObject({ rows: [{ count: 0 }] });
        expect(await small.healthCheck()).toMatchObject({ ok: true, pool: { acquireTimeouts: 1, waiting: 0, inUse: 0 } });
      } finally { await first.catch(() => {}); await small.close(); }
    });
  }, 20_000);

  it('commits durably, rolls back failures and reuses the released client', async () => {
    await withDatabase(async (uow, config) => {
      const firstPid = await uow.transaction(async tx => {
        const { rows } = await tx.query<{ pid: number }>('SELECT pg_backend_pid() AS pid');
        await tx.query('INSERT INTO items(id,value) VALUES ($1,$2)', [1, 'committed']);
        return rows[0].pid;
      });
      await expect(uow.transaction(async tx => {
        await tx.query('INSERT INTO items(id,value) VALUES ($1,$2)', [2, 'rolled back']);
        throw new Error('force rollback');
      })).rejects.toThrow('force rollback');
      await uow.transaction(async tx => {
        expect((await tx.query('SELECT pg_backend_pid() AS pid')).rows[0].pid).toBe(firstPid);
        expect((await tx.query('SELECT id,value FROM items ORDER BY id')).rows).toEqual([{ id: 1, value: 'committed' }]);
      });
      await uow.close();
      const reopened = createPgUnitOfWork(config);
      try {
        await reopened.transaction(async tx => { expect((await tx.query('SELECT id FROM items')).rows).toEqual([{ id: 1 }]); });
      } finally { await reopened.close(); }
    });
  }, 20_000);

  it('uses DML-only grants and health needs no DDL or privileged system-table access', async () => {
    await withDatabase(async (uow, config) => {
      expect(await uow.healthCheck()).toMatchObject({ ok: true });
      const restricted = new Client({ host: config.host, port: config.port, user: config.user, password: config.password, database: config.database });
      try {
        await restricted.connect();
        await expect(restricted.query('CREATE TABLE forbidden(id integer)')).rejects.toMatchObject({ code: '42501' });
        await expect(restricted.query('SELECT * FROM pg_authid')).rejects.toMatchObject({ code: '42501' });
      } finally { await restricted.end(); }
    });
  }, 20_000);

  it('prevents multi-statement transaction escape even without parameters', async () => {
    await withDatabase(async uow => {
      await expect(uow.transaction(async tx => {
        await tx.query('INSERT INTO items(id,value) VALUES ($1,$2)', [1, 'must rollback']);
        await tx.query('SELECT 1; COMMIT');
      })).rejects.toMatchObject({ code: '42601' });
      await uow.transaction(async tx => { expect((await tx.query('SELECT id FROM items')).rows).toEqual([]); });
    });
  }, 20_000);

  it('discards cancelled clients and rolls back their uncommitted writes', async () => {
    await withDatabase(async (_, config) => {
      const short = createPgUnitOfWork({ ...config, operationTimeoutMs: 100 });
      let oldPid: number;
      try {
        let failure: any;
        try {
          await short.transaction(async tx => {
            oldPid = (await tx.query<{ pid: number }>('SELECT pg_backend_pid() AS pid')).rows[0].pid;
            await tx.query('INSERT INTO items(id,value) VALUES ($1,$2)', [1, 'must rollback']);
            await tx.query('SELECT pg_sleep(0.4)');
          });
        } catch (error) { failure = error; }
        expect(['PG_TIMEOUT', '57014']).toContain(failure?.code);
        await short.transaction(async tx => {
          expect((await tx.query('SELECT pg_backend_pid() AS pid')).rows[0].pid).not.toBe(oldPid!);
          expect((await tx.query('SELECT id FROM items')).rows).toEqual([]);
        });
      } finally { await short.close(); }
    });
  }, 20_000);
});
