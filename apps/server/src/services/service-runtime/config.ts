import type { PgConfig } from '../../data/postgres/config.js';
import { validatePgConfig } from '../../data/postgres/config.js';
import { InternalRpcClient, validateInternalToken } from './internal.js';

export const SERVICE_NAMES = ['platform', 'course', 'coach', 'device', 'asset', 'tv-api', 'ops'] as const;
export type ServiceName = typeof SERVICE_NAMES[number];
export const DATABASE_OWNERS = ['platform', 'course', 'coach', 'device', 'asset'] as const;
export interface OwnerProcessConfig {
  name: ServiceName; host: '127.0.0.1' | '::1'; port: number; publicOrigin: string;
  internalToken: string; pg?: PgConfig; env: NodeJS.ProcessEnv;
}
export function requiredConfiguration(env: NodeJS.ProcessEnv, name: string): string {
  const value = env[name];
  if (typeof value !== 'string' || !value.trim()) throw new Error(`Missing ${name}`);
  return value;
}
function integer(value: string, name: string, allowZero = false, max = 65535) {
  const number = Number(value);
  if (!/^\d+$/.test(value) || !Number.isSafeInteger(number) || number < (allowZero ? 0 : 1) || number > max) throw new Error(`Invalid ${name}`);
  return number;
}
/** No dotenv, default production address, schema creation or JSON fallback. */
export function loadOwnerProcessConfig(env: NodeJS.ProcessEnv = process.env): OwnerProcessConfig {
  const name = requiredConfiguration(env, 'INFINI_SERVICE_NAME') as ServiceName;
  if (!SERVICE_NAMES.includes(name)) throw new Error('Unknown service owner');
  const host = requiredConfiguration(env, 'INFINI_SERVICE_BIND_HOST');
  if (host !== '127.0.0.1' && host !== '::1') throw new Error('Owner must bind numeric loopback behind the gateway');
  const internalToken = requiredConfiguration(env, 'INFINI_INTERNAL_TOKEN'); validateInternalToken(internalToken);
  const publicOrigin = requiredConfiguration(env, 'INFINI_PUBLIC_ORIGIN');
  const url = new URL(publicOrigin);
  if (!/^https?:\/\/[^\s/?#\\]+\/?$/.test(publicOrigin) || url.username || url.password) throw new Error('Invalid public origin');
  const config: OwnerProcessConfig = { name, host, internalToken, publicOrigin,
    port: integer(requiredConfiguration(env, 'INFINI_SERVICE_PORT'), 'INFINI_SERVICE_PORT', true), env: { ...env } };
  if (DATABASE_OWNERS.includes(name as typeof DATABASE_OWNERS[number])) {
    config.pg = { host: requiredConfiguration(env, 'INFINI_DB_HOST'),
      port: integer(requiredConfiguration(env, 'INFINI_DB_PORT'), 'INFINI_DB_PORT'),
      database: requiredConfiguration(env, 'INFINI_DB_NAME'), user: requiredConfiguration(env, 'INFINI_DB_USER'),
      password: requiredConfiguration(env, 'INFINI_DB_PASSWORD'),
      connectionLimit: integer(env.INFINI_DB_POOL_SIZE ?? '5', 'INFINI_DB_POOL_SIZE', false, 2_147_483_647),
      ...(env.INFINI_DB_TLS_CA ? { tls: { ca: env.INFINI_DB_TLS_CA } } : {}),
      allowInsecureLoopback: env.INFINI_DB_ALLOW_INSECURE_LOOPBACK === '1' };
    validatePgConfig(config.pg);
  }
  return config;
}

export function ownerRpc(config: OwnerProcessConfig, owner: ServiceName): InternalRpcClient {
  const key = `INFINI_OWNER_${owner.replaceAll('-', '_').toUpperCase()}_ORIGIN`;
  return new InternalRpcClient({ origin: requiredConfiguration(config.env, key), token: config.internalToken });
}
