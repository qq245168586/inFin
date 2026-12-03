export const MEDIA_FIELDS = Object.freeze({ id: 'id', kind: 'kind', filename: 'filename', originalName: 'original_name',
  type: 'mime_type', storage: 'storage', url: 'url', checksum: 'checksum', sizeBytes: 'size_bytes' });
export const PACKAGE_FIELDS = Object.freeze({ id: 'id', platform: 'platform', version: 'version', label: 'label',
  filename: 'filename', originalName: 'original_name', checksum: 'checksum', sizeBytes: 'size_bytes', notes: 'notes',
  source: 'source', createTime: 'create_time', updateTime: 'update_time' });
export type AssetRecord = Record<string, unknown> & { id: number; filename: string };

function assertJson(value: unknown, ancestors = new Set<object>()): void {
  if (value === null || typeof value === 'string' || typeof value === 'boolean') return;
  if (typeof value === 'number' && Number.isFinite(value)) return;
  if (typeof value !== 'object' || ancestors.has(value)) throw new Error('Asset record must contain JSON values');
  if (!Array.isArray(value) && Object.getPrototypeOf(value) !== Object.prototype && Object.getPrototypeOf(value) !== null) {
    throw new Error('Asset record must contain plain JSON objects');
  }
  ancestors.add(value);
  if (Array.isArray(value)) {
    for (let i = 0; i < value.length; i++) assertJson(value[i], ancestors);
  } else {
    for (const item of Object.values(value)) assertJson(item, ancestors);
  }
  ancestors.delete(value);
}

/** SQL identifiers come only from these module-owned mappings, never payload keys. */
export function encodeRecord(record: AssetRecord, fields: Record<string, string>) {
  assertJson(record);
  if (!Number.isSafeInteger(record.id) || record.id <= 0 || typeof record.filename !== 'string' || !record.filename) {
    throw new Error('Invalid asset identity');
  }
  const order = Object.keys(record);
  const extensions = Object.fromEntries(Object.entries(record).filter(([key]) => !Object.hasOwn(fields, key)));
  for (const [key, value] of Object.entries(record)) {
    if (Object.hasOwn(fields, key) && value !== null && key !== 'id' &&
      (key === 'sizeBytes' ? typeof value !== 'number' || !Number.isFinite(value) : typeof value !== 'string')) {
      throw new Error(`Unsupported asset field: ${key}`);
    }
  }
  return { order, extensions, values: Object.keys(fields).map(key => record[key] ?? null) };
}

export function decodeRecord(row: Record<string, any>, fields: Record<string, string>): AssetRecord {
  const entries = row.field_order.map((key: string) => [key, Object.hasOwn(fields, key)
    ? key === 'id' ? Number(row.id) : row[fields[key]] : row.extensions[key]]);
  const record = Object.fromEntries(entries) as AssetRecord;
  if (!Number.isSafeInteger(record.id) || record.id <= 0) throw new Error('Unsafe asset ID');
  return record;
}
