import { AsyncLocalStorage } from 'node:async_hooks';
import type { QueryResult, QueryResultRow } from 'pg';
import type { PgTimeouts } from './config.js';

export interface PgExecutor {
  query<R extends QueryResultRow = QueryResultRow>(sql: string, params?: readonly unknown[]): Promise<QueryResult<R>>;
}
/** Driver injection port. Repositories receive only PgExecutor. */
export interface PgClientPort extends PgExecutor {
  release(destroy?: boolean): void;
}
export interface PgPoolPort {
  connect(signal?: AbortSignal): Promise<PgClientPort>;
  end(): Promise<void>;
  idleErrorCount?(): number;
  poolStats?(): PgPoolStats;
}
export interface PgPoolStats {
  connectionLimit: number; queueLimit: number; inUse: number; waiting: number;
  queueRejected: number; acquireTimeouts: number; lateDisposals: number; disposalErrors: number;
}
export type PgOutcome = 'not-committed' | 'committed' | 'unknown';
export class PgUnitOfWorkError extends Error {
  constructor(public readonly code: string, public readonly outcome: PgOutcome = 'not-committed', cause?: unknown) {
    super(code, { cause }); this.name = 'PgUnitOfWorkError';
  }
}
type Context = { active: boolean; failed: boolean; failure?: unknown };
const transactionContext = new AsyncLocalStorage<Context>();
function poison(context: Context, failure: unknown): void {
  if (!context.failed) { context.failed = true; context.failure = failure; }
}

function deadline<T>(work: Promise<T>, milliseconds: number, onTimeout?: () => void): Promise<T> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      onTimeout?.(); reject(new PgUnitOfWorkError('PG_TIMEOUT'));
    }, milliseconds);
    work.then(value => { clearTimeout(timer); resolve(value); }, error => { clearTimeout(timer); reject(error); });
  });
}

class ClientLease {
  discarded = false;
  readonly cleanupErrors: unknown[] = [];
  constructor(readonly client: PgClientPort, readonly timeoutMs: number) {}
  discard(): void {
    if (this.discarded) return;
    this.discarded = true;
    try { this.client.release(true); } catch (error) { this.cleanupErrors.push(error); }
  }
  query<R extends QueryResultRow = QueryResultRow>(sql: string, params?: readonly unknown[]): Promise<QueryResult<R>> {
    return deadline(Promise.resolve().then(() => this.client.query<R>(sql, params)), this.timeoutMs, () => this.discard())
      .catch(error => {
        // Server cancellation and broken transports must not return to the idle pool.
        const code = typeof error?.code === 'string' ? error.code : '';
        if (code === '57014' || code.startsWith('08') || ['57P01', '57P02', '57P03', 'ECONNRESET', 'EPIPE'].includes(code)) this.discard();
        throw error;
      });
  }
  release(): void { if (!this.discarded) this.client.release(); }
}

export interface PgHealth { ok: boolean; latencyMs: number; code?: string; idleErrorCount?: number; pool?: PgPoolStats }

/** A local, single-client transaction; never retries business work. */
export class PgUnitOfWork {
  private closed = false;
  private closing?: Promise<void>;
  private readonly running = new Set<Promise<unknown>>();
  constructor(private readonly pool: PgPoolPort, private readonly timeouts: PgTimeouts) {
    for (const key of ['acquireTimeoutMs', 'operationTimeoutMs', 'transactionTimeoutMs'] as const) {
      const value = timeouts[key];
      if (!Number.isSafeInteger(value) || value < 1 || value > 2_147_483_647) throw new Error('Invalid PostgreSQL timeout');
    }
  }
  private track<T>(work: Promise<T>): Promise<T> {
    this.running.add(work);
    void work.then(() => this.running.delete(work), () => this.running.delete(work));
    return work;
  }
  private async acquire(): Promise<ClientLease> {
    let expired = false;
    const controller = new AbortController();
    const acquisition = this.pool.connect(controller.signal).then(client => {
      const lease = new ClientLease(client, this.timeouts.operationTimeoutMs);
      if (expired) lease.discard();
      return lease;
    });
    return deadline(acquisition, this.timeouts.acquireTimeoutMs, () => {
      expired = true;
      controller.abort(new PgUnitOfWorkError('PG_TIMEOUT'));
    });
  }
  transaction<T>(work: (tx: PgExecutor) => Promise<T>): Promise<T> {
    const parent = transactionContext.getStore();
    if (parent) {
      const error = new PgUnitOfWorkError(parent.active ? 'PG_NESTED_TRANSACTION' : 'PG_TRANSACTION_CLOSED');
      poison(parent, error); return Promise.reject(error);
    }
    if (this.closed) return Promise.reject(new PgUnitOfWorkError('PG_CLOSED'));
    return this.track(this.runTransaction(work));
  }
  private async runTransaction<T>(work: (tx: PgExecutor) => Promise<T>): Promise<T> {
    const lease = await this.acquire();
    const context: Context = { active: true, failed: false };
    const pending = new Set<Promise<unknown>>();
    let begun = false;
    let committing = false;
    let committed = false;
    let failed = false;
    let failure: unknown;
    let result: T;
    const executor: PgExecutor = Object.freeze({
      query: <R extends QueryResultRow = QueryResultRow>(sql: string, params?: readonly unknown[]): Promise<QueryResult<R>> => {
        const operation = (async () => {
          if (!context.active) throw new PgUnitOfWorkError('PG_TRANSACTION_CLOSED');
          if (context.failed) throw context.failure;
          // The driver forces extended protocol (one statement). Grants remain the security boundary.
          if (typeof sql !== 'string' || !/^\s*(WITH|SELECT|INSERT|UPDATE|DELETE)\b/i.test(sql)) throw new PgUnitOfWorkError('PG_UNSAFE_STATEMENT');
          return lease.query<R>(sql, params);
        })();
        pending.add(operation);
        void operation.then(() => pending.delete(operation), error => { poison(context, error); pending.delete(operation); });
        return operation;
      },
    });
    try {
      const begin = await lease.query('BEGIN');
      if (begin.command !== 'BEGIN') throw new PgUnitOfWorkError('PG_BEGIN_FAILED');
      begun = true;
      result = await transactionContext.run(context, () => deadline(
        Promise.resolve().then(() => work(executor)), this.timeouts.transactionTimeoutMs,
        () => { context.active = false; lease.discard(); },
      ));
      context.active = false;
      await Promise.allSettled([...pending]);
      if (context.failed) throw context.failure;
      committing = true;
      const commit = await lease.query('COMMIT');
      if (commit.command === 'ROLLBACK') throw new PgUnitOfWorkError('PG_COMMIT_ROLLED_BACK');
      if (commit.command !== 'COMMIT') throw new PgUnitOfWorkError('PG_COMMIT_UNKNOWN', 'unknown');
      committed = true;
    } catch (error) {
      failed = true; failure = error; context.active = false;
      if (committing) {
        // Missing COMMIT acknowledgement cannot establish whether the write took effect.
        failure = error instanceof PgUnitOfWorkError && error.code === 'PG_COMMIT_ROLLED_BACK'
          ? error : new PgUnitOfWorkError('PG_COMMIT_UNKNOWN', 'unknown', error);
        lease.discard();
      } else if (!begun) {
        lease.discard();
      } else if (!lease.discarded) {
        await Promise.allSettled([...pending]);
        if (!lease.discarded) {
          try {
            const rollback = await lease.query('ROLLBACK');
            if (rollback.command !== 'ROLLBACK') throw new PgUnitOfWorkError('PG_ROLLBACK_FAILED');
          } catch (rollbackError) {
            failure = new AggregateError([error, rollbackError], 'PostgreSQL transaction and rollback failed');
            lease.discard();
          }
        }
      }
    } finally {
      context.active = false;
      try { lease.release(); }
      catch (releaseError) {
        lease.discard();
        const wrapped = new PgUnitOfWorkError('PG_RELEASE_FAILED', committed ? 'committed' : 'not-committed', releaseError);
        failure = failed ? new AggregateError([failure, wrapped], 'PostgreSQL transaction cleanup failed') : wrapped;
        failed = true;
      }
      if (lease.cleanupErrors.length) {
        failure = new AggregateError([...(failed ? [failure] : []), ...lease.cleanupErrors], 'PostgreSQL client disposal failed');
        failed = true;
      }
    }
    if (failed) throw failure;
    return result!;
  }
  healthCheck(): Promise<PgHealth> { return this.track(this.checkHealth()); }
  private async checkHealth(): Promise<PgHealth> {
    const start = performance.now();
    let lease: ClientLease | undefined;
    try {
      if (this.closed) throw new PgUnitOfWorkError('PG_CLOSED');
      lease = await this.acquire();
      await lease.query('SELECT 1');
      lease.release();
      return { ok: true, latencyMs: performance.now() - start, idleErrorCount: this.pool.idleErrorCount?.(), pool: this.pool.poolStats?.() };
    } catch (error) {
      lease?.discard();
      return { ok: false, latencyMs: performance.now() - start, idleErrorCount: this.pool.idleErrorCount?.(), pool: this.pool.poolStats?.(),
        code: error instanceof PgUnitOfWorkError ? error.code : 'PG_UNAVAILABLE' };
    }
  }
  close(): Promise<void> {
    if (transactionContext.getStore()?.active) return Promise.reject(new PgUnitOfWorkError('PG_CLOSE_IN_TRANSACTION'));
    if (!this.closing) {
      this.closed = true;
      this.closing = (async () => {
        await Promise.allSettled([...this.running]);
        await deadline(Promise.resolve().then(() => this.pool.end()), this.timeouts.operationTimeoutMs);
      })();
    }
    return this.closing;
  }
}
