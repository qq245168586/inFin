import fs from 'node:fs/promises';
import { constants } from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { readOpsEvents } from '../mqtt-ops-log.js';
import type { OpsFilter, OpsRecord } from './ports.js';
import { SAFE_SEGMENT, validDay, sanitizeOpsValue } from './safety.js';

// The legacy helper captures env at module evaluation. Never silently read a different root.
const capturedDataRoot = process.env.INFINI_DATA_ROOT ? path.resolve(process.env.INFINI_DATA_ROOT) : undefined;
const fileName = /^[A-Za-z0-9_-]{1,80}\.jsonl$/;
export function localDay(date = new Date()) {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
}
export async function checkedDirectory(root: string): Promise<void> {
  if (!path.isAbsolute(root)) throw new Error('Explicit absolute ops storage path required');
  const stat = await fs.lstat(root);
  if (!stat.isDirectory() || stat.isSymbolicLink() || (stat.mode & 0o022)) throw new Error('Unsafe ops storage directory');
  await fs.access(root, constants.R_OK | constants.W_OK);
}

/** Reuses the legacy reader only after containment, symlink, IO and scan-budget checks. */
export class OpsLogFiles {
  readonly root: string;
  private pending: Promise<unknown> = Promise.resolve();
  private queued = 0;
  private failure: unknown;
  constructor(readonly dataRoot: string, readonly retentionDays = 7, private readonly now = () => new Date()) {
    if (!capturedDataRoot || path.resolve(dataRoot) !== capturedDataRoot || process.env.INFINI_DATA_ROOT !== capturedDataRoot) {
      throw new Error('Ops log helper requires immutable explicit INFINI_DATA_ROOT before process import');
    }
    if (!Number.isSafeInteger(retentionDays) || retentionDays < 3 || retentionDays > 365) throw new Error('Invalid MQTT log retention');
    this.root = path.join(dataRoot, 'mqtt-logs');
  }
  async initialize() {
    await checkedDirectory(this.dataRoot);
    await fs.mkdir(this.root, { recursive: true, mode: 0o700 });
    await this.readiness();
  }
  async readiness() { await checkedDirectory(this.root); if (this.failure) throw new Error('Ops log persistence unavailable'); }
  async read(filter: OpsFilter): Promise<OpsRecord[]> {
    await this.readiness();
    const day = filter.date || localDay(this.now());
    if (!validDay(day) || (filter.namespace && !SAFE_SEGMENT.test(filter.namespace)) || (filter.deviceId && !SAFE_SEGMENT.test(filter.deviceId))) throw new Error('Unsafe MQTT log query');
    await this.preflight(day, filter.namespace, filter.deviceId.toUpperCase());
    // Passing an explicit date avoids the helper consulting a different clock midway through the read.
    return readOpsEvents({ ...filter, date: day, limit: Number(filter.limit) || 200 }).map(sanitizeOpsValue);
  }
  private async preflight(day: string, namespace: string, device: string) {
    const base = path.join(this.root, day);
    const exists = await fs.lstat(base).catch(error => { if (error.code === 'ENOENT') return null; throw error; });
    if (!exists) return;
    await checkedDirectory(base);
    const directories = namespace ? [namespace] : (await fs.readdir(base, { withFileTypes: true })).map(entry => {
      if (entry.isSymbolicLink()) throw new Error('Unsafe log symlink');
      if (!entry.isDirectory()) return '';
      if (!SAFE_SEGMENT.test(entry.name)) throw new Error('Unsafe log namespace');
      return entry.name;
    }).filter(Boolean);
    let bytes = 0, count = 0;
    if (directories.length > 2048) throw new Error('Ops scan budget exceeded');
    for (const ns of directories) {
      const dir = path.join(base, ns);
      const stat = await fs.lstat(dir).catch(error => { if (error.code === 'ENOENT') return null; throw error; });
      if (!stat) continue;
      await checkedDirectory(dir);
      const names = device ? [`${device}.jsonl`] : (await fs.readdir(dir)).filter(name => name.endsWith('.jsonl'));
      for (const name of names) {
        if (!fileName.test(name)) throw new Error('Unsafe log filename');
        const target = path.join(dir, name);
        const entry = await fs.lstat(target).catch(error => { if (error.code === 'ENOENT') return null; throw error; });
        if (!entry) continue;
        if (!entry.isFile() || entry.isSymbolicLink() || (entry.mode & 0o022)) throw new Error('Unsafe log file');
        bytes += entry.size; count++;
        if (count > 2048 || bytes > 64 * 1024 * 1024) throw new Error('Ops scan budget exceeded');
        const handle = await fs.open(target, constants.O_RDONLY | constants.O_NOFOLLOW);
        await handle.close();
      }
    }
  }
  append(topic: string, buffer: Buffer, publish: (event: OpsRecord) => void): void {
    if (buffer.length > 64 * 1024 || topic.length > 512 || /[\x00-\x1f\x7f]/.test(topic)) return;
    if (this.queued >= 128) { this.failure = new Error('MQTT log queue full'); return; }
    let payload: any;
    try { payload = JSON.parse(buffer.toString('utf8')); } catch { payload = { raw: buffer.toString('utf8') }; }
    const parts = topic.split('/');
    const segment = parts.indexOf('control') >= 0 ? parts.indexOf('control') : parts.indexOf('session');
    const namespace = String(segment >= 0 && parts.length > segment + 1 ? parts[segment + 1] : payload?.venueId || payload?.accountNamespace || payload?.namespace || '').trim();
    const deviceId = String(payload?.deviceId || payload?.device_id || '').trim().toUpperCase();
    if ((namespace && !SAFE_SEGMENT.test(namespace)) || (deviceId && !SAFE_SEGMENT.test(deviceId))) return;
    const event = sanitizeOpsValue({ id: `${this.now().getTime()}-${randomUUID()}`, receivedAt: this.now().toISOString(), direction: 'in', topic,
      namespace, deviceId, type: String(payload?.type || payload?.action || payload?.event || '').trim(), payload });
    this.queued++;
    this.pending = this.pending.then(async () => {
      await this.readiness();
      const dayRoot = path.join(this.root, localDay(this.now()));
      await fs.mkdir(dayRoot, { mode: 0o700 });
    }).catch(error => {
      if (error?.code !== 'EEXIST') throw error;
    }).then(async () => {
      const dayRoot = path.join(this.root, localDay(this.now()));
      await checkedDirectory(dayRoot);
      const dir = path.join(dayRoot, namespace || '__unknown__');
      await fs.mkdir(dir, { mode: 0o700 }).catch(error => { if (error.code !== 'EEXIST') throw error; });
      await checkedDirectory(dir);
      const handle = await fs.open(path.join(dir, `${deviceId || '__unknown__'}.jsonl`), constants.O_WRONLY | constants.O_APPEND | constants.O_CREAT | constants.O_NOFOLLOW, 0o600);
      try {
        const stat = await handle.stat();
        if (!stat.isFile() || (stat.mode & 0o022)) throw new Error('Unsafe log target');
        const line = JSON.stringify(event) + '\n';
        if (stat.size + Buffer.byteLength(line) > 16 * 1024 * 1024) throw new Error('MQTT device log budget exceeded');
        await handle.writeFile(line);
      }
      finally { await handle.close(); }
      publish(event);
    }).catch(error => { this.failure = error; }).finally(() => { this.queued--; });
  }
  async cleanup() {
    await this.pending;
    await checkedDirectory(this.root);
    const cutoff = new Date(this.now()); cutoff.setUTCHours(0, 0, 0, 0); cutoff.setUTCDate(cutoff.getUTCDate() - this.retentionDays);
    for (const day of await fs.readdir(this.root, { withFileTypes: true })) {
      if (!day.isDirectory() || !validDay(day.name) || new Date(day.name + 'T00:00:00Z') >= cutoff) continue;
      const base = path.join(this.root, day.name); await checkedDirectory(base);
      for (const ns of await fs.readdir(base, { withFileTypes: true })) {
        if (!ns.isDirectory() || !SAFE_SEGMENT.test(ns.name)) continue;
        const dir = path.join(base, ns.name); await checkedDirectory(dir);
        for (const file of await fs.readdir(dir, { withFileTypes: true })) {
          if (file.isFile() && fileName.test(file.name)) await fs.unlink(path.join(dir, file.name));
        }
        await fs.rmdir(dir).catch(error => { if (error.code !== 'ENOTEMPTY' && error.code !== 'ENOENT') throw error; });
      }
      await fs.rmdir(base).catch(error => { if (error.code !== 'ENOTEMPTY' && error.code !== 'ENOENT') throw error; });
    }
  }
  async close() { await this.pending; }
}
