import type { Pool, PoolClient, QueryConfig, QueryResultRow } from 'pg';
import { PgUnitOfWorkError, type PgPoolPort } from './unit-of-work.js';

/** Keep pg overloads and lifecycle events out of the repository injection port. */
export function adaptPgPool(pool: Pool, limit: number): PgPoolPort {
  let leased = 0;
  let idleErrors = 0;
  pool.on('error', () => { idleErrors += 1; });
  return {
    idleErrorCount: () => idleErrors,
    async connect() {
      // Bound waiting work as well as physical clients; do not grow pg's FIFO queue.
      if (leased >= limit) throw new PgUnitOfWorkError('PG_POOL_EXHAUSTED');
      leased += 1;
      let client: PoolClient;
      try { client = await pool.connect(); }
      catch (error) { leased -= 1; throw error; }
      let released = false;
      let connectionError: Error | undefined;
      const onError = (error: Error) => { connectionError = error; };
      client.on('error', onError);
      return {
        async query<R extends QueryResultRow>(sql: string, params?: readonly unknown[]) {
          if (released) throw new PgUnitOfWorkError('PG_TRANSACTION_CLOSED');
          if (connectionError) throw connectionError;
          // pg 8.23 supports queryMode; @types/pg has not exposed it yet.
          const query: QueryConfig & { queryMode: 'extended' } = {
            text: sql, values: params ? [...params] : [], queryMode: 'extended',
          };
          return client.query<R>(query);
        },
        release(destroy = false) {
          if (released) return;
          released = true;
          try { client.release(destroy || Boolean(connectionError)); }
          finally { leased -= 1; client.removeListener('error', onError); }
        },
      };
    },
    end: () => pool.end(),
  };
}
