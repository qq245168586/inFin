import { isBrowserClient } from '../../domain/browser-session.js';
import type { PlatformSqlTransaction, PlatformUnitOfWork } from './ports.js';
import type { ProtectedFieldCodec } from './protected-fields.js';
import { legacySessionClient, normalizedClients, rows, safeId, trim } from './shared.js';

export interface LegacyPlatformSnapshot { users: Record<string, unknown>[]; authSessions: Record<string, unknown>[]; venues?: Record<string, unknown>[] }
const userMapped = new Set(['id', 'username', 'nickname', 'avatar', 'gender', 'accountNamespace', 'environmentLabel', 'role', 'venueId', 'lastLoginTime', 'passwordDigest', 'passwordPlain']);
const sessionMapped = new Set(['id', 'userId', 'browserClient', 'browserId', 'browserTokenHash', 'accessToken', 'refreshToken', 'tokenType']);
function timestamp(value: unknown): number {
  const ms = typeof value === 'string' ? Date.parse(value) : NaN;
  if (!Number.isSafeInteger(ms)) throw new Error('Invalid legacy session timestamp');
  return ms;
}
function text(value: unknown, nullable = true): string | null {
  if (value == null && nullable) return null;
  if (typeof value !== 'string') throw new Error('Invalid legacy text field');
  return value;
}
function record(value: unknown): asserts value is Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value) || Object.getPrototypeOf(value) !== Object.prototype) throw new Error('Expected a JSON source record');
}

/** Explicit offline maintenance operation. No seed, upsert, deletion or DDL. */
export class PostgresLegacySessionImporter {
  constructor(private readonly uow: PlatformUnitOfWork, private readonly protection: ProtectedFieldCodec) {}

  private async preserve(tx: PlatformSqlTransaction, entity: 'users' | 'authSessions' | 'venues', id: number | string, source: Record<string, unknown>, mapped: Set<string>) {
    for (const [field, value] of Object.entries(source)) {
      if (mapped.has(field)) continue;
      const envelope = this.protection.seal({ entity, id, field }, value);
      await tx.query('INSERT INTO platform_legacy_fields (entity_type, record_id, field_name, envelope) VALUES ($1, $2, $3, $4::jsonb)', [entity, id, field, JSON.stringify(envelope)]);
    }
  }

  async importSnapshot(snapshot: LegacyPlatformSnapshot): Promise<{ users: number; authSessions: number; venues?: number }> {
    if (!Array.isArray(snapshot?.users) || !Array.isArray(snapshot?.authSessions)) throw new Error('Explicit users and authSessions arrays required');
    return this.uow.transaction(async tx => {
      if (snapshot.venues !== undefined && !Array.isArray(snapshot.venues)) throw new Error('Explicit venues array required');
      for (const venue of snapshot.venues || []) {
        record(venue);
        const id = text(venue.id, false);
        if (!id || !trim(venue.name) || !trim(venue.accountNamespace)) throw new Error('Invalid legacy venue');
        await tx.query('INSERT INTO venues (id, name, account_namespace, theme_config, create_time, update_time) VALUES ($1, $2, $3, $4::jsonb, $5, $6)',
          [id, text(venue.name, false), trim(venue.accountNamespace).toLowerCase(), JSON.stringify(venue.themeConfig ?? {}), text(venue.createTime), text(venue.updateTime)]);
        await tx.query('INSERT INTO platform_namespace_owners(account_namespace,venue_id) VALUES($1,$2)', [trim(venue.accountNamespace).toLowerCase(), id]);
        await this.preserve(tx, 'venues', id, venue, new Set(['id', 'name', 'createTime', 'updateTime']));
      }
      for (const user of snapshot.users) {
        record(user);
        const id = safeId(user.id);
        const role = trim(user.role) || (['13689547720', 'zhiyou'].includes(trim(user.username)) ? 'superadmin' : 'venue');
        await tx.query(`INSERT INTO users (id, username, nickname, avatar, gender, account_namespace, environment_label, role, venue_id, last_login_time, user_type, create_time)
          VALUES ($1, $2, $3, $4, $5::jsonb, $6, $7, $8, $9, $10, $11, $12) RETURNING id`,
        [id, text(user.username, false), text(user.nickname), text(user.avatar), JSON.stringify(user.gender ?? null), text(user.accountNamespace), text(user.environmentLabel), role, text(user.venueId), text(user.lastLoginTime), text(user.userType), text(user.createTime)]);
        if (snapshot.venues && trim(user.venueId)) await tx.query('INSERT INTO user_venue_grants (user_id, venue_id, role) VALUES ($1, $2, $3)', [id, trim(user.venueId), role]);
        const envelope = Object.hasOwn(user, 'passwordPlain') ? this.protection.seal({ entity: 'users', id, field: 'passwordPlain' }, user.passwordPlain) : null;
        await tx.query('INSERT INTO user_credentials (user_id, password_digest, password_plain_envelope) VALUES ($1, $2, $3::jsonb)',
          [id, text(user.passwordDigest, false), envelope ? JSON.stringify(envelope) : null]);
        const clients = normalizedClients(user.allowedClients);
        for (let ordinal = 0; ordinal < clients.length; ordinal++) await tx.query('INSERT INTO user_client_grants (user_id, client, ordinal) VALUES ($1, $2, $3)', [id, clients[ordinal], ordinal]);
        const packageIds = Array.isArray(user.coursePackageIds)
          ? [...new Set(user.coursePackageIds.map(Number).filter(n => Number.isFinite(n) && n > 0))] : [];
        for (let ordinal = 0; ordinal < packageIds.length; ordinal++) await tx.query('INSERT INTO user_package_grants (user_id, course_package_id, ordinal) VALUES ($1, $2, $3)', [id, safeId(packageIds[ordinal]), ordinal]);
        // Preserve normalized source fields too, so order, duplicates and aliases are recoverable.
        const mapped = new Set(userMapped); mapped.delete('role');
        await this.preserve(tx, 'users', id, user, mapped);
      }
      for (const session of snapshot.authSessions) {
        record(session);
        const id = safeId(session.id); const userId = safeId(session.userId);
        if (session.kind != null && !['browser', 'bearer'].includes(String(session.kind))) throw new Error('Unsupported legacy session kind');
        const browser = session.kind === 'browser';
        if (browser && (!isBrowserClient(session.browserClient) || !/^[a-f0-9]{32}$/i.test(String(session.browserId)) || !/^[a-f0-9]{64}$/i.test(String(session.browserTokenHash)))) throw new Error('Invalid legacy browser session');
        await tx.query(`INSERT INTO auth_sessions
          (id, kind, client, browser_client, browser_id, browser_token_hash, user_id, access_token, refresh_token, token_type, created_at_ms, expires_at_ms, refresh_expires_at_ms)
          VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13) RETURNING id`,
        [id, browser ? 'browser' : 'bearer', browser ? text(session.client ?? session.browserClient, false) : legacySessionClient(session.client),
          browser ? session.browserClient : null, browser ? session.browserId : null, browser ? session.browserTokenHash : null,
          userId, text(session.accessToken, false), text(session.refreshToken ?? '', false), text(session.tokenType ?? 'Bearer', false),
          timestamp(session.createTime), timestamp(session.expiresAt), timestamp(session.refreshExpiresAt)]);
        const mapped = new Set(sessionMapped);
        if (!browser) for (const field of ['browserClient', 'browserId', 'browserTokenHash']) mapped.delete(field);
        await this.preserve(tx, 'authSessions', id, session, mapped);
      }
      // Explicit IDs do not advance PG identity sequences. Offline import must finish
      // this synchronization before any runtime writer is enabled. Gaps are harmless.
      await tx.query("SELECT setval(pg_get_serial_sequence('users', 'id'), COALESCE((SELECT MAX(id) FROM users), 1), EXISTS (SELECT 1 FROM users))");
      await tx.query("SELECT setval(pg_get_serial_sequence('auth_sessions', 'id'), COALESCE((SELECT MAX(id) FROM auth_sessions), 1), EXISTS (SELECT 1 FROM auth_sessions))");
      return { users: snapshot.users.length, authSessions: snapshot.authSessions.length, ...(snapshot.venues ? { venues: snapshot.venues.length } : {}) };
    });
  }

  /** Maintenance-only recovery API; never part of browser or legacy auth DTOs. */
  async readPreservedFields(entity: 'users' | 'authSessions' | 'venues', recordId: number | string): Promise<Record<string, unknown>> {
    const id = entity === 'venues' ? trim(recordId) : safeId(recordId);
    if (!id) throw new Error('Invalid preservation identifier');
    return this.uow.transaction(async tx => {
      const fields = await rows(tx, 'SELECT field_name, envelope FROM platform_legacy_fields WHERE entity_type = $1 AND record_id = $2 ORDER BY field_name', [entity, id]);
      return Object.fromEntries(fields.map(f => [f.field_name, this.protection.open({ entity, id, field: f.field_name }, f.envelope)]));
    });
  }

  /** After DDL upgrade and explicit venue import, promote previously encrypted
   * metadata into typed columns without changing credentials or public profiles. */
  async restoreAccountMetadata(): Promise<{ users: number }> {
    return this.uow.transaction(async tx => {
      const users = await rows(tx, 'SELECT * FROM users ORDER BY id FOR UPDATE');
      for (const user of users) {
        const id = safeId(user.id);
        const fields = await rows(tx, "SELECT field_name, envelope FROM platform_legacy_fields WHERE entity_type = 'users' AND record_id = $1 AND field_name IN ('userType', 'createTime')", [String(id)]);
        const metadata: Record<string, unknown> = {};
        for (const field of fields) metadata[field.field_name] = this.protection.open({ entity: 'users', id, field: field.field_name }, field.envelope);
        await tx.query('UPDATE users SET user_type = COALESCE(user_type, $1), create_time = COALESCE(create_time, $2) WHERE id = $3', [text(metadata.userType), text(metadata.createTime), id]);
        if (trim(user.venue_id)) await tx.query('INSERT INTO user_venue_grants (user_id, venue_id, role) VALUES ($1, $2, $3) ON CONFLICT (user_id) DO UPDATE SET venue_id = EXCLUDED.venue_id, role = EXCLUDED.role', [id, trim(user.venue_id), user.role]);
      }
      return { users: users.length };
    });
  }
}
