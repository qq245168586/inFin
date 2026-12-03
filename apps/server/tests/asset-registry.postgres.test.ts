import { test, expect } from 'vitest';
import { Client } from 'pg';
import { randomBytes } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { createPgUnitOfWork } from '../src/data/postgres/index.js';
import { AssetRegistryRepository } from '../src/services/asset-registry/repository.js';

test(
  'asset registry real PostgreSQL import, rollback, concurrent IDs and reconnect', async () => {
    expect(process.env.INFINI_POSTGRES_TEST_ALLOW_CREATE).toBe('1');
    const host = process.env.INFINI_POSTGRES_HOST!;
    expect(host?.startsWith('/') || host === '127.0.0.1' || host === '::1').toBe(true);
    const base = { host, port: Number(process.env.INFINI_POSTGRES_PORT), user: process.env.INFINI_POSTGRES_USER,
      password: process.env.INFINI_POSTGRES_PASSWORD, database: process.env.INFINI_POSTGRES_DATABASE || 'postgres' };
    const suffix = randomBytes(10).toString('hex');
    const database = `infini_rehearsal_asset_${suffix}`, role = `asset_test_${suffix}`;
    const password = randomBytes(24).toString('hex');
    const admin = new Client(base);
    let createdDb = false, createdRole = false;
    let owner: Client | undefined, uow: ReturnType<typeof createPgUnitOfWork> | undefined;
    await admin.connect();
    try {
      await admin.query(`CREATE DATABASE "${database}"`); createdDb = true;
      await admin.query(`CREATE ROLE "${role}" LOGIN PASSWORD '${password}'`); createdRole = true;
      owner = new Client({ ...base, database }); await owner.connect();
      await owner.query(await readFile(new URL('../src/services/asset-registry/schema.sql', import.meta.url), 'utf8'));
      await owner.query(`GRANT USAGE ON SCHEMA public TO "${role}"`);
      await owner.query(`GRANT SELECT,INSERT,UPDATE,DELETE ON ALL TABLES IN SCHEMA public TO "${role}"`);
      await owner.query(`GRANT USAGE,SELECT,UPDATE ON ALL SEQUENCES IN SCHEMA public TO "${role}"`);
      const config = { host, port: base.port, database, user: role, password, allowInsecureLoopback: true, connectionLimit: 12 };
      uow = createPgUnitOfWork(config);
      let repository = new AssetRegistryRepository(uow);
      const media = { filename: '动作.mp4', id: 900, storage: 'oss', url: 'https://fixture.invalid/action.mp4', checksum: null,
        extra: { untouched: ['俄文', null] } };
      const apk = { id: 100, filename: 'tv.apk', platform: 'tv', version: '1.0', updateTime: '2026-01-01T00:00:00.000Z' };
      await repository.importRecords([media], [apk]);
      expect(JSON.stringify(await repository.getMediaRecord(media.filename))).toBe(JSON.stringify(media));
      expect(await repository.getAppPackageById(100)).toEqual({ ...apk, downloadPath: '/api/app-packages/files/tv.apk' });
      expect(await repository.listAppPackages('coach')).toEqual([]);
      await expect(repository.importRecords([{ id: 999, filename: 'rolled-back.mp4' }], [apk])).rejects.toThrow();
      expect(await repository.getMediaRecord('rolled-back.mp4')).toBeNull();
      const saved = await Promise.all(Array.from({ length: 12 }, (_, index) => repository.createUploadedMedia({ filename: `${index}.mp4`, kind: 'video' })));
      expect(new Set(saved.map(row => row.id)).size).toBe(12);
      expect(saved.every(row => row.id > 900)).toBe(true);
      await uow.close(); uow = createPgUnitOfWork(config); repository = new AssetRegistryRepository(uow);
      expect(await repository.getMediaRecord(media.filename)).toEqual(media);
      expect(await repository.getMediaRecord('0.mp4')).toEqual(saved[0]);
      expect(await repository.getAppPackageById('invalid')).toBeNull();
      await expect(uow.transaction(tx => tx.query('CREATE TABLE forbidden(id int)'))).rejects.toThrow();
    } finally {
      await uow?.close(); await owner?.end();
      try { if (createdDb) await admin.query(`DROP DATABASE "${database}"`); }
      finally { try { if (createdRole) await admin.query(`DROP ROLE "${role}"`); } finally { await admin.end(); } }
    }
  }, 30_000);
