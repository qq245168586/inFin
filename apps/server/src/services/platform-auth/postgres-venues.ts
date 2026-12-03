import { createHash, randomUUID } from 'node:crypto';
import type { PlatformSqlTransaction, PlatformUnitOfWork, PlatformVenueProfilePort } from './ports.js';
import type { CoachVenueProfilePort, PlatformActor, PlatformLifecyclePort } from './account-ports.js';
import { PlatformAccountError } from './account-ports.js';
import { lockPlatformWrites, requireActor, revokeUserSessions } from './account-security.js';
import { rows, trim } from './shared.js';

export class PostgresVenueProfileAdapter implements PlatformVenueProfilePort {
  async findVenue(input: { venueId: string; accountNamespace: string }, tx: PlatformSqlTransaction) {
    const [venue] = input.venueId
      ? await rows(tx, 'SELECT name FROM venues WHERE id = $1', [input.venueId])
      : await rows(tx, 'SELECT name FROM venues WHERE account_namespace = $1', [input.accountNamespace]);
    return venue ? { name: venue.name } : null;
  }
}

/** Event and both deliveries commit atomically with the venue mutation. */
export class PostgresPlatformLifecycleOutbox implements PlatformLifecyclePort {
  async record(tx: PlatformSqlTransaction, event: Parameters<PlatformLifecyclePort['record']>[1]) {
    const eventId = randomUUID();
    const [version] = await rows(tx, `INSERT INTO platform_venue_versions(venue_id,revision) VALUES($1,1)
      ON CONFLICT(venue_id) DO UPDATE SET revision=platform_venue_versions.revision+1 RETURNING revision::text`, [event.venueId]);
    const revision = version.revision;
    const [saved] = await rows(tx, `INSERT INTO platform_domain_events(event_key,revision,kind,aggregate_id,payload)
      VALUES($1,$2,$3,$4,$5::jsonb) RETURNING id`, [eventId, revision, event.kind, event.venueId, JSON.stringify({ ...event, eventId, revision })]);
    await tx.query("INSERT INTO platform_event_deliveries(event_id,recipient) VALUES($1,'coach'),($1,'device')", [saved.id]);
    return { eventId, revision, venueId: event.venueId, status: 'pending' as const };
  }
}
async function reserveNamespace(tx: PlatformSqlTransaction, namespace: string, venueId: string) {
  if (!namespace || /[+#/\s\x00-\x1f]/.test(namespace)) throw new PlatformAccountError('INVALID_NAMESPACE');
  await tx.query('INSERT INTO platform_namespace_owners(account_namespace,venue_id) VALUES($1,$2) ON CONFLICT DO NOTHING', [namespace, venueId]);
  const [owner] = await rows(tx, 'SELECT venue_id FROM platform_namespace_owners WHERE account_namespace=$1 FOR UPDATE', [namespace]);
  if (owner?.venue_id !== venueId) throw new PlatformAccountError('NAMESPACE_RETIRED', '该命名空间已有归属，不能分配给其他场馆。');
}
export async function venueForWrite(tx: PlatformSqlTransaction, id: string) {
  const [venue] = await rows(tx, 'SELECT * FROM venues WHERE id = $1 FOR UPDATE', [trim(id)]);
  if (!venue) throw new PlatformAccountError('VENUE_NOT_FOUND', '场馆不存在。');
  return venue;
}
function rejectCoachFields(payload: Record<string, any>) {
  if (['coursePackageIds', 'activeCoursePackageId', 'currentCoursePackageId'].some(k => Object.hasOwn(payload, k))) throw new PlatformAccountError('COACH_OWNED_FIELD');
}

export class PostgresVenueRepository {
  constructor(private readonly uow: PlatformUnitOfWork, private readonly coach: CoachVenueProfilePort,
    private readonly lifecycle: PlatformLifecyclePort, private readonly now: () => number = Date.now) {}

  private profile(venue: any) {
    return { id: venue.id, name: venue.name, accountNamespace: venue.account_namespace, themeConfig: venue.theme_config,
      createTime: venue.create_time, updateTime: venue.update_time };
  }
  private async dto(venue: any) {
    const packages = await this.coach.readVenuePackages(venue.id);
    return { ...this.profile(venue),
      coursePackageIds: packages.coursePackageIds, activeCoursePackageId: packages.activeCoursePackageId,
      ...(packages.currentCoursePackageId === undefined ? {} : { currentCoursePackageId: packages.currentCoursePackageId }) };
  }
  async listVenues(actor: PlatformActor) {
    const venues = await this.uow.transaction(async tx => {
      await requireActor(tx, actor, this.now());
      const venues = await rows(tx, 'SELECT * FROM venues ORDER BY COALESCE(update_time, create_time) DESC NULLS LAST, ordinal_id');
      return venues;
    });
    return Promise.all(venues.map(v => this.dto(v)));
  }
  async getVenueById(actor: PlatformActor, id: string) {
    const venue = await this.uow.transaction(async tx => {
      const user = await requireActor(tx, actor, this.now(), false);
      if (user.role !== 'superadmin' && trim(user.venue_id) !== trim(id)) throw new PlatformAccountError('FORBIDDEN');
      const [venue] = await rows(tx, 'SELECT * FROM venues WHERE id = $1', [trim(id)]);
      return venue;
    });
    return venue ? this.dto(venue) : null;
  }
  async createVenue(actor: PlatformActor, payload: Record<string, any> = {}) {
    return this.uow.transaction(async tx => {
      await lockPlatformWrites(tx); await requireActor(tx, actor, this.now()); rejectCoachFields(payload);
      const name = trim(payload.name);
      if (!name) throw new PlatformAccountError('NAME_REQUIRED', '场馆名称不能为空。');
      let ns = trim(payload.accountNamespace || payload.namespace || payload.ns).toLowerCase();
      if (!ns) {
        const base = `venue-${createHash('md5').update(name).digest('hex').slice(0, 8)}`; ns = base; let suffix = 2;
        while ((await rows(tx, 'SELECT venue_id FROM platform_namespace_owners WHERE account_namespace = $1', [ns])).length ||
          (await rows(tx, 'SELECT id FROM venues WHERE account_namespace = $1', [ns])).length) ns = `${base}-${suffix++}`;
      }
      if ((await rows(tx, 'SELECT id FROM venues WHERE account_namespace = $1', [ns])).length) throw new PlatformAccountError('NAMESPACE_EXISTS', '场馆命名空间已存在。');
      let id: string;
      do { const [next] = await rows(tx, "SELECT nextval(pg_get_serial_sequence('venues', 'ordinal_id')) AS id"); id = String(next.id); }
      while ((await rows(tx, 'SELECT id FROM venues WHERE id = $1', [id])).length);
      const time = new Date(this.now()).toISOString();
      const [venue] = await rows(tx, `INSERT INTO venues (ordinal_id, id, name, account_namespace, theme_config, create_time, update_time)
        VALUES ($1, $2, $3, $4, $5::jsonb, $6, $6) RETURNING *`, [id, id, name, ns, JSON.stringify(payload.themeConfig && typeof payload.themeConfig === 'object' ? payload.themeConfig : {}), time]);
      await reserveNamespace(tx, ns, id);
      const lifecycle = await this.lifecycle.record(tx, { kind: 'venue.created', venueId: id, name, accountNamespace: ns, previousAccountNamespace: '' });
      return { ...this.profile(venue), lifecycle };
    });
  }
  async updateVenue(actor: PlatformActor, id: string, payload: Record<string, any> = {}) {
    return this.uow.transaction(async tx => {
      await lockPlatformWrites(tx); await requireActor(tx, actor, this.now()); rejectCoachFields(payload);
      const [old] = await rows(tx, 'SELECT * FROM venues WHERE id = $1 FOR UPDATE', [trim(id)]);
      if (!old) return null;
      const ns = payload.accountNamespace ? trim(payload.accountNamespace).toLowerCase() || '13689547720' : old.account_namespace;
      if ((await rows(tx, 'SELECT id FROM venues WHERE account_namespace = $1 AND id <> $2', [ns, old.id])).length) throw new PlatformAccountError('NAMESPACE_EXISTS', '场馆命名空间已存在。');
      await reserveNamespace(tx, old.account_namespace, old.id); await reserveNamespace(tx, ns, old.id);
      const [venue] = await rows(tx, 'UPDATE venues SET name = $1, account_namespace = $2, theme_config = $3::jsonb, update_time = $4 WHERE id = $5 RETURNING *',
        [trim(payload.name) || old.name, ns, JSON.stringify(payload.themeConfig && typeof payload.themeConfig === 'object' ? payload.themeConfig : old.theme_config), new Date(this.now()).toISOString(), old.id]);
      if (ns !== old.account_namespace) {
        const users = await rows(tx, 'SELECT id,role FROM users WHERE venue_id=$1 ORDER BY id FOR UPDATE', [old.id]);
        for (const user of users) {
          if (user.role !== 'superadmin') await tx.query('UPDATE users SET account_namespace=$1,environment_label=$2 WHERE id=$3', [ns, venue.name, user.id]);
          await revokeUserSessions(tx, user.id);
        }
      }
      const lifecycle = await this.lifecycle.record(tx, { kind: 'venue.updated', venueId: old.id, name: venue.name, accountNamespace: ns, previousAccountNamespace: old.account_namespace });
      return { ...this.profile(venue), lifecycle };
    });
  }
  async deleteVenue(actor: PlatformActor, id: string) {
    return this.uow.transaction(async tx => {
      await lockPlatformWrites(tx); await requireActor(tx, actor, this.now());
      const [venue] = await rows(tx, 'SELECT * FROM venues WHERE id = $1 FOR UPDATE', [trim(id)]);
      if (!venue) return { ok: false, message: '场馆不存在。' };
      await reserveNamespace(tx, venue.account_namespace, venue.id);
      const users = await rows(tx, 'SELECT * FROM users WHERE venue_id = $1 ORDER BY id FOR UPDATE', [venue.id]);
      for (const user of users) {
        await tx.query("UPDATE users SET venue_id = '', account_namespace = $1, environment_label = $2 WHERE id = $3",
          [user.role === 'superadmin' ? user.account_namespace : '', user.role === 'superadmin' ? user.environment_label : '', user.id]);
        await revokeUserSessions(tx, user.id);
      }
      await tx.query('DELETE FROM user_venue_grants WHERE venue_id = $1', [venue.id]);
      await tx.query('DELETE FROM venues WHERE id = $1', [venue.id]);
      const lifecycle = await this.lifecycle.record(tx, { kind: 'venue.deleted', venueId: venue.id, name: venue.name, accountNamespace: venue.account_namespace, previousAccountNamespace: venue.account_namespace });
      return { ok: true, lifecycle };
    });
  }
}
