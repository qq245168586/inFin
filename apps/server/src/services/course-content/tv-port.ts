import type { PgExecutor } from '../../data/postgres/index.js';
import { contentId, type ContentRecord, type ContentSnapshot } from './model.js';
import { createContentRules } from './legacy-rules.js';
import { lockCourseScheduleDomain, readContentEntity } from './postgres-store.js';

export interface TvContentSnapshot {
  courses: ContentRecord[];
  actions: Array<{ id: number; media: unknown }>;
}

/** Trusted internal read. Caller owns the course guard and transaction; never public HTTP. */
export async function readTvContentInTransaction(tx: PgExecutor, courseIds: readonly number[]): Promise<TvContentSnapshot> {
  const ids = new Set(courseIds.map(contentId));
  if (!ids.size) return { courses: [], actions: [] };
  await lockCourseScheduleDomain(tx, 'read');
  const { records } = await readContentEntity(tx, 'courses', [...ids]);
  const state: ContentSnapshot = { courses: records, actions: [], lessonTypes: [], actionTypes: [], templates: [], coursePackages: [], schedules: [] };
  const rules = createContentRules(state);
  const referenced = new Set<string>();
  const typeIds = new Set<number>();
  for (const course of records) {
    // Inspect stored shapes, not a preliminary conversion: legacy conversion allocates IDs.
    for (const id of rules.collectActionIdsFromCourseScript(course.script || course)) referenced.add(id);
    if (!course.script && !(course.sections && course.training)) {
      for (const item of [...(Array.isArray(course.warmups) ? course.warmups : []), ...(Array.isArray(course.cooldown?.items) ? course.cooldown.items : [])]) {
        addReference(referenced, item?.actionId);
      }
      for (const screen of Array.isArray(course.screens) ? course.screens : []) {
        for (const item of Array.isArray(screen?.items) ? screen.items : []) addReference(referenced, item?.actionId);
      }
    }
    const source = course.typeIds ?? course.script?.typeIds ?? [];
    // Only the first positive type participates in topic fallback, matching numberList().
    const first = Array.isArray(source) ? source.map(Number).find(value => Number.isFinite(value) && value > 0) : undefined;
    if (first !== undefined && Number.isSafeInteger(first)) typeIds.add(first);
  }
  if (typeIds.size) {
    const result = await tx.query('SELECT id, name FROM lesson_types WHERE deleted_at IS NULL AND id = ANY($1::bigint[]) ORDER BY source_ordinal', [[...typeIds]]);
    state.lessonTypes = result.rows.map(row => ({ id: Number(row.id), name: row.name }));
  }
  const actionIdsToRead = [...referenced].filter(value => /^[1-9]\d*$/.test(value) && Number.isSafeInteger(Number(value))).map(Number);
  if (actionIdsToRead.length) {
    const result = await tx.query('SELECT id, name, media_text FROM actions WHERE deleted_at IS NULL AND id = ANY($1::bigint[]) ORDER BY source_ordinal', [actionIdsToRead]);
    state.actions = result.rows.map(row => ({ id: Number(row.id), name: row.name, media: row.media_text === null ? null : JSON.parse(row.media_text) }));
  }
  const courses: ContentRecord[] = records.map(row => rules.getCourseById(row.id));
  const actionIds = new Set(courses.flatMap(course => [...rules.collectActionIdsFromCourseScript(course.script)]));
  const actions = state.actions.filter(row => actionIds.has(String(row.id)))
    .map(row => ({ id: row.id, media: row.media ?? null }));
  return { courses, actions };
}

function addReference(ids: Set<string>, value: unknown) {
  const id = String(value ?? '').trim();
  if (id) ids.add(id);
}
