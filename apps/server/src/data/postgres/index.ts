import { Pool } from 'pg';
import { validatePgConfig, type PgConfig } from './config.js';
import { adaptPgPool } from './driver.js';
import { PgUnitOfWork } from './unit-of-work.js';

export { validatePgConfig } from './config.js';
export type { PgConfig, PgTimeouts } from './config.js';
export { PgUnitOfWork, PgUnitOfWorkError } from './unit-of-work.js';
export type { PgExecutor, PgClientPort, PgPoolPort, PgPoolStats, PgHealth, PgOutcome } from './unit-of-work.js';

/** Explicit configuration; no connection, schema mutation or legacy-store import. */
export function createPgUnitOfWork(config: PgConfig): PgUnitOfWork {
  const { poolOptions, timeouts, acquireQueueLimit } = validatePgConfig(config);
  return new PgUnitOfWork(adaptPgPool(new Pool(poolOptions), poolOptions.max!, {
    queueLimit: acquireQueueLimit, acquireTimeoutMs: timeouts.acquireTimeoutMs,
  }), timeouts);
}
export { createPgUnitOfWork as createPostgresUnitOfWork };
