import type { PgExecutor } from '../../data/postgres/index.js';
import { CoursePackageScope } from '../course-catalog/scope.js';
import { createContentRules } from './legacy-rules.js';
import type { ContentRecord, ContentSnapshot, ContentUser } from './model.js';
import { lockCourseScheduleDomain, readContentEntity } from './postgres-store.js';

export interface CourseReadSelection {
  user?: ContentUser | null;
  coursePackageId?: unknown;
  id?: unknown;
  packageOnly?: boolean;
  basics?: boolean;
  summary?: boolean;
}

/** Read-only package projection, preserving catalog order/null/absent semantics. */
export async function readContentPackages(tx: PgExecutor): Promise<ContentRecord[]> {
  const lock = await tx.query('SELECT singleton_id FROM course_package_order WHERE singleton_id = 1 FOR SHARE');
  if (lock.rowCount !== 1) throw new Error('Course catalog migration missing');
  const packages = await tx.query(`SELECT id, name, description, access_scope, is_default, create_time, update_time,
    course_ids_null, extensions, absent_fields FROM course_packages WHERE deleted_at IS NULL ORDER BY source_ordinal FOR SHARE`);
  const links = await tx.query('SELECT package_id, course_id FROM course_package_links ORDER BY package_id, sort_order');
  const byPackage = new Map<string, number[]>();
  for (const row of links.rows) {
    const key = String(row.package_id);
    const ids = byPackage.get(key) ?? []; ids.push(Number(row.course_id)); byPackage.set(key, ids);
  }
  return packages.rows.map(row => {
    const record: ContentRecord = { ...row.extensions, id: Number(row.id), name: row.name, description: row.description,
      accessScope: row.access_scope, isDefault: row.is_default, createTime: row.create_time, updateTime: row.update_time,
      courseIds: row.course_ids_null ? null : byPackage.get(String(row.id)) ?? [] };
    for (const field of row.absent_fields) delete record[field];
    return record;
  });
}

/** Scope is evaluated on IDs/ownership BEFORE loading any course document. */
export async function readCourseState(tx: PgExecutor, selection: CourseReadSelection = {}): Promise<ContentSnapshot> {
  await lockCourseScheduleDomain(tx, 'read');
  const packages = await readContentPackages(tx);
  const requestedId = Number(selection.id);
  const scopeRows = selection.id === undefined
    ? await tx.query('SELECT id, owner_package_id FROM courses WHERE deleted_at IS NULL ORDER BY source_ordinal')
    : Number.isSafeInteger(requestedId) && requestedId > 0
      ? await tx.query('SELECT id, owner_package_id FROM courses WHERE deleted_at IS NULL AND id = $1', [requestedId])
      : { rows: [] };
  const scopes = scopeRows.rows.map(row => ({ id: Number(row.id), coursePackageId: Number(row.owner_package_id) || 0 }));
  const scope = new CoursePackageScope(packages, scopes);
  const allowed = scope.getUserVisibleCourseIdSet(selection.user ?? null, selection.coursePackageId);
  const packageIds = selection.packageOnly ? scope.getCoursePackageCourseIdSet(selection.coursePackageId) : null;
  const ids = scopes.filter(row => (allowed === null || allowed.has(row.id)) && (packageIds === null || packageIds.has(row.id)) &&
    (selection.id === undefined || row.id === Number(selection.id))).map(row => row.id);
  const { records } = await readContentEntity(tx, 'courses', ids, selection.basics ? 'basics' : selection.summary ? 'summary' : 'full');
  const state: ContentSnapshot = { courses: records, coursePackages: packages, actions: [], actionTypes: [], lessonTypes: [], templates: [], schedules: [] };
  await readCourseLookups(tx, state);
  return state;
}

/** Names only: persisted scripts need no action/media lookup; old conversion does. */
async function readCourseLookups(tx: PgExecutor, state: ContentSnapshot) {
  const typeIds = new Set<number>();
  const actionIds = new Set<number>();
  const rules = createContentRules(state);
  const addAction = (value: unknown) => {
    const id = String(value ?? '').trim();
    if (/^[1-9]\d*$/.test(id) && Number.isSafeInteger(Number(id))) actionIds.add(Number(id));
  };
  for (const course of state.courses) {
    const types = course.typeIds ?? course.script?.typeIds ?? [];
    const first = Array.isArray(types) ? types.map(Number).find(id => Number.isFinite(id) && id > 0) : undefined;
    if (first !== undefined && Number.isSafeInteger(first)) typeIds.add(first);
    if (course.script) continue;
    for (const id of rules.collectActionIdsFromCourseScript(course)) addAction(id);
    for (const item of [...(Array.isArray(course.warmups) ? course.warmups : []), ...(Array.isArray(course.cooldown?.items) ? course.cooldown.items : [])]) addAction(item?.actionId);
    for (const screen of Array.isArray(course.screens) ? course.screens : []) {
      for (const item of Array.isArray(screen?.items) ? screen.items : []) addAction(item?.actionId);
    }
  }
  if (typeIds.size) {
    const result = await tx.query('SELECT id, name FROM lesson_types WHERE deleted_at IS NULL AND id = ANY($1::bigint[]) ORDER BY source_ordinal', [[...typeIds]]);
    state.lessonTypes = result.rows.map(row => ({ id: Number(row.id), name: row.name }));
  }
  if (actionIds.size) {
    const result = await tx.query('SELECT id, name FROM actions WHERE deleted_at IS NULL AND id = ANY($1::bigint[]) ORDER BY source_ordinal', [[...actionIds]]);
    state.actions = result.rows.map(row => ({ id: Number(row.id), name: row.name }));
  }
}
