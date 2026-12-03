import { createHash } from 'node:crypto';
import type { PgExecutor } from '../../data/postgres/index.js';
import { assertJson, contentEntities, contentId, extensions, specFor, type ContentEntity, type ContentRecord, type ContentSnapshot } from './model.js';
import { courseBasicsColumns, courseBasicsJoin, courseSummaryColumns } from './course-basics-sql.js';

export interface ContentTransaction {
  state: ContentSnapshot;
  order: Record<ContentEntity, Map<number, number>>;
  counters: Record<ContentEntity, { nextId: number; nextOrdinal: number }>;
}

/** One shared lock order with course-catalog; no independent nested UoW. */
export async function loadContentTransaction(tx: PgExecutor, mode: 'read' | 'write' = 'write'): Promise<ContentTransaction> {
  await lockCourseScheduleDomain(tx, mode);
  const catalog = await tx.query('SELECT singleton_id FROM course_package_order WHERE singleton_id = 1 FOR UPDATE');
  if (catalog.rows.length !== 1) throw new Error('Course catalog migration missing');
  const allocator = await tx.query('SELECT * FROM content_entity_order ORDER BY entity FOR UPDATE');
  if (allocator.rows.length !== contentEntities.length) throw new Error('Course content migration missing');
  const counters = Object.fromEntries(allocator.rows.map(row => [row.entity, {
    nextId: contentId(Number(row.next_id)), nextOrdinal: Number(row.next_ordinal),
  }])) as ContentTransaction['counters'];
  const state = { coursePackages: [], schedules: [] } as unknown as ContentSnapshot;
  const order = {} as ContentTransaction['order'];
  // These are course-catalog's existing physical columns, not a second package copy.
  const packages = await tx.query('SELECT * FROM course_packages WHERE deleted_at IS NULL ORDER BY source_ordinal FOR UPDATE');
  const packageLinks = await tx.query('SELECT * FROM course_package_links ORDER BY package_id, sort_order');
  state.coursePackages = packages.rows.map(row => {
    const record: ContentRecord = { ...row.extensions, id: Number(row.id), name: row.name, description: row.description,
      accessScope: row.access_scope, isDefault: row.is_default, createTime: row.create_time, updateTime: row.update_time,
      courseIds: row.course_ids_null ? null : packageLinks.rows.filter(link => link.package_id === row.id).map(link => Number(link.course_id)) };
    for (const field of row.absent_fields) delete record[field];
    return record;
  });
  for (const entity of contentEntities) {
    const loaded = await readContentEntity(tx, entity);
    order[entity] = loaded.order;
    state[entity] = loaded.records;
  }
  return { state, order, counters };
}

/** Shared lossless row decoder; caller owns locks. Optional IDs constrain parents AND ordered edges. */
export async function readContentEntity(tx: PgExecutor, entity: ContentEntity, ids?: readonly number[], projection: 'full' | 'basics' | 'summary' = 'full'): Promise<{ records: ContentRecord[]; order: Map<number, number> }> {
  const spec = specFor(entity);
  const selected = ids && [...new Set(ids.map(contentId))];
  if (selected && !selected.length) return { records: [] as ContentRecord[], order: new Map<number, number>() };
  const projected = entity === 'courses' && projection !== 'full';
  const sql = entity === 'courses'
    ? `SELECT ${projected ? projection === 'summary' ? courseSummaryColumns : courseBasicsColumns : 'c.*, r.serialized_script'} FROM courses c LEFT JOIN course_script_revisions r ON r.course_id = c.id AND r.revision = c.script_revision ${projected ? courseBasicsJoin : ''} WHERE c.deleted_at IS NULL${selected ? ' AND c.id = ANY($1::bigint[])' : ''} ORDER BY c.source_ordinal`
    : `SELECT * FROM ${spec.table} WHERE deleted_at IS NULL${selected ? ' AND id = ANY($1::bigint[])' : ''} ORDER BY source_ordinal`;
  const { rows } = await tx.query(sql, selected ? [selected] : []);
  const links: Record<string, Map<number, unknown[]>> = {};
  for (const [field, relation] of Object.entries(spec.relations)) {
    links[field] = new Map();
    const result = await tx.query(`SELECT * FROM ${relation.table}${selected ? ' WHERE record_id = ANY($1::bigint[])' : ''} ORDER BY record_id, sort_order`, selected ? [selected] : []);
    for (const row of result.rows) {
      const id = Number(row.record_id);
      const values = links[field].get(id) ?? [];
      values.push(relation.kind === 'number' ? Number(row[relation.column]) : row[relation.column]);
      links[field].set(id, values);
    }
  }
  const order = new Map(rows.map(row => [Number(row.id), Number(row.source_ordinal)]));
  const records = rows.map(row => {
    const values: ContentRecord = { ...JSON.parse(row.extensions_text), id: contentId(Number(row.id)) };
    for (const [field, column] of Object.entries(spec.scalars)) {
      values[field] = row[column.column] === null ? null : column.kind === 'number' ? Number(row[column.column]) : row[column.column];
    }
    for (const [field, column] of Object.entries(spec.documents)) values[field] = row[column] === null ? null : JSON.parse(row[column]);
    for (const field of Object.keys(spec.relations)) values[field] = row.null_arrays.includes(field) ? null : links[field].get(values.id) ?? [];
    if (entity === 'courses') values.script = row.serialized_script === null ? null : JSON.parse(row.serialized_script);
    return Object.fromEntries(row.field_order.map((field: string) => [field, values[field]])) as ContentRecord;
  });
  const legacyIds = rows.filter(row => row.requires_full_course).map(row => Number(row.id));
  if (legacyIds.length) {
    // Legacy conversion needs its original shape; never approximate an imported document.
    const full = await readContentEntity(tx, 'courses', legacyIds);
    const byId = new Map(full.records.map(record => [record.id, record]));
    return { records: records.map(record => byId.get(record.id) ?? record), order };
  }
  return { records, order };
}

/** A composed writer must request UPDATE at entry, never upgrade a shared read mid-flight. */
export async function lockCourseScheduleDomain(tx: PgExecutor, mode: 'read' | 'write') {
  const result = await tx.query(`SELECT singleton_id FROM course_schedule_guard WHERE singleton_id = 1 FOR ${mode === 'write' ? 'UPDATE' : 'SHARE'}`);
  if (result.rowCount !== 1) throw new Error('Course schedule migration/guard missing');
}

export function allocateContentId(context: ContentTransaction, list: ContentRecord[]): number {
  const entity = contentEntities.find(entity => context.state[entity] === list);
  if (!entity) throw new Error('Unknown content allocator');
  const id = contentId(context.counters[entity].nextId);
  context.counters[entity].nextId = contentId(id + 1);
  return id;
}

export async function writeContentRecord(tx: PgExecutor, context: ContentTransaction, entity: ContentEntity,
  record: ContentRecord, timestamp: string, sourceOrdinal?: number, inserting = false) {
  const spec = specFor(entity);
  assertJson(record);
  if (record === null || typeof record !== 'object' || Array.isArray(record)) throw new Error('Expected a content record object');
  contentId(record.id);
  const counter = context.counters[entity];
  const ordinal = sourceOrdinal ?? context.order[entity].get(record.id) ?? counter.nextOrdinal;
  if (!Number.isSafeInteger(ordinal) || ordinal < 0 || !Number.isSafeInteger(ordinal + 1)) throw new Error('Invalid content source ordinal');
  const columns = ['id', 'source_ordinal', 'field_order', 'null_arrays', 'extensions_text'];
  const values: unknown[] = [record.id, ordinal, JSON.stringify(Object.keys(record)),
    JSON.stringify(Object.keys(spec.relations).filter(field => record[field] === null)), JSON.stringify(extensions(entity, record))];
  for (const [field, column] of Object.entries(spec.scalars)) {
    const value = record[field] ?? null;
    if (value !== null && (column.kind === 'text' ? typeof value !== 'string' : typeof value !== 'number' || !Number.isSafeInteger(value) || value < 0)) {
      throw new Error(`Invalid content ${entity}.${field}`);
    }
    columns.push(column.column); values.push(value);
  }
  for (const [field, column] of Object.entries(spec.documents)) {
    columns.push(column); values.push(Object.hasOwn(record, field) ? JSON.stringify(record[field]) : null);
  }
  const markers = values.map((_, index) => `$${index + 1}`).join(', ');
  const existing = context.order[entity].has(record.id);
  if (inserting || !existing) {
    await tx.query(`INSERT INTO ${spec.table} (${columns.join(', ')}) VALUES (${markers})`, values);
  } else {
    await tx.query(`UPDATE ${spec.table} SET ${columns.slice(1).map((column, i) => `${column} = $${i + 2}`).join(', ')} WHERE id = $1`, values);
  }
  for (const [field, relation] of Object.entries(spec.relations)) {
    if (record[field] != null && !Array.isArray(record[field])) throw new Error(`Invalid content ${entity}.${field}`);
    await tx.query(`DELETE FROM ${relation.table} WHERE record_id = $1`, [record.id]);
    for (const [position, value] of (record[field] ?? []).entries()) {
      if (relation.kind === 'number') contentId(value);
      else if (typeof value !== 'string') throw new Error(`Invalid content ${entity}.${field}`);
      await tx.query(`INSERT INTO ${relation.table} (record_id, sort_order, ${relation.column}) VALUES ($1, $2, $3)`, [record.id, position, value]);
    }
  }
  if (entity === 'courses') await writeScript(tx, record, timestamp);
  counter.nextId = Math.max(counter.nextId, contentId(record.id + 1));
  counter.nextOrdinal = Math.max(counter.nextOrdinal, ordinal + 1);
  context.order[entity].set(record.id, ordinal);
}

async function writeScript(tx: PgExecutor, record: ContentRecord, timestamp: string) {
  if (!Object.hasOwn(record, 'script')) {
    await tx.query('UPDATE courses SET script_revision = NULL WHERE id = $1', [record.id]);
    return;
  }
  const serialized = JSON.stringify(record.script);
  const previous = await tx.query('SELECT revision, serialized_script FROM course_script_revisions WHERE course_id = $1 ORDER BY revision DESC LIMIT 1', [record.id]);
  let revision = Number(previous.rows[0]?.revision ?? 0);
  if (!previous.rows.length || previous.rows[0].serialized_script !== serialized) {
    revision += 1;
    await tx.query('INSERT INTO course_script_revisions (course_id, revision, serialized_script, source_sha256, created_at) VALUES ($1,$2,$3,$4,$5)',
      [record.id, revision, serialized, createHash('sha256').update(serialized).digest('hex'), timestamp]);
  }
  await tx.query('UPDATE courses SET script_revision = $1 WHERE id = $2', [revision, record.id]);
}

export async function persistContentChanges(tx: PgExecutor, context: ContentTransaction, before: ContentSnapshot, timestamp: string,
  actionIds: (script: unknown) => Set<string>) {
  for (const entity of contentEntities) {
    const previous = new Map(before[entity].map(record => [record.id, record]));
    const remaining = new Set(context.state[entity].map(record => record.id));
    for (const record of before[entity]) if (!remaining.has(record.id)) {
      await tx.query(`UPDATE ${specFor(entity).table} SET deleted_at = $1 WHERE id = $2`, [timestamp, record.id]);
    }
    for (const next of context.state[entity]) {
      const original = previous.get(next.id);
      if (JSON.stringify(original) === JSON.stringify(next)) continue;
      // Legacy saves normalize known DTO fields; retain imported unknown fields separately.
      const preserved = { ...(original ? extensions(entity, original) : {}), ...next };
      await writeContentRecord(tx, context, entity, preserved, timestamp);
      if (entity === 'courses') {
        await tx.query('DELETE FROM course_action_refs WHERE course_id = $1', [next.id]);
        let position = 0;
        for (const id of actionIds(next.script ?? {})) {
          await tx.query('INSERT INTO course_action_refs (course_id, action_id, sort_order) VALUES ($1,$2,$3)', [next.id, id, position++]);
        }
      }
    }
  }
  const previousPackages = new Map(before.coursePackages.map(record => [record.id, record]));
  for (const record of context.state.coursePackages) {
    const previous = previousPackages.get(record.id);
    if (JSON.stringify(previous) === JSON.stringify(record)) continue;
    const absent = ['name', 'description', 'accessScope', 'isDefault', 'createTime', 'updateTime', 'courseIds'].filter(field => record[field] === undefined);
    await tx.query('UPDATE course_packages SET update_time = $1, course_ids_null = $2, absent_fields = $3 WHERE id = $4',
      [record.updateTime ?? null, record.courseIds === null, JSON.stringify(absent), record.id]);
    await tx.query('DELETE FROM course_package_links WHERE package_id = $1', [record.id]);
    for (const [position, id] of (record.courseIds ?? []).entries()) {
      await tx.query('INSERT INTO course_package_links (package_id, sort_order, course_id) VALUES ($1,$2,$3)', [record.id, position, contentId(id)]);
    }
  }
  await persistContentCounters(tx, context);
}
export async function persistContentCounters(tx: PgExecutor, context: ContentTransaction) {
  for (const entity of contentEntities) {
    const counter = context.counters[entity];
    await tx.query('UPDATE content_entity_order SET next_id = $1, next_ordinal = $2 WHERE entity = $3', [counter.nextId, counter.nextOrdinal, entity]);
  }
}
