import type { Pool, PoolClient, QueryConfig, QueryResultRow } from 'pg';
import { PgUnitOfWorkError, type PgClientPort, type PgPoolPort } from './unit-of-work.js';

type Acquisition = { start(): void; fail(error: unknown): void };

/** Keep pg overloads and lifecycle events out of the repository injection port. */
export function adaptPgPool(pool: Pool, limit: number, options: { queueLimit?: number; acquireTimeoutMs?: number } = {}): PgPoolPort {
  const queueLimit = options.queueLimit ?? Math.min(limit * 4, 64);
  const acquireTimeoutMs = options.acquireTimeoutMs ?? 5_000;
  if (!Number.isSafeInteger(limit) || limit < 1 || limit > 2_147_483_647
    || !Number.isSafeInteger(queueLimit) || queueLimit < 0 || queueLimit > 65_536
    || !Number.isSafeInteger(acquireTimeoutMs) || acquireTimeoutMs < 1 || acquireTimeoutMs > 2_147_483_647) throw new Error('Invalid PostgreSQL pool acquisition limits');
  let leased = 0;
  let idleErrors = 0;
  let closed = false, closing: Promise<void> | undefined;
  let queueRejected = 0, acquireTimeouts = 0, lateDisposals = 0, disposalErrors = 0;
  const waiting = new Set<Acquisition>(), pending = new Set<Acquisition>();
  pool.on('error', () => { idleErrors += 1; });
  const releaseSlot = () => {
    leased--;
    while (!closed && leased < limit && waiting.size) waiting.values().next().value!.start();
  };
  const wrap = (client: PoolClient): PgClientPort => {
    let released = false;
    let connectionError: Error | undefined;
    const onError = (error: Error) => { connectionError = error; };
    client.on('error', onError);
    return {
      async query<R extends QueryResultRow>(sql: string, params?: readonly unknown[]) {
        if (released) throw new PgUnitOfWorkError('PG_TRANSACTION_CLOSED');
        if (connectionError) throw connectionError;
        const query: QueryConfig & { queryMode: 'extended' } = {
          text: sql, values: params ? [...params] : [], queryMode: 'extended',
        };
        return client.query<R>(query);
      },
      release(destroy = false) {
        if (released) return;
        released = true;
        try { client.release(destroy || Boolean(connectionError)); }
        catch (error) { disposalErrors++; throw error; }
        finally { client.removeListener('error', onError); releaseSlot(); }
      },
    };
  };
  return {
    idleErrorCount: () => idleErrors,
    poolStats: () => ({ connectionLimit: limit, queueLimit, inUse: leased, waiting: waiting.size,
      queueRejected, acquireTimeouts, lateDisposals, disposalErrors }),
    async connect(signal?: AbortSignal) {
      if (closed) throw new PgUnitOfWorkError('PG_CLOSED');
      const aborted = () => new PgUnitOfWorkError(signal?.reason instanceof PgUnitOfWorkError && signal.reason.code === 'PG_TIMEOUT' ? 'PG_TIMEOUT' : 'PG_ACQUIRE_ABORTED');
      if (signal?.aborted) throw aborted();
      if (leased >= limit && waiting.size >= queueLimit) {
        queueRejected++; throw new PgUnitOfWorkError('PG_POOL_EXHAUSTED');
      }
      return new Promise<PgClientPort>((resolve, reject) => {
        let settled = false;
        const expiresAt = performance.now() + acquireTimeoutMs;
        const finish = () => {
          settled = true; clearTimeout(timer); signal?.removeEventListener('abort', onAbort);
          waiting.delete(request); pending.delete(request);
        };
        const request: Acquisition = {
          fail(error) {
            if (settled) return;
            if (error instanceof PgUnitOfWorkError && error.code === 'PG_TIMEOUT') acquireTimeouts++;
            finish(); reject(error);
          },
          start() {
            waiting.delete(request);
            if (settled) return;
            if (performance.now() >= expiresAt) { request.fail(new PgUnitOfWorkError('PG_TIMEOUT')); return; }
            leased++;
            // Keep the slot reserved until an uninterruptible pg.connect settles.
            // An expired waiter must never grow pg's own unbounded FIFO or run work.
            void (async () => {
              let client: PoolClient;
              try { client = await pool.connect(); }
              catch (error) { request.fail(error); releaseSlot(); return; }
              if (!settled && performance.now() >= expiresAt) request.fail(new PgUnitOfWorkError('PG_TIMEOUT'));
              if (settled) {
                lateDisposals++;
                try { client.release(true); } catch { disposalErrors++; }
                finally { releaseSlot(); }
                return;
              }
              const lease = wrap(client);
              finish(); resolve(lease);
            })();
          },
        };
        const onAbort = () => request.fail(aborted());
        // One budget includes both queue residence and the underlying connect.
        const timer = setTimeout(() => request.fail(new PgUnitOfWorkError('PG_TIMEOUT')), acquireTimeoutMs);
        pending.add(request); signal?.addEventListener('abort', onAbort, { once: true });
        if (leased < limit) request.start(); else waiting.add(request);
      });
    },
    end() {
      if (!closing) {
        closed = true;
        for (const request of pending) request.fail(new PgUnitOfWorkError('PG_CLOSED'));
        closing = Promise.resolve().then(() => pool.end());
      }
      return closing;
    },
  };
}
