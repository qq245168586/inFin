import path from 'node:path';
import { randomBytes } from 'node:crypto';
import { normalizeAppPlatform } from '../../domain/app-packages.js';
import type { AssetRecord } from './record.js';

export const text = (value: unknown) => typeof value === 'string' ? value.trim() : '';
const number = (value: unknown, fallback = 0) => Number.isFinite(Number(value)) ? Number(value) : fallback;
export function createMediaFilename(originalName = 'asset.bin') {
  const safe = String(originalName).trim().toLowerCase().replace(/[^a-z0-9.\-_]+/g, '-').replace(/-+/g, '-').replace(/^-|-$/g, '');
  return `${Date.now()}-${randomBytes(6).toString('hex')}-${safe.includes('.') ? safe : `${safe || 'asset'}.bin`}`;
}
export function createAppPackageFilename(platform = 'tv', version = '', originalName = 'app.apk') {
  const safe = (version || 'build').trim().toLowerCase().replace(/[^a-z0-9._-]+/g, '-').replace(/-+/g, '-').replace(/^-|-$/g, '') || 'package';
  return `${normalizeAppPlatform(platform)}-${safe}-${Date.now()}-${randomBytes(6).toString('hex')}${path.extname(originalName).toLowerCase() || '.apk'}`;
}
export function inferAppVersion(filename: string) {
  const base = path.basename(filename, path.extname(filename));
  return base.match(/(?:^|[^0-9])v?(\d+(?:\.\d+){1,4}(?:[-_][a-z0-9.]+)?)/i)?.[1].replace(/_/g, '-') || base || '\u672a\u547d\u540d\u7248\u672c';
}
export function normalizeAppPackageRecord(payload: Record<string, any>, existing: AssetRecord | null, id: number, now: string): AssetRecord {
  const filename = text(payload.filename) || text(existing?.filename);
  if (!filename) throw new Error('Package filename required');
  const originalName = text(payload.originalName) || text(existing?.originalName) || filename;
  const platform = normalizeAppPlatform(payload.platform || existing?.platform || (filename.toLowerCase().includes('coach') ? 'coach' : 'tv'));
  const version = text(payload.version) || text(existing?.version) || inferAppVersion(originalName);
  return { ...existing, id: existing?.id ?? id, platform, version,
    label: text(payload.label) || text(existing?.label) || `${platform === 'coach' ? 'COACH' : 'TV'} ${version}`,
    filename, originalName, checksum: text(payload.checksum) || text(existing?.checksum),
    sizeBytes: number(payload.sizeBytes, number(existing?.sizeBytes)), notes: text(payload.notes) || text(existing?.notes),
    source: text(payload.source) || text(existing?.source) || 'scan',
    createTime: text(existing?.createTime) || text(payload.createTime) || now, updateTime: text(payload.updateTime) || now };
}
export function normalizeUploadedMedia(input: Record<string, any>) {
  const filename = input.filename || createMediaFilename(input.originalName);
  return { ...(input.kind === undefined ? {} : { kind: input.kind }), filename,
    ...(input.originalName === undefined ? {} : { originalName: input.originalName }),
    type: input.mimeType || input.type || 'application/octet-stream', storage: input.storage ?? 'local',
    url: input.url || `/api/media/${filename}`, checksum: text(input.checksum), sizeBytes: number(input.sizeBytes) };
}
