import { randomBytes } from 'node:crypto';
import { describe, it, expect, vi } from 'vitest';
import { AesGcmProtectedFields, PostgresBrowserSessionAdapter, PostgresConsoleAuthAdapter, PostgresLegacySessionImporter } from '../src/services/platform-auth/index.js';
import type { PlatformSqlTransaction, PlatformUnitOfWork } from '../src/services/platform-auth/ports.js';
import { ACCESS_MS, ABSOLUTE_MS, hash, normalizeClient, passwordDigest } from '../src/services/platform-auth/shared.js';

const now = Date.UTC(2026, 0, 1);
const user = { id: '7', username: 'venue', role: 'venue', venue_id: 'v1', nickname: 'Name', gender: 1 };
const browser = { id: '93', kind: 'browser', browser_client: 'course-web', browser_id: 'a'.repeat(32), access_token: 'internal', user_id: '7', expires_at_ms: String(now + 1000), refresh_expires_at_ms: String(now + ABSOLUTE_MS) };
const bearer = { ...browser, kind: 'bearer', client: 'editor-web', browser_client: null, refresh_token: 'refresh' };

/** Scripted pg port, not a database emulator; true SQL/locking is a separate gate. */
function fixture(options: { session?: any; account?: any; clients?: string[]; failure?: Error } = {}) {
  const session = options.session ?? browser; const account = options.account ?? user;
  const protection = new AesGcmProtectedFields(randomBytes(32), 'unit');
  const envelope = protection.seal({ entity: 'users', id: 7, field: 'passwordPlain' }, 'old-password');
  const query = vi.fn(async (sql: string, values: readonly any[] = []) => {
    if (options.failure) throw options.failure;
    expect(sql).not.toContain('?');
    let result: any[] = [];
    if (sql.startsWith('SELECT user_id FROM auth_sessions')) result = [{ user_id: '7' }];
    else if (sql.startsWith('SELECT * FROM auth_sessions')) result = [{ ...session }];
    else if (sql.startsWith('SELECT * FROM users')) result = [{ ...account }];
    else if (sql.includes('FROM user_credentials')) result = [{ password_digest: passwordDigest('old-password'), password_plain_envelope: envelope }];
    else if (sql.includes('FROM user_client_grants')) result = (options.clients ?? ['coach-web', 'editor-web']).map(client => ({ client }));
    else if (sql.includes('FROM user_package_grants')) result = [{ course_package_id: '5' }, { course_package_id: '3' }];
    else if (sql.startsWith('INSERT INTO auth_sessions') && sql.includes("VALUES ('browser'")) result = [{ ...browser, browser_id: values[1], expires_at_ms: values[6] }];
    else if (sql.startsWith('INSERT INTO auth_sessions') && sql.includes("VALUES ('bearer'")) result = [{ access_token: values[2], refresh_token: values[3], token_type: 'Bearer' }];
    return { rows: result, rowCount: result.length, command: '', oid: 0, fields: [] };
  });
  const tx = { query } as unknown as PlatformSqlTransaction;
  const transaction = vi.fn(async (work: any) => work(tx));
  const uow: PlatformUnitOfWork = { transaction };
  const venues = { findVenue: vi.fn(async () => ({ name: 'Venue' })) };
  return { query, transaction, uow, protection, venues,
    browser: new PostgresBrowserSessionAdapter(uow, venues, () => now),
    console: new PostgresConsoleAuthAdapter(uow, venues, protection, () => now),
    importer: new PostgresLegacySessionImporter(uow, protection) };
}

describe('platform PostgreSQL adapters / unit contracts', () => {
  it('constructs without SQL, seeds or connection ownership', () => {
    const f = fixture(); expect(f.query).not.toHaveBeenCalled(); expect(f.transaction).not.toHaveBeenCalled();
  });
  it.each([
    [' COACH-WEB ', 'coach-web'], ['admin-web', 'editor-web'], ['anything', 'editor-web'],
    [{ clientType: 'coach-web' }, 'coach-web'], [{ client_type: 'coach-web' }, 'coach-web'],
    [{ client: 'editor-web', clientType: 'coach-web' }, 'editor-web']
  ])('preserves legacy client and payload aliases %j', (input, expected) => expect(normalizeClient(input as any)).toBe(expected));
  it('accepts trimmed plaintext and prehashed MD5 without rehashing', () => {
    const md5 = passwordDigest('old-password');
    expect(passwordDigest(' old-password ')).toBe(md5);
    expect(passwordDigest(md5.toUpperCase())).toBe(md5);
  });
  it('browser login stores only Cookie hash and returns the safe profile', async () => {
    const f = fixture(); const result: any = await f.browser.login('course-web', ' venue ', 'old-password', 'previous');
    expect(result.token).toMatch(/^[a-f0-9]{64}$/);
    expect(result.data).toMatchObject({ coursePackageIds: [5, 3], token_type: 'Session', venueName: 'Venue' });
    expect(result.data).not.toHaveProperty('password');
    const insert = f.query.mock.calls.find(([sql]) => sql.startsWith('INSERT INTO auth_sessions'))!;
    expect(insert[0]).toContain('RETURNING'); expect(insert[1][2]).toBe(hash(result.token));
    expect(insert[1]).not.toContain(result.token);
  });
  it('returns legacy login DTO and only replaces same-client Bearer rows', async () => {
    const f = fixture(); const result: any = await f.console.loginConsoleUser('venue', 'old-password', { client_type: 'coach-web' });
    expect(result.user).toMatchObject({ id: 7, password: 'old-password', coursePackageIds: [5, 3] });
    expect(result.token).toMatchObject({ token_type: 'Bearer', expires_in: 43200 });
    expect(result.token.access_token).toMatch(/^[A-Za-z0-9_-]{32}$/);
    expect(f.query.mock.calls.find(([sql]) => sql.startsWith('DELETE'))).toEqual(["DELETE FROM auth_sessions WHERE kind = 'bearer' AND user_id = $1 AND client = $2", ['7', 'coach-web']]);
  });
  it('does not expose password in superadmin or browser identities', async () => {
    const f = fixture({ account: { ...user, role: 'superadmin' }, session: bearer });
    expect(await f.console.getUserByAccessToken('internal')).not.toHaveProperty('password');
    const b = fixture(); expect(await b.console.getUserByAccessToken('internal', { browserClient: 'course-web' })).not.toHaveProperty('password');
  });
  it.each([undefined, { client: 'editor-web' }, { browserClient: 'admin-web' }, { browserClient: 'coach-web' }, { browserClient: 'ops-web' }])('rejects browser internal token without exact context %j', async context => {
    expect(await fixture().console.getUserByAccessToken('internal', context as any)).toBeNull();
  });
  it('checks revoked permissions on token identity and browser renewal', async () => {
    const f = fixture({ clients: ['coach-web'] });
    expect(await f.console.getUserByAccessToken('internal', { browserClient: 'course-web' })).toBeNull();
    expect(await f.browser.resolve('course-web', 'cookie', true)).toEqual({ error: 'SESSION_EXPIRED' });
  });
  it('rejects legacy token in browser context or a different legacy client', async () => {
    const f = fixture({ session: bearer });
    expect(await f.console.getUserByAccessToken('internal', { browserClient: 'course-web' })).toBeNull();
    expect(await f.console.getUserByAccessToken('internal', { client: 'coach-web' })).toBeNull();
    expect(await f.console.getUserByAccessToken('internal', { client: 'course-web' })).toHaveProperty('id', 7);
  });
  it('retains legacy error DTOs for client and venue denial', async () => {
    expect(await fixture({ clients: ['coach-web'] }).console.loginConsoleUser('venue', 'old-password')).toEqual({ error: 'CLIENT_NOT_ALLOWED' });
    expect(await fixture({ account: { ...user, venue_id: '' } }).console.loginConsoleUser('venue', 'old-password')).toEqual({ error: 'VENUE_NOT_BOUND' });
  });
  it('never accepts an empty refresh token or password', async () => {
    const f = fixture(); expect(await f.console.refreshConsoleUser(' ')).toBeNull();
    expect(await f.console.loginConsoleUser('venue', '')).toBeNull(); expect(f.query).not.toHaveBeenCalled();
  });
  it('rotates bearer refresh token with a fresh fifteen-day deadline', async () => {
    const f = fixture({ session: bearer });
    const dto: any = await f.console.refreshConsoleUser(' refresh ', 'editor-web');
    expect(dto.access_token).not.toBe('internal'); expect(dto.refresh_token).not.toBe('refresh');
    const insert = f.query.mock.calls.find(([sql]) => sql.startsWith('INSERT'))!;
    expect(insert[1].slice(-2)).toEqual([now + ACCESS_MS, now + ABSOLUTE_MS]);
  });
  it('denies wrong refresh client without rotating', async () => {
    const f = fixture({ session: bearer });
    expect(await f.console.refreshConsoleUser('refresh', 'coach-web')).toEqual({ error: 'CLIENT_NOT_ALLOWED' });
    expect(f.query.mock.calls.some(([sql]) => sql.startsWith('INSERT'))).toBe(false);
  });
  it('preserves an unbound legacy session and permits first refresh only within current client grants', async () => {
    const f = fixture({ session: { ...bearer, client: null }, clients: ['coach-web'] });
    expect(await f.console.getUserByAccessToken('internal')).toHaveProperty('id', 7);
    expect(await f.console.getUserByAccessToken('internal', { client: 'coach-web' })).toHaveProperty('id', 7);
    expect(await f.console.getUserByAccessToken('internal', { client: 'editor-web' })).toBeNull();
    expect(await f.console.getUserByAccessToken('internal', { browserClient: 'coach-web' })).toBeNull();
    expect(await f.console.refreshConsoleUser('refresh', 'editor-web')).toEqual({ error: 'CLIENT_NOT_ALLOWED' });
    expect(await f.console.refreshConsoleUser('refresh', { client_type: 'coach-web' })).toHaveProperty('access_token');
    expect(f.query.mock.calls.some(([sql]) => sql === "DELETE FROM auth_sessions WHERE id = $1 AND kind = 'bearer'")).toBe(true);
  });
  it('caps browser refresh at absolute expiry and retains internal token', async () => {
    const f = fixture({ session: { ...browser, expires_at_ms: now, refresh_expires_at_ms: now + 100 } });
    expect(await f.browser.resolve('course-web', 'cookie', true)).toMatchObject({ accessToken: 'internal', data: { expires_at: now + 100 } });
    expect(f.query.mock.calls.find(([sql]) => sql.startsWith('UPDATE auth_sessions'))?.[1]).toEqual([now + 100, '93']);
  });
  it('rejects exact absolute deadline for both token types', async () => {
    for (const session of [browser, bearer]) {
      const f = fixture({ session: { ...session, refresh_expires_at_ms: now } });
      expect(await f.console.getUserByAccessToken('internal', session.kind === 'browser' ? { browserClient: 'course-web' } : undefined)).toBeNull();
      if (session.kind === 'bearer') expect(await f.console.refreshConsoleUser('refresh')).toBeNull();
      else expect(await f.browser.resolve('course-web', 'cookie', true, true)).toEqual({ error: 'SESSION_EXPIRED' });
    }
  });
  it('propagates PG failures instead of invalid credentials/401', async () => {
    const failure = Object.assign(new Error('db unavailable'), { code: '08006' }); const f = fixture({ failure });
    for (const work of [() => f.console.loginConsoleUser('venue', 'old-password'), () => f.console.refreshConsoleUser('refresh'),
      () => f.console.getUserByAccessToken('internal'), () => f.browser.login('course-web', 'venue', 'old-password'),
      () => f.browser.resolve('course-web', 'cookie'), () => f.browser.logout('course-web', 'cookie')]) await expect(work()).rejects.toBe(failure);
  });
});

describe('protected legacy import / unit contracts', () => {
  it('encrypts each field and authenticates entity, ID, field and key', () => {
    const codec = new AesGcmProtectedFields(randomBytes(32), 'one');
    const address = { entity: 'users' as const, id: 7, field: 'unknownSecret' };
    const envelope = codec.seal(address, { value: 'do-not-expose' });
    expect(JSON.stringify(envelope)).not.toContain('do-not-expose');
    expect(codec.open(address, envelope)).toEqual({ value: 'do-not-expose' });
    for (const changed of [{ ...address, id: 8 }, { ...address, field: 'other' }, { ...address, entity: 'authSessions' as const }]) expect(() => codec.open(changed, envelope)).toThrow();
    expect(() => new AesGcmProtectedFields(randomBytes(32), 'one').open(address, envelope)).toThrow();
    expect(() => new AesGcmProtectedFields(randomBytes(16), 'bad')).toThrow();
  });
  it('imports unchanged digest, ordered relations and protected unknown/normalized originals', async () => {
    const f = fixture();
    const source = { id: 7, username: 'venue', role: 'venue', venueId: 'v1', passwordDigest: passwordDigest('old-password'), passwordPlain: 'old-password',
      allowedClients: ['COACH-WEB', 'editor-web'], coursePackageIds: [5, '3', 5], unknownSecret: { private: true } };
    expect(await f.importer.importSnapshot({ users: [source], authSessions: [] })).toEqual({ users: 1, authSessions: 0 });
    expect(f.query.mock.calls.find(([sql]) => sql.startsWith('INSERT INTO user_credentials'))![1][1]).toBe(source.passwordDigest);
    expect(f.query.mock.calls.filter(([sql]) => sql.startsWith('INSERT INTO user_package_grants')).map(c => c[1])).toEqual([[7, 5, 0], [7, 3, 1]]);
    const preserved = f.query.mock.calls.filter(([sql]) => sql.startsWith('INSERT INTO platform_legacy_fields'));
    for (const [, values] of preserved) {
      const [entity, id, field, envelope] = values;
      expect(f.protection.open({ entity, id, field }, JSON.parse(envelope))).toEqual(source[field]);
    }
    expect(preserved.map(c => c[1][2])).toEqual(expect.arrayContaining(['unknownSecret', 'allowedClients', 'coursePackageIds']));
    expect(f.query.mock.calls.some(([sql]) => /setval/.test(sql))).toBe(true);
  });
  it('imports browser and bearer IDs/tokens/deadlines without regenerating them', async () => {
    const f = fixture(); const dates = { createTime: new Date(now).toISOString(), expiresAt: new Date(now + 1000).toISOString(), refreshExpiresAt: new Date(now + 2000).toISOString() };
    await f.importer.importSnapshot({ users: [], authSessions: [
      { id: 93, userId: 7, kind: 'browser', client: 'course-web', browserClient: 'course-web', browserId: 'a'.repeat(32), browserTokenHash: hash('cookie'), accessToken: 'internal', refreshToken: '', tokenType: 'Bearer', ...dates },
      { id: 94, userId: 7, client: ' COACH-WEB ', accessToken: 'old-access', refreshToken: 'old-refresh', tokenType: 'Bearer', ...dates }
    ] });
    const writes = f.query.mock.calls.filter(([sql]) => sql.startsWith('INSERT INTO auth_sessions'));
    expect(writes[0][1]).toEqual([93, 'browser', 'course-web', 'course-web', 'a'.repeat(32), hash('cookie'), 7, 'internal', '', 'Bearer', now, now + 1000, now + 2000]);
    expect(writes[1][1]).toEqual([94, 'bearer', 'coach-web', null, null, null, 7, 'old-access', 'old-refresh', 'Bearer', now, now + 1000, now + 2000]);
  });
  it('rejects invalid source instead of skipping records or implicitly seeding', async () => {
    const f = fixture();
    await expect(f.importer.importSnapshot({ users: [{ id: -1 }], authSessions: [] })).rejects.toThrow('identifier');
    await expect(f.importer.importSnapshot({ users: [], authSessions: [{ id: 1, userId: 7, kind: 'unsupported' }] })).rejects.toThrow('kind');
    expect(f.query).not.toHaveBeenCalled();
  });
  it.each([undefined, null, '', false, 0])('imports falsy legacy client %j as genuinely unbound, not editor', async value => {
    const f = fixture();
    const session: any = { id: 91, userId: 7, accessToken: 'old-access', refreshToken: 'old-refresh',
      createTime: new Date(now).toISOString(), expiresAt: new Date(now + 1000).toISOString(), refreshExpiresAt: new Date(now + 2000).toISOString() };
    if (value !== undefined) session.client = value;
    await f.importer.importSnapshot({ users: [], authSessions: [session] });
    const write = f.query.mock.calls.find(([sql]) => sql.startsWith('INSERT INTO auth_sessions'))!;
    expect(write[1][2]).toBeNull();
  });
});
