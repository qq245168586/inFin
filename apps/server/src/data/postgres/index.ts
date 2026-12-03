import { Pool } from 'pg';
import { validatePgConfig, type PgConfig } from './config.js';
import { adaptPgPool } from './driver.js';
import { PgUnitOfWork } from './unit-of-work.js';

export { validatePgConfig } from './config.js';
export type { PgConfig, PgTimeouts } from './config.js';
export { PgUnitOfWork, PgUnitOfWorkError } from './unit-of-work.js';
export type { PgExecutor, PgClientPort, PgPoolPort, PgHealth, PgOutcome } from './unit-of-work.js';

/** Explicit configuration; no connection, schema mutation or legacy-store import. */
export function createPgUnitOfWork(config: PgConfig): PgUnitOfWork {
  const { poolOptions, timeouts } = validatePgConfig(config);
  return new PgUnitOfWork(adaptPgPool(new Pool(poolOptions), poolOptions.max!), timeouts);
}
export { createPgUnitOfWork as createPostgresUnitOfWork };
