import { DeviceCredentialProtection, emptyRecord, namespace, numeric, telemetry, text } from './model.js';
import { history, writeDevice } from './repository.js';
import { DeviceRegistryError, type DevicePayload, type DevicePermissionPort, type DeviceUnitOfWork } from './ports.js';

export interface LegacyBindingHistory {
  deviceId: string; action: string; fromNamespace: string; fromScreen: number;
  toNamespace: string; toScreen: number; occurredAt: string; revision: string;
}
/** Explicit maintenance-only import. Never called at startup or by runtime enrollment. */
export class PostgresDeviceImporter {
  constructor(private readonly uow: DeviceUnitOfWork, private readonly permission: DevicePermissionPort,
    private readonly protection: DeviceCredentialProtection) {
    if (!uow?.transaction || !permission?.authorize || !protection) throw new Error('Explicit import ports required');
  }
  async readPreservedSnapshot(actor: unknown, deviceId: string) {
    if (await this.permission.authorize(actor, 'import', { deviceId }) !== true) throw new DeviceRegistryError('DEVICE_FORBIDDEN', 403);
    return this.uow.transaction(async tx => {
      const row = (await tx.query(`SELECT p.envelope FROM device_import_preservation p
        JOIN device_screens s ON s.id=p.screen_id WHERE s.device_id=$1`, [deviceId])).rows[0];
      return row ? this.protection.restore(deviceId, row.envelope) : null;
    });
  }
  async importSnapshot(actor: unknown, screens: readonly DevicePayload[], bindings: readonly LegacyBindingHistory[] = []) {
    if (await this.permission.authorize(actor, 'import', {}) !== true) throw new DeviceRegistryError('DEVICE_FORBIDDEN', 403);
    return this.uow.transaction(async tx => {
      await tx.query("SELECT pg_advisory_xact_lock(hashtextextended('device:explicit-import',0))");
      const imported = new Map<string, string>();
      for (const source of screens) {
        const deviceId = text(source.deviceId);
        if (!deviceId || deviceId.length > 191) throw new DeviceRegistryError('INVALID_DEVICE_ID', 400);
        if ((await tx.query('SELECT 1 FROM device_screens WHERE device_id=$1', [deviceId])).rowCount) throw new DeviceRegistryError('IMPORT_COLLISION', 409);
        const ns = namespace(source.accountNamespace), screen = Number(source.screenNumber || 0);
        if ((ns && (!Number.isInteger(screen) || screen < 1 || screen > 5)) || (!ns && screen !== 0)) throw new DeviceRegistryError('INVALID_IMPORTED_BINDING', 400);
        let value = telemetry(emptyRecord(deviceId), source, text(source.lastSeenAt));
        Object.assign(value, { accountNamespace: ns, screenNumber: screen, previousAccountNamespace: namespace(source.previousAccountNamespace),
          previousScreenNumber: numeric(source.previousScreenNumber), boundAt: text(source.boundAt), unboundAt: text(source.unboundAt),
          lastSeenAt: text(source.lastSeenAt), cacheUpdatedAt: text(source.cacheUpdatedAt), revision: '1' });
        for (const key of ['boundAt','unboundAt','lastSeenAt','cacheUpdatedAt'] as const) {
          if (value[key] && !Number.isFinite(Date.parse(value[key]))) throw new DeviceRegistryError('INVALID_IMPORTED_TIMESTAMP', 400);
        }
        if (source.id !== undefined) {
          const id = Number(source.id);
          if (!Number.isSafeInteger(id) || id < 1) throw new DeviceRegistryError('INVALID_IMPORTED_ID', 400);
          await tx.query('INSERT INTO device_screens(id,device_id) VALUES($1,$2)', [id, deviceId]);
          value.id = String(id);
        }
        value = await writeDevice(tx, value);
        if (source.tvScreenID !== undefined) {
          if (!['number','string'].includes(typeof source.tvScreenID) || (typeof source.tvScreenID === 'number' && !Number.isSafeInteger(source.tvScreenID))) throw new DeviceRegistryError('INVALID_IMPORTED_ID', 400);
          await tx.query('UPDATE device_screens SET legacy_tv_screen_id=$2,legacy_tv_screen_id_type=$3 WHERE id=$1', [value.id, String(source.tvScreenID), typeof source.tvScreenID]);
        }
        const token = text(source.pairToken);
        // Missing legacy credentials are preserved but never become an implicit allow.
        await tx.query('INSERT INTO device_pair_credentials(screen_id,pair_digest,pair_updated_at,revoked) VALUES($1,$2,$3,$4)',
          [value.id, token ? this.protection.digest(deviceId, token) : '', text(source.pairUpdatedAt), !token || source.credentialRevoked === true]);
        await tx.query('INSERT INTO device_import_preservation(screen_id,envelope) VALUES($1,$2)', [value.id, this.protection.preserve(deviceId, source)]);
        await history(tx, { ...emptyRecord(deviceId), accountNamespace: value.previousAccountNamespace, screenNumber: value.previousScreenNumber },
          value, 'import', text(source.boundAt) || text(source.unboundAt) || text(source.lastSeenAt));
        imported.set(deviceId, value.id);
      }
      for (const entry of bindings) {
        const id = imported.get(entry.deviceId);
        if (!id || !entry.action || !Number.isFinite(Date.parse(entry.occurredAt)) || !/^\d+$/.test(entry.revision) ||
            ![entry.fromScreen, entry.toScreen].every(n => Number.isInteger(n) && n >= 0 && n <= 5)) throw new DeviceRegistryError('INVALID_IMPORTED_HISTORY', 400);
        await tx.query(`INSERT INTO device_binding_history(screen_id,action,from_namespace,from_screen,to_namespace,to_screen,occurred_at,revision)
          VALUES($1,$2,$3,$4,$5,$6,$7,$8)`, [id, entry.action, namespace(entry.fromNamespace), entry.fromScreen, namespace(entry.toNamespace), entry.toScreen, entry.occurredAt, entry.revision]);
      }
      await tx.query(`SELECT setval(pg_get_serial_sequence('device_screens','id'),
        GREATEST(COALESCE((SELECT MAX(id) FROM device_screens),1),(SELECT last_value FROM device_screens_id_seq)),true)`);
      return { screens: screens.length, bindingHistory: bindings.length };
    });
  }
}
