import { afterEach, describe, expect, it, vi } from 'vitest';
import { EventEmitter } from 'node:events';
import type { Pool, PoolClient, QueryResult } from 'pg';
import { adaptPgPool } from '../src/data/postgres/driver.js';
import { PgUnitOfWork } from '../src/data/postgres/unit-of-work.js';
import { validatePgConfig } from '../src/data/postgres/config.js';

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject };
}
function fakePool() {
  let active = 0, peak = 0;
  const clients: ReturnType<typeof makeClient>[] = [];
  const makeClient = () => {
    active++; peak = Math.max(peak, active);
    return Object.assign(new EventEmitter(), {
      query: vi.fn(async ({ text }: { text: string }): Promise<QueryResult> => ({ command: text.split(' ')[0], rowCount: 0, oid: 0, rows: [], fields: [] })),
      release: vi.fn(() => { active--; }),
    });
  };
  const pool = Object.assign(new EventEmitter(), {
    connect: vi.fn(async () => { const client = makeClient(); clients.push(client); return client as unknown as PoolClient; }),
    end: vi.fn(async () => {}),
  });
  return { pool: pool as unknown as Pool, raw: pool, clients, makeClient, get active() { return active; }, get peak() { return peak; } };
}

afterEach(() => vi.useRealTimers());

describe('bounded PostgreSQL acquisition', () => {
  it('pool=2 serves three concurrent transactions without rejecting the third or replaying work', async () => {
    const f = fakePool(), gate = deferred<void>(), started = deferred<void>();
    const uow = new PgUnitOfWork(adaptPgPool(f.pool, 2), { acquireTimeoutMs: 1000, operationTimeoutMs: 1000, transactionTimeoutMs: 2000 });
    let calls = 0;
    const work = vi.fn(async () => { if (++calls === 2) started.resolve(); await gate.promise; });
    const results = Promise.allSettled([uow.transaction(work), uow.transaction(work), uow.transaction(work)]);
    await started.promise;
    gate.resolve();
    try {
      expect((await results).map(r => r.status)).toEqual(['fulfilled', 'fulfilled', 'fulfilled']);
      expect(work).toHaveBeenCalledTimes(3); expect(f.peak).toBe(2); expect(f.active).toBe(0);
    } finally { await uow.close(); }
  });

  it('admits FIFO waiters within the bound and rejects only overflow without calling pg.connect', async () => {
    const f = fakePool(), port = adaptPgPool(f.pool, 2, { queueLimit: 2 });
    const a = await port.connect(), b = await port.connect(), order: number[] = [];
    const c = port.connect().then(lease => { order.push(3); return lease; });
    const d = port.connect().then(lease => { order.push(4); return lease; });
    await expect(port.connect()).rejects.toMatchObject({ code: 'PG_POOL_EXHAUSTED', outcome: 'not-committed' });
    expect(f.raw.connect).toHaveBeenCalledTimes(2);
    expect(port.poolStats?.()).toMatchObject({ inUse: 2, waiting: 2, queueRejected: 1 });
    a.release(); a.release();
    const third = await c; expect(order).toEqual([3]);
    third.release(); const fourth = await d; expect(order).toEqual([3, 4]);
    fourth.release(); b.release();
    expect(f.peak).toBe(2); expect(f.active).toBe(0);
    expect(f.clients.every(client => client.release.mock.calls.length === 1)).toBe(true);
    expect(port.poolStats?.()).toMatchObject({ inUse: 0, waiting: 0 });
    await port.end();
  });

  it('unit-of-work acquisition timeout removes a waiter immediately and never invokes its business callback', async () => {
    vi.useFakeTimers();
    const f = fakePool(), port = adaptPgPool(f.pool, 1, { queueLimit: 1, acquireTimeoutMs: 500 });
    const held = await port.connect();
    const uow = new PgUnitOfWork(port, { acquireTimeoutMs: 20, operationTimeoutMs: 100, transactionTimeoutMs: 100 });
    const work = vi.fn(async () => 1), expired = uow.transaction(work).catch(error => error);
    expect(port.poolStats?.()).toMatchObject({ waiting: 1 });
    await vi.advanceTimersByTimeAsync(20);
    expect(await expired).toMatchObject({ code: 'PG_TIMEOUT', outcome: 'not-committed' });
    expect(work).not.toHaveBeenCalled();
    expect(port.poolStats?.()).toMatchObject({ inUse: 1, waiting: 0, acquireTimeouts: 1 });
    const next = port.connect(); held.release(); (await next).release();
    expect(f.raw.connect).toHaveBeenCalledTimes(2);
    await uow.close(); expect(vi.getTimerCount()).toBe(0);
  });

  it('driver timeout bounds direct callers and clears their queue slot', async () => {
    vi.useFakeTimers();
    const f = fakePool(), port = adaptPgPool(f.pool, 1, { queueLimit: 1, acquireTimeoutMs: 20 });
    const held = await port.connect(), expired = port.connect().catch(error => error);
    await vi.advanceTimersByTimeAsync(20);
    expect(await expired).toMatchObject({ code: 'PG_TIMEOUT' });
    expect(port.poolStats?.()).toMatchObject({ waiting: 0, acquireTimeouts: 1 });
    held.release(); expect(f.raw.connect).toHaveBeenCalledTimes(1);
    await port.end(); expect(vi.getTimerCount()).toBe(0);
  });

  it('keeps the physical slot for a timed-out connect until its late client is destroyed', async () => {
    vi.useFakeTimers();
    const f = fakePool(), late = deferred<PoolClient>();
    f.raw.connect.mockImplementationOnce(() => late.promise);
    const port = adaptPgPool(f.pool, 1, { queueLimit: 1, acquireTimeoutMs: 20 });
    const expired = port.connect().catch(error => error);
    await vi.advanceTimersByTimeAsync(10); const next = port.connect();
    await vi.advanceTimersByTimeAsync(10);
    expect(await expired).toMatchObject({ code: 'PG_TIMEOUT' });
    expect(f.raw.connect).toHaveBeenCalledTimes(1);
    expect(port.poolStats?.()).toMatchObject({ inUse: 1, waiting: 1 });
    const lateClient = f.makeClient(); late.resolve(lateClient as unknown as PoolClient);
    const lease = await next; expect(lateClient.release).toHaveBeenCalledExactlyOnceWith(true);
    lease.release(); expect(f.peak).toBe(1); expect(f.active).toBe(0);
    expect(port.poolStats?.()).toMatchObject({ lateDisposals: 1, acquireTimeouts: 1, inUse: 0, waiting: 0 });
    await port.end(); expect(vi.getTimerCount()).toBe(0);
  });

  it('queue residence and connecting share one deadline rather than restarting the timeout', async () => {
    vi.useFakeTimers();
    const f = fakePool(), port = adaptPgPool(f.pool, 1, { acquireTimeoutMs: 20 });
    const held = await port.connect(), late = deferred<PoolClient>();
    f.raw.connect.mockImplementationOnce(() => late.promise);
    const expired = port.connect().catch(error => error);
    await vi.advanceTimersByTimeAsync(15); held.release();
    await vi.advanceTimersByTimeAsync(5);
    expect(await expired).toMatchObject({ code: 'PG_TIMEOUT' });
    const lateClient = f.makeClient(); late.resolve(lateClient as unknown as PoolClient);
    await vi.advanceTimersByTimeAsync(0);
    expect(lateClient.release).toHaveBeenCalledExactlyOnceWith(true);
    expect(port.poolStats?.()).toMatchObject({ inUse: 0, waiting: 0 });
    await port.end(); expect(vi.getTimerCount()).toBe(0);
  });

  it('does not grant an expired waiter when a release runs before its overdue timer', async () => {
    vi.useFakeTimers();
    const clock = vi.spyOn(performance, 'now'); clock.mockReturnValue(0);
    const f = fakePool(), port = adaptPgPool(f.pool, 1, { acquireTimeoutMs: 20 });
    try {
      const held = await port.connect(), expired = port.connect().catch(error => error);
      clock.mockReturnValue(21); held.release();
      expect(await expired).toMatchObject({ code: 'PG_TIMEOUT' });
      expect(f.raw.connect).toHaveBeenCalledTimes(1);
      expect(port.poolStats?.()).toMatchObject({ inUse: 0, waiting: 0 });
    } finally { clock.mockRestore(); await port.end(); }
  });

  it('connection failure drains the next waiter once and retains the original error', async () => {
    const f = fakePool(), late = deferred<PoolClient>();
    f.raw.connect.mockImplementationOnce(() => late.promise);
    const port = adaptPgPool(f.pool, 1), failed = port.connect().catch(error => error), next = port.connect();
    const failure = new Error('connection unavailable'); late.reject(failure);
    expect(await failed).toBe(failure); const lease = await next; lease.release();
    expect(f.raw.connect).toHaveBeenCalledTimes(2); expect(f.active).toBe(0);
    await port.end();
  });

  it('an expired connect rejection frees capacity without an unhandled rejection', async () => {
    vi.useFakeTimers();
    const f = fakePool(), late = deferred<PoolClient>(); f.raw.connect.mockImplementationOnce(() => late.promise);
    const port = adaptPgPool(f.pool, 1, { acquireTimeoutMs: 20 });
    const expired = port.connect().catch(error => error);
    await vi.advanceTimersByTimeAsync(20); expect(await expired).toMatchObject({ code: 'PG_TIMEOUT' });
    const next = port.connect(); late.reject(new Error('late failure'));
    (await next).release(); expect(port.poolStats?.()).toMatchObject({ inUse: 0, waiting: 0 });
    await port.end(); expect(vi.getTimerCount()).toBe(0);
  });

  it('abort removes queued work and its listener, without replacing the held connection', async () => {
    const f = fakePool(), port = adaptPgPool(f.pool, 1), held = await port.connect();
    const controller = new AbortController(), removed = vi.spyOn(controller.signal, 'removeEventListener');
    const cancelled = port.connect(controller.signal).catch(error => error);
    controller.abort(new Error('private reason'));
    expect(await cancelled).toMatchObject({ code: 'PG_ACQUIRE_ABORTED' });
    expect(String(await cancelled)).not.toContain('private reason');
    expect(removed).toHaveBeenCalledWith('abort', expect.any(Function));
    expect(port.poolStats?.()).toMatchObject({ waiting: 0, acquireTimeouts: 0 });
    await expect(port.connect(controller.signal)).rejects.toMatchObject({ code: 'PG_ACQUIRE_ABORTED' });
    held.release(); expect(f.raw.connect).toHaveBeenCalledTimes(1); await port.end();
  });

  it('shutdown rejects queued and connecting acquisitions, disposes late clients, and closes once', async () => {
    vi.useFakeTimers();
    const f = fakePool(), late = deferred<PoolClient>(); f.raw.connect.mockImplementationOnce(() => late.promise);
    const port = adaptPgPool(f.pool, 1);
    const first = port.connect().catch(error => error), queued = port.connect().catch(error => error);
    await Promise.all([port.end(), port.end()]);
    expect(await first).toMatchObject({ code: 'PG_CLOSED' }); expect(await queued).toMatchObject({ code: 'PG_CLOSED' });
    await expect(port.connect()).rejects.toMatchObject({ code: 'PG_CLOSED' });
    const lateClient = f.makeClient(); late.resolve(lateClient as unknown as PoolClient);
    await vi.advanceTimersByTimeAsync(0);
    expect(lateClient.release).toHaveBeenCalledExactlyOnceWith(true);
    expect(f.raw.connect).toHaveBeenCalledTimes(1); expect(f.raw.end).toHaveBeenCalledTimes(1);
    expect(port.poolStats?.()).toMatchObject({ inUse: 0, waiting: 0 }); expect(vi.getTimerCount()).toBe(0);
  });

  it('graceful unit-of-work close drains admitted transactions but refuses new work', async () => {
    const f = fakePool(), gate = deferred<void>(), started = deferred<void>();
    const port = adaptPgPool(f.pool, 1), uow = new PgUnitOfWork(port, { acquireTimeoutMs: 500, operationTimeoutMs: 500, transactionTimeoutMs: 500 });
    const first = uow.transaction(async () => { started.resolve(); await gate.promise; });
    await started.promise;
    const work = vi.fn(async () => 42), second = uow.transaction(work), closing = uow.close();
    await expect(uow.transaction(work)).rejects.toMatchObject({ code: 'PG_CLOSED' });
    expect(f.raw.end).not.toHaveBeenCalled(); gate.resolve();
    await first; expect(await second).toBe(42); await closing;
    expect(work).toHaveBeenCalledTimes(1); expect(f.raw.end).toHaveBeenCalledTimes(1); expect(f.active).toBe(0);
  });

  it('counts a late disposal error without leaking a rejection or blocking admission', async () => {
    vi.useFakeTimers();
    const f = fakePool(), late = deferred<PoolClient>(); f.raw.connect.mockImplementationOnce(() => late.promise);
    const port = adaptPgPool(f.pool, 1, { acquireTimeoutMs: 20 }), expired = port.connect().catch(error => error);
    await vi.advanceTimersByTimeAsync(20); await expired;
    const lateClient = f.makeClient(); lateClient.release.mockImplementationOnce(() => { throw new Error('dispose failed'); });
    late.resolve(lateClient as unknown as PoolClient); await vi.advanceTimersByTimeAsync(0);
    expect(port.poolStats?.()).toMatchObject({ lateDisposals: 1, disposalErrors: 1, inUse: 0 });
    (await port.connect()).release(); await port.end();
  });

  it('validates queue bounds and keeps zero as an explicit fail-fast option', async () => {
    const config = { host: '/test/socket', port: 5432, user: 'runtime', password: 'synthetic', database: 'test' };
    expect(validatePgConfig({ ...config, connectionLimit: 2 }).acquireQueueLimit).toBe(8);
    expect(validatePgConfig({ ...config, connectionLimit: 100 }).acquireQueueLimit).toBe(64);
    expect(validatePgConfig({ ...config, acquireQueueLimit: 0 }).acquireQueueLimit).toBe(0);
    for (const acquireQueueLimit of [-1, 0.1, NaN, Infinity, 65_537]) {
      expect(() => validatePgConfig({ ...config, acquireQueueLimit })).toThrow('queue limit');
      expect(() => adaptPgPool(fakePool().pool, 1, { queueLimit: acquireQueueLimit })).toThrow('acquisition limits');
    }
    const f = fakePool(), port = adaptPgPool(f.pool, 1, { queueLimit: 0 }), lease = await port.connect();
    await expect(port.connect()).rejects.toMatchObject({ code: 'PG_POOL_EXHAUSTED' });
    lease.release(); await port.end();
  });
});
