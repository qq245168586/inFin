import { createCipheriv, createDecipheriv, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { DeviceRegistryError, type DevicePayload } from './ports.js';

export const text = (value: unknown) => String(value ?? '').trim();
export const namespace = (value: unknown) => text(value).toLowerCase();
export const numeric = (value: unknown, fallback = 0) => Number.isFinite(Number(value)) ? Number(value) : fallback;
export const PLAYBACK = ['IDLE', 'SYNCING', 'PREVIEW', 'SCHEDULED', 'RUNNING', 'PAUSED', 'ENDED', 'TERMINATED'];
const UPDATES = ['IDLE', 'DOWNLOADING', 'DOWNLOADED', 'INSTALLING', 'ERROR'];
export const ACTIVE = ['PREVIEW', 'SCHEDULED', 'RUNNING', 'PAUSED'];
export const normalizeState = (value: unknown, states = PLAYBACK) => states.includes(text(value).toUpperCase()) ? text(value).toUpperCase() : 'IDLE';
export const fields = {
  deviceId: 'device_id', accountNamespace: 'account_namespace', screenNumber: 'screen_number',
  previousAccountNamespace: 'previous_account_namespace', previousScreenNumber: 'previous_screen_number',
  mqttClientId: 'mqtt_client_id', appVersion: 'app_version', platform: 'platform', boundAt: 'bound_at', unboundAt: 'unbound_at',
  lastSeenAt: 'last_seen_at', playbackState: 'playback_state', activeScheduleId: 'active_schedule_id', previewMode: 'preview_mode',
  playbackSessionId: 'playback_session_id', bundleChecksum: 'bundle_checksum', playbackElapsedMs: 'playback_elapsed_ms',
  updateState: 'update_state', updateTargetVersion: 'update_target_version', updateProgressPercent: 'update_progress_percent',
  updateMessage: 'update_message', cacheBytes: 'cache_bytes', cacheFileCount: 'cache_file_count', cacheUpdatedAt: 'cache_updated_at',
} as const;
type NumberField = 'screenNumber' | 'previousScreenNumber' | 'playbackElapsedMs' | 'updateProgressPercent' | 'cacheBytes' | 'cacheFileCount';
export type DeviceRecord = { -readonly [K in keyof typeof fields]: K extends NumberField ? number : K extends 'previewMode' ? boolean : string }
  & { id: string; revision: string };
export function record(row: Record<string, any>): DeviceRecord {
  return { ...Object.fromEntries(Object.entries(fields).map(([key, column]) => [key, row[column]])),
    id: String(row.id), revision: String(row.binding_revision) } as DeviceRecord;
}
export function snapshot(value: DeviceRecord, now: number) {
  const { id: _id, revision: _revision, ...body } = value;
  const last = Date.parse(value.lastSeenAt);
  return { ...body, orientation: value.screenNumber === 2 || value.screenNumber === 4 ? 'HORIZONTAL' : 'VERTICAL',
    online: last > 0 && now - last <= 35000 };
}
export function emptyRecord(deviceId: string): DeviceRecord {
  return { id: '', revision: '0', deviceId, accountNamespace: '', screenNumber: 0,
    previousAccountNamespace: '', previousScreenNumber: 0, mqttClientId: '', appVersion: '', platform: 'tv-android',
    boundAt: '', unboundAt: '', lastSeenAt: '', previewMode: false, playbackState: 'IDLE',
    activeScheduleId: '', playbackSessionId: '', bundleChecksum: '', playbackElapsedMs: 0,
    updateState: 'IDLE', updateTargetVersion: '', updateProgressPercent: 0, updateMessage: '',
    cacheBytes: 0, cacheFileCount: 0, cacheUpdatedAt: '' };
}
export function telemetry(value: DeviceRecord, payload: DevicePayload, now: string): DeviceRecord {
  const next = { ...value, lastSeenAt: now };
  for (const key of ['mqttClientId','appVersion','platform','updateTargetVersion','updateMessage','cacheUpdatedAt'] as const) {
    next[key] = text(payload[key]) || next[key];
  }
  for (const key of ['activeScheduleId','playbackSessionId','bundleChecksum'] as const) {
    if (Object.hasOwn(payload, key)) next[key] = text(payload[key]);
  }
  for (const key of ['playbackElapsedMs','updateProgressPercent','cacheBytes','cacheFileCount'] as const) {
    if (Object.hasOwn(payload, key)) next[key] = numeric(payload[key], next[key]);
  }
  if (typeof payload.previewMode === 'boolean') next.previewMode = payload.previewMode;
  next.playbackState = normalizeState(payload.playbackState || next.playbackState);
  next.updateState = normalizeState(payload.updateState || next.updateState, UPDATES);
  next.cacheUpdatedAt ||= now;
  return next;
}
/** Device-bound keyed digests; no plaintext pair credentials in runtime tables or DTOs. */
export class DeviceCredentialProtection {
  private readonly digestKey: Buffer;
  private readonly encryptionKey: Buffer;
  constructor(key: Uint8Array, private readonly keyId?: string) {
    if (!key || key.byteLength !== 32) throw new Error('Explicit 32-byte device protection key required');
    this.digestKey = createHmac('sha256', key).update('device-pair-digest:v1').digest();
    this.encryptionKey = createHmac('sha256', key).update('device-import-aes:v1').digest();
  }
  digest(deviceId: string, token: unknown) {
    const value = text(token);
    if (!value || value.length > 128) throw new DeviceRegistryError('INVALID_PAIR_CREDENTIAL', 403);
    return createHmac('sha256', this.digestKey).update(JSON.stringify([deviceId, value])).digest('hex');
  }
  matches(deviceId: string, token: unknown, digest: string) {
    try {
      const expected = Buffer.from(digest, 'hex'), supplied = Buffer.from(this.digest(deviceId, token), 'hex');
      return expected.length === supplied.length && timingSafeEqual(expected, supplied);
    } catch { return false; }
  }
  preserve(deviceId: string, source: unknown) {
    const nonce = randomBytes(12), cipher = createCipheriv('aes-256-gcm', this.encryptionKey, nonce);
    cipher.setAAD(Buffer.from(this.keyId ? JSON.stringify([deviceId,this.keyId]) : deviceId));
    const encrypted = Buffer.concat([cipher.update(JSON.stringify(source), 'utf8'), cipher.final()]);
    return JSON.stringify({ v: 1, ...(this.keyId ? {keyId:this.keyId} : {}), nonce: nonce.toString('base64'), tag: cipher.getAuthTag().toString('base64'), data: encrypted.toString('base64') });
  }
  restore(deviceId: string, envelope: string): unknown {
    const value = JSON.parse(envelope);
    if (value.v !== 1) throw new Error('Unsupported device preservation envelope');
    if(value.keyId !== this.keyId) throw new Error('Device preservation key identifier mismatch');
    const decipher = createDecipheriv('aes-256-gcm', this.encryptionKey, Buffer.from(value.nonce, 'base64'));
    decipher.setAAD(Buffer.from(this.keyId ? JSON.stringify([deviceId,this.keyId]) : deviceId));
    decipher.setAuthTag(Buffer.from(value.tag, 'base64'));
    return JSON.parse(Buffer.concat([decipher.update(Buffer.from(value.data, 'base64')), decipher.final()]).toString('utf8'));
  }
}
