import { isIP } from 'node:net';
import type { GatewayConfig } from './server.js';

export const OWNER_ORIGIN_ENV = Object.freeze({
  platform: 'INFINI_GATEWAY_PLATFORM_ORIGIN',
  course: 'INFINI_GATEWAY_COURSE_ORIGIN',
  coach: 'INFINI_GATEWAY_COACH_ORIGIN',
  device: 'INFINI_GATEWAY_DEVICE_ORIGIN',
  asset: 'INFINI_GATEWAY_ASSET_ORIGIN',
  'tv-api': 'INFINI_GATEWAY_TV_API_ORIGIN',
  ops: 'INFINI_GATEWAY_OPS_ORIGIN',
} as const);

export interface GatewayProcessConfig extends GatewayConfig {
  host: string;
  port: number;
  publicOrigin: string;
  origins: Record<keyof typeof OWNER_ORIGIN_ENV, string>;
}

export function parseGatewayOrigin(value: string): URL {
  if (!/^https?:\/\/[^\s/?#\\]+\/?$/.test(value)) throw new Error('Invalid gateway origin');
  let url: URL;
  try { url = new URL(value); } catch { throw new Error('Invalid gateway origin'); }
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password ||
      url.pathname !== '/' || url.search || url.hash) throw new Error('Gateway requires an explicit HTTP(S) origin');
  return url;
}

function required(env: NodeJS.ProcessEnv, name: string): string {
  const value = env[name]?.trim();
  if (!value) throw new Error(`Missing ${name}`);
  return value;
}

function integer(value: string, name: string, min: number, max: number): number {
  if (!/^\d+$/.test(value) || !Number.isSafeInteger(Number(value)) || Number(value) < min || Number(value) > max) {
    throw new Error(`Invalid ${name}`);
  }
  return Number(value);
}

/** Pure loader. No dotenv, address guessing, shared JSON config or fallback. */
export function loadGatewayConfig(env: NodeJS.ProcessEnv = process.env): GatewayProcessConfig {
  const origins = {} as GatewayProcessConfig['origins'];
  for (const [owner, name] of Object.entries(OWNER_ORIGIN_ENV)) {
    const value = required(env, name);
    try { parseGatewayOrigin(value); } catch { throw new Error(`Invalid ${name}`); }
    origins[owner as keyof typeof OWNER_ORIGIN_ENV] = value;
  }
  const publicOrigin = required(env, 'INFINI_GATEWAY_PUBLIC_ORIGIN');
  try { parseGatewayOrigin(publicOrigin); } catch { throw new Error('Invalid INFINI_GATEWAY_PUBLIC_ORIGIN'); }
  const host = required(env, 'INFINI_GATEWAY_HOST');
  if (!isIP(host)) throw new Error('INFINI_GATEWAY_HOST must be an explicit IP address');
  const port = integer(required(env, 'INFINI_GATEWAY_PORT'), 'INFINI_GATEWAY_PORT', 0, 65535);
  const timeoutMs = integer(env.INFINI_GATEWAY_TIMEOUT_MS?.trim() ?? '30000', 'INFINI_GATEWAY_TIMEOUT_MS', 1, 2_147_483_647);
  const streamTimeoutMs = integer(env.INFINI_GATEWAY_STREAM_TIMEOUT_MS?.trim() ?? '300000',
    'INFINI_GATEWAY_STREAM_TIMEOUT_MS', 1, 2_147_483_647);
  return { host, port, publicOrigin, origins, timeoutMs, streamTimeoutMs };
}
