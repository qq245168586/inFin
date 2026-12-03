import type { PgExecutor, PgUnitOfWork } from '../../data/postgres/index.js';
import { listPackageRecords, serializeAppPackage } from '../../domain/app-packages.js';
import { MEDIA_FIELDS, PACKAGE_FIELDS, encodeRecord, decodeRecord, type AssetRecord } from './record.js';
import { normalizeUploadedMedia, normalizeAppPackageRecord, text } from './normalize.js';

type Table = 'media_assets' | 'app_packages';
const fields = (table: Table) => table === 'media_assets' ? MEDIA_FIELDS : PACKAGE_FIELDS;

/** Metadata only. File discovery and filesystem writes have a separate owner. */
export class AssetRegistryRepository {
  constructor(private readonly uow: Pick<PgUnitOfWork, 'transaction'>) {}

  private async lock(tx: PgExecutor) {
    await tx.query("SELECT pg_advisory_xact_lock(hashtext('infini.asset-registry.ids'))");
  }
  private async advance(tx: PgExecutor) {
    await tx.query('UPDATE asset_registry_generation SET revision=revision+1 WHERE singleton=1');
  }

  private async insert(tx: PgExecutor, table: Table, record: AssetRecord) {
    const mapping = fields(table);
    const encoded = encodeRecord(record, mapping);
    const columns = [...Object.values(mapping), 'field_order', 'extensions'];
    const values = [...encoded.values, JSON.stringify(encoded.order), JSON.stringify(encoded.extensions)];
    await tx.query(`INSERT INTO ${table} (${columns.join(',')}) VALUES (${values.map((_, i) => `$${i + 1}`).join(',')})`, values);
  }

  /** Import is explicit and atomic. No upsert may overwrite an existing identity. */
  async importRecords(media: AssetRecord[], packages: AssetRecord[]) {
    await this.uow.transaction(async tx => {
      // Every allocator/importer in this domain participates in this transaction lock.
      await tx.query("SELECT pg_advisory_xact_lock(hashtext('infini.asset-registry.ids'))");
      for (const record of media) await this.insert(tx, 'media_assets', record);
      for (const record of packages) await this.insert(tx, 'app_packages', record);
      await this.advance(tx);
      for (const table of ['media_assets', 'app_packages'] as const) {
        // Never reduce a sequence after rollback or a prior deleted high ID.
        const sequence = await tx.query<{ value: string }>(`SELECT nextval(pg_get_serial_sequence('${table}','id'))::text AS value`);
        await tx.query(`SELECT setval(pg_get_serial_sequence('${table}','id'), GREATEST($1::bigint, COALESCE((SELECT MAX(id) FROM ${table}),1)), true)`, [sequence.rows[0].value]);
      }
    });
  }

  async getMediaRecord(filename: string) {
    return this.uow.transaction(async tx => {
      const result = await tx.query('SELECT * FROM media_assets WHERE filename=$1 ORDER BY source_order LIMIT 1', [filename]);
      return result.rows[0] ? decodeRecord(result.rows[0], MEDIA_FIELDS) : null;
    });
  }

  /** Exact URL subset only; ascending source order preserves legacy duplicate-URL last-wins maps. */
  async getMediaByUrls(urls: string[]): Promise<AssetRecord[]> {
    if (!Array.isArray(urls) || urls.length > 4096 || urls.some(url => typeof url !== 'string' || !url.length || url.length > 8192)) {
      throw new SyntaxError('Invalid media URLs');
    }
    if (!urls.length) return [];
    return this.uow.transaction(async tx => {
      const result = await tx.query('SELECT * FROM media_assets WHERE url=ANY($1::text[]) ORDER BY source_order', [[...new Set(urls)]]);
      return result.rows.map(row => decodeRecord(row, MEDIA_FIELDS));
    });
  }

  async createUploadedMedia(input: Omit<AssetRecord, 'id'>) {
    return this.uow.transaction(async tx => {
      await tx.query("SELECT pg_advisory_xact_lock(hashtext('infini.asset-registry.ids'))");
      const id = await tx.query<{ value: string }>("SELECT nextval(pg_get_serial_sequence('media_assets','id'))::text AS value");
      const record = { id: Number(id.rows[0].value), ...normalizeUploadedMedia(input) } as AssetRecord;
      await this.insert(tx, 'media_assets', record);
      return record;
    });
  }

  async listAppPackages(platform = '') {
    return this.uow.transaction(async tx => {
      const result = await tx.query('SELECT * FROM app_packages WHERE visible ORDER BY source_order');
      return listPackageRecords(result.rows.map(row => decodeRecord(row, PACKAGE_FIELDS)), platform);
    });
  }

  async getAppPackageById(value: unknown) {
    const id = Number(value);
    if (!Number.isSafeInteger(id) || id <= 0) return null;
    return this.uow.transaction(async tx => {
      const result = await tx.query('SELECT * FROM app_packages WHERE id=$1 AND visible', [id]);
      return result.rows[0] ? serializeAppPackage(decodeRecord(result.rows[0], PACKAGE_FIELDS)) : null;
    });
  }

  private async savePackage(tx: PgExecutor, payload: Record<string, any>, now: string) {
    const found = await tx.query('SELECT * FROM app_packages WHERE filename=$1 FOR UPDATE', [text(payload.filename)]);
    const existing = found.rows[0] ? decodeRecord(found.rows[0], PACKAGE_FIELDS) : null;
    const id = existing?.id ?? Number((await tx.query<{ id: string }>("SELECT nextval(pg_get_serial_sequence('app_packages','id'))::text AS id")).rows[0].id);
    const record = normalizeAppPackageRecord(payload, existing, id, now);
    if (!existing) await this.insert(tx, 'app_packages', record);
    else {
      const encoded = encodeRecord(record, PACKAGE_FIELDS);
      const columns = [...Object.values(PACKAGE_FIELDS), 'field_order', 'extensions'];
      await tx.query(`UPDATE app_packages SET ${columns.map((column, index) => `${column}=$${index + 1}`).join(',')},visible=true WHERE id=$1`,
        [...encoded.values, JSON.stringify(encoded.order), JSON.stringify(encoded.extensions)]);
    }
    return record;
  }

  async registerUploadedAppPackage(payload: Record<string, any>) {
    if (!text(payload.filename)) throw new Error('Package filename required');
    return this.uow.transaction(async tx => {
      await this.lock(tx);
      const now = new Date().toISOString();
      const record = await this.savePackage(tx, { ...payload, source: text(payload.source) || 'upload', updateTime: now }, now);
      await this.advance(tx);
      return serializeAppPackage(record);
    });
  }

  async beginPackageScan(): Promise<string> {
    return this.uow.transaction(async tx => {
      const result = await tx.query<{ revision: string }>('SELECT revision::text FROM asset_registry_generation WHERE singleton=1');
      if (result.rows.length !== 1) throw new Error('Asset registry generation missing');
      return result.rows[0].revision;
    });
  }

  /** Compare-and-swap fences uploads, imports and other scans without holding SQL locks during file IO. */
  async reconcilePackageScan(revision: string, discovered: Record<string, any>[]): Promise<boolean> {
    return this.uow.transaction(async tx => {
      await this.lock(tx);
      const current = await tx.query<{ revision: string }>('SELECT revision::text FROM asset_registry_generation WHERE singleton=1 FOR UPDATE');
      if (current.rows[0]?.revision !== revision) return false;
      const names = discovered.map(item => text(item.filename));
      if (names.some(name => !name) || new Set(names).size !== names.length) throw new Error('Invalid scan snapshot');
      await tx.query('UPDATE app_packages SET visible=false WHERE NOT(filename=ANY($1::text[]))', [names]);
      for (const item of discovered) {
        // Discovery owns only filesystem-derived fields; upload/import metadata stays authoritative.
        await this.savePackage(tx, { filename: item.filename, checksum: item.checksum, sizeBytes: item.sizeBytes,
          updateTime: item.updateTime, createTime: item.createTime }, new Date().toISOString());
      }
      await this.advance(tx);
      return true;
    });
  }
}
