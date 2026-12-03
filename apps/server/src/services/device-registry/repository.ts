import type { PgExecutor } from '../../data/postgres/index.js';
import { fields, record, type DeviceRecord } from './model.js';
import { DeviceRegistryError } from './ports.js';

export async function lockLifecycleRead(tx:PgExecutor) {
  await tx.query("SELECT pg_advisory_xact_lock_shared(hashtextextended('device:venue-lifecycle',0))");
}
export async function assertVenueLifecycle(tx:PgExecutor,venueId:string,ns:string) {
  const row=(await tx.query('SELECT account_namespace,deleted FROM device_venue_lifecycle_state WHERE venue_id=$1',[venueId])).rows[0];
  if(row && (row.deleted || row.account_namespace!==ns))throw new DeviceRegistryError('VENUE_NOT_AVAILABLE',404);
}

export async function assertNoDispatchGate(tx: PgExecutor, screenId: string) {
  if((await tx.query("SELECT 1 FROM device_job_dispatch WHERE screen_id=$1 AND state IN ('in_flight','unknown') LIMIT 1",[screenId])).rows.length) {
    throw new DeviceRegistryError('DEVICE_DISPATCH_IN_FLIGHT',409);
  }
}

export async function lockDevice(tx: PgExecutor, deviceId: string) {
  // Also serializes first enrollment, before a row exists. No global device lock.
  await tx.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [`device:${deviceId}`]);
  const result = await tx.query('SELECT * FROM device_screens WHERE device_id = $1 FOR UPDATE', [deviceId]);
  return result.rows[0] ? record(result.rows[0]) : null;
}
export async function writeDevice(tx: PgExecutor, value: DeviceRecord) {
  if(value.id) await assertNoDispatchGate(tx,value.id);
  const keys = Object.keys(fields) as (keyof typeof fields)[];
  const values = keys.map(key => value[key]);
  if (value.id) {
    const row = (await tx.query(`UPDATE device_screens SET ${keys.map((key, i) => `${fields[key]}=$${i + 1}`).join(',')},
      binding_revision=$${values.length + 1} WHERE id=$${values.length + 2} RETURNING *`, [...values, value.revision, value.id])).rows[0];
    return record(row);
  }
  const row = (await tx.query(`INSERT INTO device_screens (${keys.map(key => fields[key]).join(',')},binding_revision)
    VALUES (${values.map((_, i) => `$${i + 1}`).join(',')},$${values.length + 1}) RETURNING *`, [...values, value.revision])).rows[0];
  return record(row);
}
export async function history(tx: PgExecutor, before: DeviceRecord, after: DeviceRecord, action: string, now: string) {
  await tx.query(`INSERT INTO device_binding_history(screen_id,action,from_namespace,from_screen,to_namespace,to_screen,occurred_at,revision)
    VALUES($1,$2,$3,$4,$5,$6,$7,$8)`, [after.id, action, before.accountNamespace, before.screenNumber, after.accountNamespace, after.screenNumber, now, after.revision]);
}
