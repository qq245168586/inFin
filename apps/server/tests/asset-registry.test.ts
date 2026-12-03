import { test, expect } from 'vitest';
import { encodeRecord, decodeRecord, MEDIA_FIELDS } from '../src/services/asset-registry/record.js';

test('asset record roundtrip preserves unknown fields, missing values, null and key order', () => {
  const record = { filename: '俄文.mp4', extra: { a: 1, z: [null, 2] }, id: 3, kind: null };
  const encoded = encodeRecord(record, MEDIA_FIELDS);
  const row = { ...Object.fromEntries(Object.values(MEDIA_FIELDS).map((col, i) => [col, encoded.values[i]])),
    field_order: encoded.order, extensions: encoded.extensions };
  expect(JSON.stringify(decodeRecord(row, MEDIA_FIELDS))).toBe(JSON.stringify(record));
  expect(decodeRecord(row, MEDIA_FIELDS)).not.toHaveProperty('checksum');
});

test('migration rejects unsupported identity and lossy JSON input instead of silently rewriting', () => {
  for (const id of [0, -1, 1.2, Number.MAX_SAFE_INTEGER + 1]) {
    expect(() => encodeRecord({ id, filename: 'a' }, MEDIA_FIELDS)).toThrow();
  }
  for (const value of [undefined, NaN, Infinity, () => {}, new Date(), [undefined], new Array(2), 1n]) {
    expect(() => encodeRecord({ id: 1, filename: 'a', extra: value }, MEDIA_FIELDS)).toThrow();
  }
  const cycle: any = {}; cycle.self = cycle;
  expect(() => encodeRecord({ id: 1, filename: 'a', cycle }, MEDIA_FIELDS)).toThrow();
  expect(() => encodeRecord({ id: 1, filename: 'a', kind: {} }, MEDIA_FIELDS)).toThrow();
});
