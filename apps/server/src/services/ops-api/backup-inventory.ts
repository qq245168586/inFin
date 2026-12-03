import fs from 'node:fs/promises';
import { constants } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';
import { DATABASE_OWNERS } from '../service-runtime/config.js';

export interface PostgresBackupSnapshot {
  usingExternalDataRoot: boolean; backupCount: number; latestBackupAt: string;
  backupCountUnit: 'owner-archive'; backupVerification: 'manifest-sha256'; restoreVerification: 'not-verified-by-ops';
  backupsByOwner: Record<string, { backupCount: number; latestBackupAt: string }>;
}
export interface PostgresBackupPort { read(): Promise<PostgresBackupSnapshot> }

/** Verified manifest and actual pg_dump archives; integrity is not restoration proof. */
export class PostgresBackupInventory implements PostgresBackupPort {
  constructor(private readonly root: string) { if (!path.isAbsolute(root)) throw new Error('Absolute PG backup root required'); }
  private async layout() {
    for (const dir of [this.root, ...DATABASE_OWNERS.map(owner => path.join(this.root, owner))]) {
      const stat = await fs.lstat(dir);
      if (!stat.isDirectory() || stat.isSymbolicLink() || (stat.mode & 0o022)) throw new Error('Unsafe PG backup directory');
      await fs.access(dir, constants.R_OK);
    }
  }
  async readiness() { await this.read(); }
  async read(): Promise<PostgresBackupSnapshot> {
    await this.layout();
    const handle = await fs.open(path.join(this.root, 'manifest.json'), constants.O_RDONLY | constants.O_NOFOLLOW);
    let manifest: any;
    try {
      const stat = await handle.stat();
      if (!stat.isFile() || stat.size > 2 * 1024 * 1024 || (stat.mode & 0o022)) throw new Error('Unsafe backup manifest');
      manifest = JSON.parse(await handle.readFile('utf8'));
    } finally { await handle.close(); }
    if (manifest?.version !== 1 || !Array.isArray(manifest.backups) || manifest.backups.length > 4096) throw new Error('Invalid backup manifest');
    const entries = new Map<string, { owner: string; file: string; sizeBytes: number; sha256: string; createdAt: string }>();
    for (const value of manifest.backups) {
      if (!value || !DATABASE_OWNERS.includes(value.owner) || typeof value.file !== 'string' ||
          !/^[A-Za-z0-9][A-Za-z0-9._-]{0,190}\.(dump|backup)$/.test(value.file) || !Number.isSafeInteger(value.sizeBytes) || value.sizeBytes < 32 ||
          !/^[a-f0-9]{64}$/.test(value.sha256) || typeof value.createdAt !== 'string' || !Number.isFinite(Date.parse(value.createdAt)) ||
          !/^\d{4}-\d\d-\d\dT.*Z$/.test(value.createdAt)) throw new Error('Invalid backup manifest entry');
      const key = `${value.owner}/${value.file}`;
      if (entries.has(key)) throw new Error('Duplicate backup manifest entry');
      entries.set(key, value);
    }
    const backupsByOwner: PostgresBackupSnapshot['backupsByOwner'] = {};
    let total = 0, latest = 0;
    for (const owner of DATABASE_OWNERS) {
      const dir = path.join(this.root, owner);
      const files = await fs.readdir(dir, { withFileTypes: true });
      if (files.length > 4096) throw new Error('PG backup inventory budget exceeded');
      let count = 0, ownerLatest = 0;
      for (const file of files) {
        if (!/^[A-Za-z0-9][A-Za-z0-9._-]{0,190}\.(dump|backup)$/.test(file.name)) continue;
        if (!file.isFile() || file.isSymbolicLink()) throw new Error('Unsafe PG backup file');
        const evidence = entries.get(`${owner}/${file.name}`);
        if (!evidence) throw new Error('Untracked PostgreSQL archive');
        const handle = await fs.open(path.join(dir, file.name), constants.O_RDONLY | constants.O_NOFOLLOW);
        try {
          const stat = await handle.stat();
          const header = Buffer.alloc(8); await handle.read(header, 0, 8, 0);
          if (!stat.isFile() || stat.size !== evidence.sizeBytes || (stat.mode & 0o022) || header.subarray(0, 5).toString() !== 'PGDMP' || header[5] !== 1) {
            throw new Error('Unrecognized PostgreSQL archive');
          }
          const hash = createHash('sha256');
          const chunk = Buffer.alloc(1024 * 1024);
          let position = 0;
          while (position < stat.size) {
            const { bytesRead } = await handle.read(chunk, 0, Math.min(chunk.length, stat.size - position), position);
            if (!bytesRead) throw new Error('Incomplete PostgreSQL archive');
            hash.update(chunk.subarray(0, bytesRead)); position += bytesRead;
          }
          const after = await handle.stat();
          if (after.size !== stat.size || after.mtimeMs !== stat.mtimeMs || hash.digest('hex') !== evidence.sha256) throw new Error('PostgreSQL archive integrity mismatch');
          entries.delete(`${owner}/${file.name}`);
          count++; ownerLatest = Math.max(ownerLatest, Date.parse(evidence.createdAt));
        } finally { await handle.close(); }
      }
      backupsByOwner[owner] = { backupCount: count, latestBackupAt: ownerLatest ? new Date(ownerLatest).toISOString() : '' };
      total += count; latest = Math.max(latest, ownerLatest);
    }
    if (entries.size) throw new Error('Missing PostgreSQL archive');
    const bundledStorage = path.resolve(fileURLToPath(new URL('../../../storage/', import.meta.url)));
    const relative = path.relative(bundledStorage, path.resolve(this.root));
    return { usingExternalDataRoot: relative.startsWith('..' + path.sep) || path.isAbsolute(relative), backupCount: total,
      latestBackupAt: latest ? new Date(latest).toISOString() : '', backupCountUnit: 'owner-archive', backupVerification: 'manifest-sha256', restoreVerification: 'not-verified-by-ops', backupsByOwner };
  }
}
