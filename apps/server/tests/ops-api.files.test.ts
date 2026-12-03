import { mkdtemp, mkdir, rm, writeFile, readFile, symlink, realpath, readdir } from 'node:fs/promises';
import path from 'node:path';
import { tmpdir } from 'node:os';
import { describe, it, expect, vi } from 'vitest';

async function withFiles(work: (ctx: any) => Promise<void>) {
  const root = await realpath(await mkdtemp(path.join(tmpdir(), 'infini-ops-files-')));
  const original = process.env.INFINI_DATA_ROOT;
  vi.resetModules(); process.env.INFINI_DATA_ROOT = root;
  const { OpsLogFiles } = await import('../src/services/ops-api/log-files.js');
  const files = new OpsLogFiles(root, 7, () => new Date('2026-12-03T03:00:00Z'));
  try { await files.initialize(); await work({ root, files, OpsLogFiles }); }
  finally {
    await files.close();
    if (original === undefined) delete process.env.INFINI_DATA_ROOT; else process.env.INFINI_DATA_ROOT = original;
    await rm(root, { recursive: true, force: true }); vi.resetModules();
  }
}
const filter = { namespace: 'venue-a', deviceId: 'tv1', topic: 'control', type: 'start', date: '2026-12-03', limit: '10' };

describe('ops legacy-log adapter and retention on isolated files', () => {
  it('reads the actual legacy helper format and keeps newest matching history', async () => {
    await withFiles(async ({ root, files }) => {
      const dir = path.join(root, 'mqtt-logs', filter.date, 'venue-a'); await mkdir(dir, { recursive: true, mode: 0o700 });
      const events = Array.from({ length: 12 }, (_, i) => ({ id: String(i), receivedAt: `2026-12-03T03:00:${String(i).padStart(2, '0')}Z`,
        namespace: 'venue-a', deviceId: 'TV1', topic: 'infini/tv/control/venue-a', type: 'start', payload: { i } }));
      await writeFile(path.join(dir, 'TV1.jsonl'), events.map(row => JSON.stringify(row)).join('\n') + '\ncorrupt-tail\n', { mode: 0o600 });
      expect(await files.read(filter)).toEqual(events.slice(2).reverse());
      expect(await files.read({ ...filter, namespace: 'other' })).toEqual([]);
      await expect(files.read({ ...filter, namespace: '../secret' })).rejects.toThrow();
    });
  });
  it('rejects file/directory symlinks and over-budget scans instead of leaking or returning empty success', async () => {
    await withFiles(async ({ root, files }) => {
      const dir = path.join(root, 'mqtt-logs', filter.date, 'venue-a'); await mkdir(dir, { recursive: true, mode: 0o700 });
      const secret = path.join(root, 'private.jsonl'); await writeFile(secret, '{"secret":"NEVER_READ"}', { mode: 0o600 });
      await symlink(secret, path.join(dir, 'TV1.jsonl'));
      await expect(files.read(filter)).rejects.toThrow('Unsafe log file');
      await rm(path.join(dir, 'TV1.jsonl'));
      await rm(dir, { recursive: true }); await symlink(root, dir);
      await expect(files.read(filter)).rejects.toThrow('Unsafe ops storage directory');
      await rm(dir); await mkdir(dir, { mode: 0o700 });
      const fs = await import('node:fs/promises');
      const handle = await fs.open(path.join(dir, 'TV1.jsonl'), 'w', 0o600); await handle.truncate(65 * 1024 * 1024); await handle.close();
      await expect(files.read(filter)).rejects.toThrow('budget');
      expect(await readFile(secret, 'utf8')).toContain('NEVER_READ');
    });
  });
  it('validates ingress paths, redacts before persisting, publishes only after append and drains close', async () => {
    await withFiles(async ({ root, files }) => {
      const publish = vi.fn();
      files.append('infini/tv/control/..', Buffer.from('{"deviceId":"TV1","type":"start"}'), publish);
      files.append('infini/tv/control/venue-a', Buffer.from('{"deviceId":"../../secret","type":"start"}'), publish);
      files.append('infini/tv/control/venue-a', Buffer.alloc(65537), publish);
      files.append('infini/tv/control/venue-a', Buffer.from('{"deviceId":"tv1","type":"start","accessToken":"NEVER_STORE","value":42}'), publish);
      await files.close(); expect(publish).toHaveBeenCalledTimes(1);
      const saved = await readFile(path.join(root, 'mqtt-logs', filter.date, 'venue-a', 'TV1.jsonl'), 'utf8');
      expect(saved).not.toContain('NEVER_STORE');
      expect((await files.read(filter))[0]).toMatchObject({ direction: 'in', payload: { value: 42, accessToken: '[redacted]' } });
    });
  });
  it('removes only expired generated logs and preserves recent/foreign files and symlink targets', async () => {
    await withFiles(async ({ root, files }) => {
      for (const day of ['2026-11-01', '2026-12-03']) {
        const dir = path.join(root, 'mqtt-logs', day, 'venue-a'); await mkdir(dir, { recursive: true, mode: 0o700 });
        await writeFile(path.join(dir, 'TV1.jsonl'), '{}\n', { mode: 0o600 });
        await writeFile(path.join(dir, 'keep.txt'), 'foreign', { mode: 0o600 });
      }
      const outside = path.join(root, 'outside.jsonl'); await writeFile(outside, 'preserve', { mode: 0o600 });
      await symlink(outside, path.join(root, 'mqtt-logs', '2026-11-01', 'venue-a', 'TV2.jsonl'));
      await files.cleanup();
      expect(await readdir(path.join(root, 'mqtt-logs', '2026-11-01', 'venue-a'))).toEqual(expect.arrayContaining(['keep.txt', 'TV2.jsonl']));
      await expect(readFile(path.join(root, 'mqtt-logs', '2026-11-01', 'venue-a', 'TV1.jsonl'))).rejects.toThrow();
      expect(await readFile(path.join(root, 'mqtt-logs', '2026-12-03', 'venue-a', 'TV1.jsonl'), 'utf8')).toBe('{}\n');
      expect(await readFile(outside, 'utf8')).toBe('preserve');
    });
  });
  it('refuses a different captured helper root and unconfigured or unsafe retention values', async () => {
    await withFiles(async ({ root, OpsLogFiles }) => {
      expect(() => new OpsLogFiles(root + '-other')).toThrow('immutable');
      for (const value of [2, NaN, Infinity, 1000]) expect(() => new OpsLogFiles(root, value)).toThrow('retention');
    });
  });
});
