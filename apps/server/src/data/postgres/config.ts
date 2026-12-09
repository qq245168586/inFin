import type { PoolConfig } from 'pg';

export interface PgConfig {
  host: string;
  port: number;
  user: string;
  password: string;
  database: string;
  tls?: { ca?: string; cert?: string; key?: string };
  allowInsecureLoopback?: boolean;
  connectionLimit?: number;
  connectTimeoutMs?: number;
  acquireTimeoutMs?: number;
  acquireQueueLimit?: number;
  operationTimeoutMs?: number;
  transactionTimeoutMs?: number;
}
export interface PgTimeouts {
  acquireTimeoutMs: number;
  operationTimeoutMs: number;
  transactionTimeoutMs: number;
}

function positive(value: number | undefined, fallback: number, name: string): number {
  const result = value ?? fallback;
  if (!Number.isSafeInteger(result) || result < 1 || result > 2_147_483_647) throw new Error(`Invalid PostgreSQL ${name}`);
  return result;
}

export function validatePgConfig(config: PgConfig): { poolOptions: PoolConfig; timeouts: PgTimeouts; acquireQueueLimit: number } {
  for (const name of ['host', 'user', 'password', 'database'] as const) {
    if (typeof config[name] !== 'string' || !config[name].trim()) throw new Error(`PostgreSQL ${name} is required`);
  }
  if (['postgres', 'root'].includes(config.user.trim().toLowerCase())) throw new Error('PostgreSQL runtime requires a dedicated non-administrative role');
  if (!Number.isInteger(config.port) || config.port < 1 || config.port > 65535) throw new Error('PostgreSQL port is required');
  const socket = config.host.startsWith('/');
  const insecureLoopback = config.allowInsecureLoopback === true && ['127.0.0.1', '::1'].includes(config.host);
  if (socket && config.tls) throw new Error('PostgreSQL Unix sockets do not use TLS');
  if (!socket && !config.tls && !insecureLoopback) throw new Error('PostgreSQL TCP requires verified TLS');
  const connectionLimit = positive(config.connectionLimit, 5, 'connection limit');
  const acquireQueueLimit = config.acquireQueueLimit ?? Math.min(connectionLimit * 4, 64);
  if (!Number.isSafeInteger(acquireQueueLimit) || acquireQueueLimit < 0 || acquireQueueLimit > 65_536) throw new Error('Invalid PostgreSQL acquisition queue limit');
  const timeouts = {
    acquireTimeoutMs: positive(config.acquireTimeoutMs, 5_000, 'acquisition timeout'),
    operationTimeoutMs: positive(config.operationTimeoutMs, 10_000, 'operation timeout'),
    transactionTimeoutMs: positive(config.transactionTimeoutMs, 30_000, 'transaction timeout'),
  };
  return {
    timeouts, acquireQueueLimit,
    poolOptions: {
      host: config.host, port: config.port, user: config.user, password: config.password, database: config.database,
      ssl: config.tls ? { ca: config.tls.ca, cert: config.tls.cert, key: config.tls.key, rejectUnauthorized: true } : false,
      max: connectionLimit,
      connectionTimeoutMillis: positive(config.connectTimeoutMs, 5_000, 'connection timeout'),
      idleTimeoutMillis: 30_000, keepAlive: true,
      statement_timeout: timeouts.operationTimeoutMs,
      idle_in_transaction_session_timeout: timeouts.transactionTimeoutMs,
      // Do not inherit PGOPTIONS (role/search_path changes) from the host process.
      options: '-c timezone=UTC', application_name: 'infini', client_encoding: 'UTF8',
    },
  };
}
