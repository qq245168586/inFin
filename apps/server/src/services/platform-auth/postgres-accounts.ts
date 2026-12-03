import type { PlatformSqlTransaction, PlatformUnitOfWork, PlatformVenueProfilePort } from './ports.js';
import type { PlatformActor, CoursePackageCatalogPort } from './account-ports.js';
import { PlatformAccountError } from './account-ports.js';
import type { ProtectedFieldCodec } from './protected-fields.js';
import { lockPlatformWrites, requireActor, revokeUserSessions, protectLastAdmin } from './account-security.js';
import { grants, matches, normalizedClients, passwordDigest, publicSqlUserInfo, rows, safeId, trim } from './shared.js';
import { venueForWrite } from './postgres-venues.js';

function role(value: unknown): string {
  const result = trim(value);
  if (!['superadmin', 'venue', 'editor'].includes(result)) throw new PlatformAccountError('INVALID_ROLE');
  return result;
}
function packages(value: unknown): number[] {
  return Array.isArray(value) ? [...new Set(value.map(Number).filter(n => Number.isFinite(n) && n > 0))].map(safeId) : [];
}
export class PostgresAccountRepository {
  constructor(private readonly uow: PlatformUnitOfWork, private readonly venues: PlatformVenueProfilePort,
    private readonly protection: ProtectedFieldCodec, private readonly catalog: CoursePackageCatalogPort,
    private readonly now: () => number = Date.now) {}
  private async dto(tx: PlatformSqlTransaction, user: any) {
    return publicSqlUserInfo(tx, this.venues, user, await grants(tx, user.id));
  }
  /** Narrow legacy admin-web contract. Never use for identity RPC or general profiles. */
  async legacyAdminDtos(actor: PlatformActor, values: readonly Record<string, any>[]) {
    return this.uow.transaction(async tx => {
      await requireActor(tx, actor, this.now());
      const result: Record<string, any>[] = [];
      for (const value of values) {
        const [user] = await rows(tx, 'SELECT * FROM users WHERE id=$1 FOR SHARE', [safeId(value.id)]);
        if (!user) throw new PlatformAccountError('USER_NOT_FOUND');
        const dto = await this.dto(tx, user);
        if (user.role !== 'superadmin' && !['13689547720', 'zhiyou'].includes(user.username)) {
          const [credential] = await rows(tx, 'SELECT password_plain_envelope FROM user_credentials WHERE user_id=$1', [user.id]);
          dto.password = credential?.password_plain_envelope
            ? trim(this.protection.open({ entity: 'users', id: safeId(user.id), field: 'passwordPlain' }, credential.password_plain_envelope)) : '';
        }
        result.push(dto);
      }
      return result;
    });
  }
  private async clients(tx: PlatformSqlTransaction, id: number | string, values: string[]) {
    await tx.query('DELETE FROM user_client_grants WHERE user_id = $1', [id]);
    for (let i = 0; i < values.length; i++) await tx.query('INSERT INTO user_client_grants VALUES ($1, $2, $3)', [id, values[i], i]);
  }
  private async packageGrants(tx: PlatformSqlTransaction, id: number | string, values: number[]) {
    await tx.query('DELETE FROM user_package_grants WHERE user_id = $1', [id]);
    for (let i = 0; i < values.length; i++) await tx.query('INSERT INTO user_package_grants VALUES ($1, $2, $3)', [id, values[i], i]);
  }
  private async binding(tx: PlatformSqlTransaction, user: any) {
    await tx.query('DELETE FROM user_venue_grants WHERE user_id = $1', [user.id]);
    if (trim(user.venue_id)) {
      await venueForWrite(tx, user.venue_id);
      await tx.query('INSERT INTO user_venue_grants (user_id, venue_id, role) VALUES ($1, $2, $3)', [user.id, user.venue_id, user.role]);
    }
  }
  private async password(tx: PlatformSqlTransaction, user: any, password: string) {
    const value = trim(password);
    if (!value) throw new PlatformAccountError('PASSWORD_REQUIRED', '密码不能为空。');
    const envelope = user.role === 'superadmin' || ['13689547720', 'zhiyou'].includes(user.username)
      ? null : this.protection.seal({ entity: 'users', id: safeId(user.id), field: 'passwordPlain' }, value);
    await tx.query('INSERT INTO user_credentials (user_id, password_digest, password_plain_envelope) VALUES ($1, $2, $3::jsonb) ON CONFLICT (user_id) DO UPDATE SET password_digest = EXCLUDED.password_digest, password_plain_envelope = EXCLUDED.password_plain_envelope',
      [user.id, passwordDigest(value), envelope ? JSON.stringify(envelope) : null]);
    await revokeUserSessions(tx, user.id);
  }
  private async create(tx: PlatformSqlTransaction, payload: Record<string, any>) {
    const username = trim(payload.username);
    if (!username) throw new PlatformAccountError('USERNAME_REQUIRED', '手机号不能为空。');
    if (!trim(payload.password)) throw new PlatformAccountError('PASSWORD_REQUIRED', '密码不能为空。');
    if ((await rows(tx, 'SELECT id FROM users WHERE username = $1', [username])).length) throw new PlatformAccountError('USERNAME_EXISTS', '该手机号已存在。');
    const nextRole = role(trim(payload.role) || (['13689547720', 'zhiyou'].includes(username) ? 'superadmin' : 'venue'));
    const namespace = trim(payload.accountNamespace || username).toLowerCase() || '13689547720';
    const [user] = await rows(tx, `INSERT INTO users (username, nickname, avatar, gender, account_namespace, environment_label, role, venue_id, user_type, create_time)
      VALUES ($1, $2, $3, $4::jsonb, $5, $6, $7, $8, 'CONSOLE', $9) RETURNING *`,
      [username, trim(payload.nickname) || username, trim(payload.avatar), JSON.stringify(trim(payload.gender) || 'MALE'), namespace, trim(payload.environmentLabel) || namespace, nextRole, trim(payload.venueId), new Date(this.now()).toISOString()]);
    await this.binding(tx, user); await this.password(tx, user, payload.password);
    await this.clients(tx, user.id, payload.allowedClients ? normalizedClients(payload.allowedClients) : nextRole === 'superadmin' || ['13689547720', 'zhiyou'].includes(username) ? ['coach-web', 'editor-web'] : ['coach-web']);
    await this.packageGrants(tx, user.id, packages(payload.coursePackageIds));
    return this.dto(tx, user);
  }
  async listUsers(actor: PlatformActor) {
    return this.uow.transaction(async tx => {
      await requireActor(tx, actor, this.now());
      const users = await rows(tx, 'SELECT * FROM users ORDER BY id');
      const result = []; for (const user of users) result.push(await this.dto(tx, user)); return result;
    });
  }
  async getUser(actor: PlatformActor, id: number) {
    return this.uow.transaction(async tx => {
      const caller = await requireActor(tx, actor, this.now(), false);
      if (caller.role !== 'superadmin' && Number(caller.id) !== safeId(id)) throw new PlatformAccountError('FORBIDDEN');
      const [user] = await rows(tx, 'SELECT * FROM users WHERE id = $1', [safeId(id)]);
      return user ? this.dto(tx, user) : null;
    });
  }
  async listAdminConsoleUsers(actor: PlatformActor, query = '') {
    return this.uow.transaction(async tx => {
      await requireActor(tx, actor, this.now());
      const users = await rows(tx, "SELECT * FROM users WHERE user_type = 'CONSOLE' AND strpos(username, $1) > 0", [trim(query)]);
      const result = []; for (const user of users) result.push(await this.dto(tx, user));
      return result.sort((a, b) => String(a.username).localeCompare(String(b.username)));
    });
  }
  async listVenueUsers(actor: PlatformActor, venueId: string) {
    return this.uow.transaction(async tx => {
      await requireActor(tx, actor, this.now());
      const users = await rows(tx, 'SELECT * FROM users WHERE venue_id = $1', [trim(venueId)]);
      const result = []; for (const user of users) result.push(await this.dto(tx, user));
      return result.sort((a, b) => String(a.username).localeCompare(String(b.username)));
    });
  }
  async createConsoleUser(actor: PlatformActor, payload: Record<string, any> = {}) {
    return this.uow.transaction(async tx => { await lockPlatformWrites(tx); await requireActor(tx, actor, this.now()); return this.create(tx, payload); });
  }
  async createVenueUser(actor: PlatformActor, venueId: string, payload: Record<string, any> = {}) {
    return this.uow.transaction(async tx => {
      await lockPlatformWrites(tx); await requireActor(tx, actor, this.now()); const venue = await venueForWrite(tx, venueId);
      return this.create(tx, { username: payload.username, password: payload.password, nickname: payload.nickname,
        accountNamespace: venue.account_namespace, environmentLabel: trim(payload.environmentLabel) || venue.name, role: 'venue', venueId: venue.id, allowedClients: ['coach-web'] });
    });
  }
  private async update(tx: PlatformSqlTransaction, user: any, payload: Record<string, any>) {
    const nextRole = payload.role != null ? role(payload.role) : user.role;
    await protectLastAdmin(tx, user, nextRole);
    const [updated] = await rows(tx, 'UPDATE users SET nickname = $1, role = $2, venue_id = $3 WHERE id = $4 RETURNING *',
      [payload.nickname != null ? trim(payload.nickname) || user.nickname || user.username : user.nickname, nextRole,
        payload.venueId != null ? trim(payload.venueId) : user.venue_id, user.id]);
    if (payload.venueId != null || payload.role != null) await this.binding(tx, updated);
    if (payload.allowedClients) await this.clients(tx, user.id, normalizedClients(payload.allowedClients));
    if (payload.password) await this.password(tx, updated, payload.password);
    if (nextRole === 'superadmin') await tx.query('UPDATE user_credentials SET password_plain_envelope = NULL WHERE user_id = $1', [user.id]);
    if (payload.role != null || payload.venueId != null || payload.allowedClients) await revokeUserSessions(tx, user.id);
    return this.dto(tx, updated);
  }
  async updateUser(actor: PlatformActor, id: number, payload: Record<string, any> = {}) {
    return this.uow.transaction(async tx => {
      await lockPlatformWrites(tx); await requireActor(tx, actor, this.now());
      const [user] = await rows(tx, 'SELECT * FROM users WHERE id = $1 FOR UPDATE', [safeId(id)]);
      return user ? this.update(tx, user, payload) : null;
    });
  }
  async upsertConsoleUser(actor: PlatformActor, payload: Record<string, any> = {}) {
    return this.uow.transaction(async tx => {
      await lockPlatformWrites(tx); await requireActor(tx, actor, this.now());
      const username = trim(payload.username);
      if (!username) throw new PlatformAccountError('USERNAME_REQUIRED', '手机号不能为空。');
      const [user] = await rows(tx, 'SELECT * FROM users WHERE username = $1 FOR UPDATE', [username]);
      if (!user) return this.create(tx, payload);
      const namespace = trim(payload.accountNamespace || user.account_namespace || username).toLowerCase() || '13689547720';
      await tx.query("UPDATE users SET avatar = $1, gender = $2::jsonb, account_namespace = $3, environment_label = $4, user_type = 'CONSOLE' WHERE id = $5",
        [trim(payload.avatar) || user.avatar || '', JSON.stringify(trim(payload.gender) || user.gender || 'MALE'), namespace, trim(payload.environmentLabel) || trim(user.environment_label) || namespace, user.id]);
      const [fresh] = await rows(tx, 'SELECT * FROM users WHERE id = $1', [user.id]);
      return this.update(tx, fresh, { ...payload, nickname: trim(payload.nickname) || user.nickname || username,
        role: trim(payload.role) || user.role, venueId: trim(payload.venueId) || trim(user.venue_id), allowedClients: payload.allowedClients || await grants(tx, user.id) });
    });
  }
  async setUserCoursePackages(actor: PlatformActor, id: number, ids: unknown = []) {
    return this.uow.transaction(async tx => {
      await lockPlatformWrites(tx); await requireActor(tx, actor, this.now());
      const [user] = await rows(tx, 'SELECT * FROM users WHERE id = $1 FOR UPDATE', [safeId(id)]);
      if (!user) throw new PlatformAccountError('USER_NOT_FOUND', '账号不存在。');
      const requested = user.role === 'superadmin' ? [] : packages(ids);
      const valid = new Set(requested.length ? await this.catalog.existingPackageIds(requested) : []);
      await this.packageGrants(tx, user.id, requested.filter(id => valid.has(id)));
      await revokeUserSessions(tx, user.id); return this.dto(tx, user);
    });
  }
  async bindUserToVenue(actor: PlatformActor, id: number, venueId: string) {
    return this.uow.transaction(async tx => {
      await lockPlatformWrites(tx); await requireActor(tx, actor, this.now()); const venue = await venueForWrite(tx, venueId);
      const [user] = await rows(tx, 'SELECT * FROM users WHERE id = $1 FOR UPDATE', [safeId(id)]);
      if (!user) throw new PlatformAccountError('USER_NOT_FOUND', '账号不存在。');
      if (user.role === 'superadmin') throw new PlatformAccountError('ADMIN_BINDING', '管理员账号不能绑定为场馆账号。');
      if (trim(user.venue_id) && trim(user.venue_id) !== venue.id) throw new PlatformAccountError('ALREADY_BOUND', '该账号已绑定其他场馆，请先解绑。');
      const [updated] = await rows(tx, "UPDATE users SET role = 'venue', venue_id = $1, account_namespace = $2, environment_label = $3 WHERE id = $4 RETURNING *", [venue.id, venue.account_namespace, trim(venue.name) || trim(user.environment_label), user.id]);
      await this.binding(tx, updated); await this.clients(tx, user.id, ['coach-web']); await revokeUserSessions(tx, user.id);
      return this.dto(tx, updated);
    });
  }
  async unbindUserFromVenue(actor: PlatformActor, id: number) {
    return this.uow.transaction(async tx => {
      await lockPlatformWrites(tx); await requireActor(tx, actor, this.now());
      const [user] = await rows(tx, 'SELECT * FROM users WHERE id = $1 FOR UPDATE', [safeId(id)]);
      if (!user) throw new PlatformAccountError('USER_NOT_FOUND', '账号不存在。');
      if (user.role === 'superadmin') throw new PlatformAccountError('ADMIN_BINDING', '管理员账号无需解绑。');
      const [updated] = await rows(tx, "UPDATE users SET venue_id = '', account_namespace = '', environment_label = '' WHERE id = $1 RETURNING *", [user.id]);
      await this.binding(tx, updated); await this.clients(tx, user.id, ['coach-web']); await this.packageGrants(tx, user.id, []);
      await revokeUserSessions(tx, user.id); return this.dto(tx, updated);
    });
  }
  async deleteUser(actor: PlatformActor, id: number) {
    return this.uow.transaction(async tx => {
      await lockPlatformWrites(tx); await requireActor(tx, actor, this.now());
      const [user] = await rows(tx, 'SELECT * FROM users WHERE id = $1 FOR UPDATE', [safeId(id)]);
      if (!user) return { ok: false, message: '账号不存在。' };
      await protectLastAdmin(tx, user); await tx.query('DELETE FROM users WHERE id = $1', [user.id]);
      return { ok: true };
    });
  }
  async changeOwnPassword(actor: PlatformActor, oldPassword: string, newPassword: string) {
    return this.uow.transaction(async tx => {
      await lockPlatformWrites(tx); const user = await requireActor(tx, actor, this.now(), false);
      const [credential] = await rows(tx, 'SELECT password_digest FROM user_credentials WHERE user_id = $1 FOR UPDATE', [user.id]);
      if (!trim(oldPassword) || !credential || !matches(credential.password_digest, passwordDigest(oldPassword))) throw new PlatformAccountError('INVALID_CREDENTIALS');
      await this.password(tx, user, newPassword); return { ok: true };
    });
  }
}
