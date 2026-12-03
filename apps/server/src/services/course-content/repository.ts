import { createContentRules } from './legacy-rules.js';
import { allocateContentId, loadContentTransaction, persistContentChanges, persistContentCounters, readContentEntity, writeContentRecord } from './postgres-store.js';
import { contentId, specFor, type ContentEntity, type ContentOptions, type ContentRecord, type ContentSnapshot, type ContentUnitOfWork, type ContentUser, type CourseScheduleReferences } from './model.js';
import type { PgExecutor } from '../../data/postgres/index.js';
import { postgresCourseScheduleReferences } from './schedule-port.js';
import { validateContent } from './errors.js';
import type { ContentMetadataOptions } from './metadata.js';
import { readCourseState, type CourseReadSelection } from './course-read.js';

type Rules = ReturnType<typeof createContentRules>;
type Actor = ContentUser | null;

/** PostgreSQL is authoritative. Legacy rules operate only on this transaction's detached rows. */
export class CourseContentRepository {
  constructor(private readonly uow: ContentUnitOfWork, private readonly scheduleReferences: CourseScheduleReferences = postgresCourseScheduleReferences,
    private readonly clock = () => new Date().toISOString()) {}

  private read<T>(work: (rules: Rules) => T): Promise<T> {
    return this.uow.transaction(async tx => {
      const context = await loadContentTransaction(tx, 'read');
      return work(createContentRules(context.state, this.clock));
    });
  }
  private mutate<T>(work: (rules: Rules, state: ContentSnapshot) => T): Promise<T> {
    return this.uow.transaction(tx => this.mutateInTransaction(tx, work));
  }
  private readCourses<T>(selection: CourseReadSelection, work: (rules: Rules) => T): Promise<T> {
    return this.uow.transaction(async tx => work(createContentRules(await readCourseState(tx, selection), this.clock)));
  }
  private async mutateInTransaction<T>(tx: PgExecutor, work: (rules: Rules, state: ContentSnapshot) => T, courseId?: number): Promise<T> {
      const context = await loadContentTransaction(tx);
      if (courseId !== undefined) {
        const schedules = await this.scheduleReferences.readSchedules(tx, courseId);
        if (!Array.isArray(schedules) || schedules.some(row => row.courseId !== courseId || (row.beginTime != null && typeof row.beginTime !== 'string'))) {
          throw new Error('Invalid course schedule reference snapshot');
        }
        context.state.schedules = structuredClone([...schedules]);
      }
      const before = structuredClone(context.state);
      const rules = createContentRules(context.state, this.clock, list => allocateContentId(context, list));
      const result = validateContent(() => work(rules, context.state));
      await persistContentChanges(tx, context, before, this.clock(), rules.collectActionIdsFromCourseScript);
      return structuredClone(result);
  }

  listActionTypes(user: Actor = null, options: ContentOptions = {}) { return this.read(r => r.listActionTypes(user, options)); }
  addActionType(payload: any, user: Actor = null, options: ContentOptions = {}) { return this.mutate(r => r.addActionType(payload, user, options)); }
  listLessonTypes(user: Actor = null, options: ContentOptions = {}) { return this.read(r => r.listLessonTypes(user, options)); }
  addLessonType(payload: any, user: Actor = null, options: ContentOptions = {}) { return this.mutate(r => r.addLessonType(payload, user, options)); }
  /** Domain CRUD extensions; legacy HTTP only exposes list/add and is unchanged. */
  saveActionType(payload: any, user: Actor = null, options: ContentOptions = {}) { return this.saveType('actionTypes', payload, user, options); }
  saveLessonType(payload: any, user: Actor = null, options: ContentOptions = {}) { return this.saveType('lessonTypes', payload, user, options); }
  deleteActionType(id: number, user: Actor = null, options: ContentOptions = {}) { return this.deleteType('actionTypes', id, user, options); }
  deleteLessonType(id: number, user: Actor = null, options: ContentOptions = {}) { return this.deleteType('lessonTypes', id, user, options); }

  private saveType(entity: 'actionTypes' | 'lessonTypes', payload: any, user: Actor, options: ContentOptions) {
    return this.mutate((rules, state) => {
      const existing = state[entity].find(row => row.id === Number(payload?.id));
      if (!existing) return entity === 'actionTypes' ? rules.addActionType(payload, user, options) : rules.addLessonType(payload, user, options);
      const visible: ContentRecord[] = entity === 'actionTypes' ? rules.listActionTypes(user, options) : rules.listLessonTypes(user, options);
      if (!visible.some(row => row.id === existing.id)) throw new Error('当前账号不能修改其它课程包下的类型。');
      const next = rules.normalizeActionTypeRecord({ ...existing, ...payload, id: existing.id,
        coursePackageIds: rules.resolveWriteCoursePackageIds(user, payload.coursePackageIds, existing.coursePackageIds, options) });
      const duplicate = state[entity].find(row => row.id !== next.id &&
        rules.normalizeActionTypeRecord(row).name.toLowerCase() === next.name.toLowerCase() &&
        rules.normalizeActionTypeRecord(row).coursePackageIds.some((id: number) => next.coursePackageIds.includes(id)));
      if (!duplicate) {
        state[entity] = state[entity].map(row => row.id === next.id ? next : row);
        if (entity === 'lessonTypes') for (const course of state.courses) {
          if (course.typeIds?.includes(next.id)) rules.syncActionCourseTagsForCourse(course);
        }
        return next;
      }
      // Match the legacy normalization merge: union package edges and replace references.
      duplicate.coursePackageIds = [...new Set([...(duplicate.coursePackageIds ?? []), ...next.coursePackageIds])];
      state[entity] = state[entity].filter(row => row.id !== existing.id);
      const dependents = entity === 'actionTypes' ? [state.actions] : [state.courses, state.templates];
      for (const records of dependents) for (const record of records) {
        if (!record.typeIds?.some((id: number) => Number(id) === existing.id)) continue;
        record.typeIds = [...new Set(record.typeIds.map((id: number) => Number(id) === existing.id ? duplicate.id : id))];
        if (entity === 'lessonTypes' && state.courses.includes(record)) rules.syncActionCourseTagsForCourse(record);
      }
      return rules.normalizeActionTypeRecord(duplicate);
    });
  }
  private deleteType(entity: 'actionTypes' | 'lessonTypes', id: number, user: Actor, options: ContentOptions) {
    contentId(id);
    return this.mutate((rules, state) => {
      const visible: ContentRecord[] = entity === 'actionTypes' ? rules.listActionTypes(user, options) : rules.listLessonTypes(user, options);
      if (!visible.some(row => row.id === id)) return { ok: false, message: '类型不存在。' };
      const dependents = entity === 'actionTypes' ? state.actions : [...state.courses, ...state.templates];
      if (dependents.some(row => row.typeIds?.some((value: number) => Number(value) === id))) return { ok: false, message: '类型已被引用，暂时不能删除。' };
      state[entity] = state[entity].filter(row => row.id !== id);
      return { ok: true };
    });
  }
  listActions(user: Actor = null, options: ContentOptions = {}) { return this.read(r => r.listActions(user, options)); }
  getActionById(id: unknown) { return this.read(r => r.getActionById(id)); }
  saveAction(payload: any, user: Actor = null, options: ContentOptions = {}) { return this.mutate(r => r.saveAction(payload, user, options)); }
  deleteAction(id: unknown, user: Actor = null, options: ContentOptions = {}) { return this.mutate(r => r.deleteAction(id, user, options)); }
  listCourses(user: Actor = null, options: ContentOptions = {}) { return this.readCourses({ user, ...options }, r => r.listCourses(user, options)); }
  listCourseSummaries(user: Actor = null, options: ContentOptions = {}) { return this.readCourses({ user, ...options, summary: true }, r => r.listCourseSummaries(user, options)); }
  getCourseById(id: unknown) { return this.readCourses({ id }, r => r.getCourseById(id)); }
  saveCourse(payload: any, user: Actor = null, options: ContentOptions = {}) {
    return this.uow.transaction(tx => this.saveCourseInTransaction(tx, payload, user, options));
  }
  saveCourseInTransaction(tx: PgExecutor, payload: any, user: Actor = null, options: ContentOptions = {}) {
    return this.mutateInTransaction(tx, r => r.saveCourse(payload, user, options));
  }
  deleteCourse(id: unknown, user: Actor = null, options: ContentOptions = {}) {
    return this.uow.transaction(tx => this.deleteCourseInTransaction(tx, id, user, options));
  }
  deleteCourseInTransaction(tx: PgExecutor, id: unknown, user: Actor = null, options: ContentOptions = {}) {
    return this.mutateInTransaction(tx, r => r.deleteCourse(id, user, options), contentId(Number(id)));
  }
  listTemplates(user: Actor = null, options: ContentOptions = {}) { return this.read(r => r.listTemplates(user, options)); }
  getTemplateById(id: unknown, user: Actor = null, options: ContentOptions = {}) { return this.read(r => r.getTemplateById(id, user, options)); }
  saveTemplate(payload: any, user: Actor = null, options: ContentOptions = {}) { return this.mutate(r => r.saveTemplate(payload, user, options)); }
  deleteTemplate(id: unknown, user: Actor = null, options: ContentOptions = {}) { return this.mutate(r => r.deleteTemplate(id, user, options)); }
  listCourseOptions(packageId: unknown = '', user: Actor = null) {
    return this.readCourses({ user, coursePackageId: packageId, packageOnly: true, basics: true }, r => r.listCourseOptions(packageId as any, user));
  }

  /** All content fields and mixed-course visibility derive from one guarded SQL snapshot. */
  readEditorContent(user: Actor = null, options: ContentMetadataOptions = {}) {
    return this.uow.transaction(async tx => {
      const scope = Number(options.coursePackageId) > 0 ? { coursePackageId: Number(options.coursePackageId) } : {};
      const fullId = options.includeFullCourses === true && Number(options.courseId) > 0 ? Number(options.courseId) : undefined;
      const state = await readCourseState(tx, { user, ...scope, summary: options.includeFullCourses !== true || fullId !== undefined });
      if (fullId !== undefined && state.courses.some(course => course.id === fullId)) {
        const { records } = await readContentEntity(tx, 'courses', [fullId]);
        state.courses = state.courses.map(course => course.id === fullId ? records[0] : course);
      }
      state.actionTypes = (await readContentEntity(tx, 'actionTypes')).records;
      state.lessonTypes = (await readContentEntity(tx, 'lessonTypes')).records;
      if (options.includeActions !== false) state.actions = (await readContentEntity(tx, 'actions')).records;
      if (options.includeTemplates !== false) state.templates = (await readContentEntity(tx, 'templates')).records;
      const rules = createContentRules(state, this.clock);
      const summaries: ContentRecord[] = rules.listCourseSummaries(user, scope);
      let courses = summaries;
      let coursesMode = 'summary';
      if (options.includeFullCourses === true && Number(options.courseId) > 0) {
        const id = Number(options.courseId);
        if (summaries.some(course => course.id === id)) {
          courses = summaries.map(course => course.id === id ? rules.getCourseById(id) : course);
          coursesMode = 'mixed';
        }
      } else if (options.includeFullCourses === true) {
        courses = rules.listCourses(user, scope); coursesMode = 'full';
      }
      return { actionTypes: rules.listActionTypes(user, scope), lessonTypes: rules.listLessonTypes(user, scope),
        actions: options.includeActions === false ? [] : rules.listActions(user, scope), courses, coursesMode,
        templates: options.includeTemplates === false ? { warmup: [], cooldown: [], training: [], course: [] } : rules.listTemplates(user, scope) };
    });
  }

  getVisibleAction(id: unknown, user: Actor, options: ContentOptions = {}) {
    return this.read(rules => rules.listActions(user, options).find((row: ContentRecord) => row.id === Number(id)) ?? null);
  }
  getVisibleCourse(id: unknown, user: Actor, options: ContentOptions = {}) {
    return this.readCourses({ user, ...options, id }, rules => rules.getCourseById(id));
  }

  /** Trusted restoration/export API, deliberately separate from authenticated HTTP methods. */
  getRecord(entity: ContentEntity, id: number): Promise<ContentRecord | null> {
    specFor(entity); contentId(id);
    return this.uow.transaction(async tx => (await loadContentTransaction(tx, 'read')).state[entity].find(record => record.id === id) ?? null);
  }
  insertRecord(entity: ContentEntity, record: ContentRecord, sourceOrdinal?: number) {
    return this.importRecords(entity, [record], sourceOrdinal === undefined ? undefined : [sourceOrdinal]).then(records => records[0]);
  }
  importRecords(entity: ContentEntity, records: readonly ContentRecord[], sourceOrdinals?: readonly number[]): Promise<ContentRecord[]> {
    specFor(entity);
    if (sourceOrdinals && sourceOrdinals.length !== records.length) return Promise.reject(new Error('Source ordinal count mismatch'));
    return this.uow.transaction(async tx => {
      const context = await loadContentTransaction(tx);
      const rules = createContentRules(context.state, this.clock);
      for (const [index, record] of records.entries()) {
        await writeContentRecord(tx, context, entity, record, this.clock(), sourceOrdinals?.[index], true);
        if (entity === 'courses') {
          let position = 0;
          for (const actionId of rules.collectActionIdsFromCourseScript(record.script ?? {})) {
            await tx.query('INSERT INTO course_action_refs (course_id, action_id, sort_order) VALUES ($1,$2,$3)', [record.id, actionId, position++]);
          }
        }
      }
      await persistContentCounters(tx, context);
      return structuredClone([...records]);
    });
  }
}
