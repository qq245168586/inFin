import { createHash, timingSafeEqual } from 'node:crypto';
import { isBrowserClient, type BrowserClient } from '../../domain/browser-session.js';
import type { AccessTokenContext, LegacyClientInput, PlatformSqlTransaction, PlatformVenueProfilePort } from './ports.js';

export const ACCESS_MS = 12 * 60 * 60 * 1000;
export const ABSOLUTE_MS = 15 * 24 * 60 * 60 * 1000;
export const trim = (s: unknown) => typeof s === 'string' ? s.trim() : '';
export const hash = (s: string) => createHash('sha256').update(s).digest('hex');
export function passwordDigest(password: string) {
  const value = String(password || '').trim();
  return /^[a-f0-9]{32}$/i.test(value) ? value.toLowerCase() : createHash('md5').update(value).digest('hex');
}
export function matches(a: string, b: string) {
  const x = Buffer.from(a); const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
}
export function normalizeClient(input: LegacyClientInput = 'editor-web'): 'coach-web' | 'editor-web' {
  const value = input && typeof input === 'object' ? String(input.client || input.clientType || input.client_type || 'editor-web') : input;
  return trim(value).toLowerCase() === 'coach-web' ? 'coach-web' : 'editor-web';
}
/** Old refresh uses session.client || requestedClient. Whitespace is truthy/bound. */
export function legacySessionClient(value: unknown): 'coach-web' | 'editor-web' | null {
  return value ? normalizeClient(typeof value === 'string' ? value : '') : null;
}
export function bearerClientAllowed(client: unknown, clients: string[], context?: AccessTokenContext): boolean {
  if (context && !('client' in context)) return false;
  const requested = context && 'client' in context ? normalizeClient(context.client) : undefined;
  if (client === null) return requested ? clients.includes(requested) : clients.some(c => c === 'coach-web' || c === 'editor-web');
  return typeof client === 'string' && clients.includes(client) && (!requested || requested === client);
}
export function normalizedClients(value: unknown): string[] {
  const source = Array.isArray(value) ? value : ['coach-web', 'editor-web'];
  const clients = [...new Set(source.map(v => normalizeClient(typeof v === 'string' ? v : '')))];
  return clients.length ? clients : ['coach-web', 'editor-web'];
}
export async function rows(tx: PlatformSqlTransaction, sql: string, values: readonly unknown[] = []) {
  return (await tx.query(sql, values)).rows;
}
export async function grants(tx: PlatformSqlTransaction, id: number | string): Promise<string[]> {
  const result = await rows(tx, 'SELECT client FROM user_client_grants WHERE user_id = $1 ORDER BY ordinal FOR SHARE', [id]);
  return result.length ? result.map(r => r.client) : ['coach-web', 'editor-web'];
}
export function allowed(user: any, clients: string[], client: BrowserClient) {
  return isBrowserClient(client) && clients.includes(client === 'coach-web' ? client : 'editor-web') &&
    (!['admin-web', 'ops-web'].includes(client) || user.role === 'superadmin') &&
    (user.role !== 'venue' || Boolean(user.venue_id));
}
export function safeId(value: unknown): number {
  const id = Number(value);
  if (!Number.isSafeInteger(id) || id <= 0) throw new Error('Invalid platform identifier');
  return id;
}
export async function publicSqlUserInfo(tx: PlatformSqlTransaction, venues: PlatformVenueProfilePort, user: any, clients: string[]): Promise<Record<string, any>> {
  const namespace = trim(user.account_namespace || user.username).toLowerCase() || '13689547720';
  const venueId = trim(user.venue_id);
  const venue = await venues.findVenue({ venueId, accountNamespace: namespace }, tx);
  const venueName = trim(venue?.name);
  const packages = await rows(tx, 'SELECT course_package_id FROM user_package_grants WHERE user_id = $1 ORDER BY ordinal FOR SHARE', [user.id]);
  return {
    id: safeId(user.id), username: user.username, nickname: user.nickname, avatar: user.avatar, gender: user.gender,
    accountNamespace: namespace, environmentLabel: venueName || trim(user.environment_label) || namespace,
    venueName, gymName: venueName,
    role: trim(user.role) || (['13689547720', 'zhiyou'].includes(trim(user.username)) ? 'superadmin' : 'venue'),
    venueId, coursePackageIds: packages.map(p => safeId(p.course_package_id)), allowedClients: clients
  };
}
