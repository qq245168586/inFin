import type { PgExecutor } from '../../data/postgres/index.js';
import type { ScopeUser } from '../course-catalog/scope.js';

export type ContentEntity = 'actions' | 'actionTypes' | 'lessonTypes' | 'courses' | 'templates';
export interface ContentRecord { id: number; [key: string]: any }
export interface ContentUser extends ScopeUser { nickname?: string; accountNamespace?: string }
export interface ContentOptions { coursePackageId?: unknown }
export interface ContentUnitOfWork { transaction<T>(work: (tx: PgExecutor) => Promise<T>): Promise<T> }
export interface CourseScheduleReference { courseId: number; beginTime?: string | null }
/** Called after the shared schedule guard is locked, using the SAME course DB transaction. */
export interface CourseScheduleReferences {
  readSchedules(tx: PgExecutor, courseId: number): Promise<readonly CourseScheduleReference[]>;
}
export type ContentSnapshot = Record<ContentEntity, ContentRecord[]> & { coursePackages: ContentRecord[]; schedules: CourseScheduleReference[] };
export type ContentOperation = 'listActionTypes' | 'addActionType' | 'listLessonTypes' | 'addLessonType' | 'listActions' | 'getActionById' |
  'saveAction' | 'deleteAction' | 'listCourses' | 'listCourseSummaries' | 'getCourseById' | 'saveCourse' | 'deleteCourse' |
  'listTemplates' | 'getTemplateById' | 'saveTemplate' | 'deleteTemplate' | 'listCourseOptions';
export type ContentRules = Record<ContentOperation, (...args: any[]) => any> & {
  getCourseBasicsById(id: unknown): any;
  collectActionIdsFromCourseScript(script: any): Set<string>;
  coerceCourseScript(source: any): any;
  normalizeActionTypeRecord(record: any): ContentRecord;
  resolveWriteCoursePackageIds(user: any, requested: any, existing: any, options: any): number[];
  syncActionCourseTagsForCourse(course: any): boolean;
};
type Scalar = { column: string; kind: 'text' | 'number' };
type Relation = { table: string; column: string; kind: 'text' | 'number' };
export interface EntitySpec { table: string; scalars: Record<string, Scalar>; documents: Record<string, string>; relations: Record<string, Relation> }
const text = (column: string): Scalar => ({ column, kind: 'text' });
const number = (column: string): Scalar => ({ column, kind: 'number' });
const audit = { author: text('author'), ownerUsername: text('owner_username'), createTime: text('create_time'), updateTime: text('update_time') };
export const entitySpecs: Record<ContentEntity, EntitySpec> = {
  actions: { table: 'actions', scalars: { name: text('name'), description: text('description'), ...audit }, documents: { media: 'media_text' }, relations: {
    coursePackageIds: { table: 'action_packages', column: 'package_id', kind: 'number' },
    typeIds: { table: 'action_type_links', column: 'type_id', kind: 'number' },
    courseTags: { table: 'action_course_tags', column: 'tag', kind: 'text' },
  } },
  actionTypes: { table: 'action_types', scalars: { name: text('name') }, documents: {}, relations: {
    coursePackageIds: { table: 'action_type_packages', column: 'package_id', kind: 'number' },
  } },
  lessonTypes: { table: 'lesson_types', scalars: { name: text('name') }, documents: {}, relations: {
    coursePackageIds: { table: 'lesson_type_packages', column: 'package_id', kind: 'number' },
  } },
  courses: { table: 'courses', scalars: { name: text('name'), creator: text('creator'), ...audit,
    version: text('version'), description: text('description'), topic: text('topic'), rotationType: text('rotation_type'), coursePackageId: number('owner_package_id') },
    documents: { metadata: 'metadata_text', stationRules: 'station_rules_text', summary: 'summary_text', logoMedia: 'logo_media_text' },
    relations: { typeIds: { table: 'course_type_links', column: 'type_id', kind: 'number' } },
  },
  templates: { table: 'templates', scalars: { name: text('name'), kind: text('kind'), ...audit,
    courseName: text('course_name'), description: text('description'), topic: text('topic'), rotationType: text('rotation_type'),
    creator: text('creator'), sourceCourseId: number('source_course_id'), coursePackageId: number('legacy_package_id') },
    documents: { script: 'script_text', section: 'section_text', videoGroup: 'video_group_text', metadata: 'metadata_text',
      stationRules: 'station_rules_text', summary: 'summary_text', logoMedia: 'logo_media_text' },
    relations: { coursePackageIds: { table: 'template_packages', column: 'package_id', kind: 'number' },
      typeIds: { table: 'template_type_links', column: 'type_id', kind: 'number' } },
  },
};
export const contentEntities = Object.keys(entitySpecs) as ContentEntity[];
export function specFor(entity: ContentEntity): EntitySpec {
  if (!Object.hasOwn(entitySpecs, entity)) throw new Error('Unknown content entity');
  return entitySpecs[entity];
}
export function contentId(value: unknown): number {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value <= 0) throw new Error('Invalid content ID');
  return value;
}
export function assertJson(value: unknown, parents = new Set<object>()): void {
  if (value === null || typeof value === 'string' || typeof value === 'boolean') return;
  if (typeof value === 'number' && Number.isFinite(value)) return;
  if (typeof value !== 'object' || parents.has(value)) throw new Error('Expected acyclic JSON content');
  if (!Array.isArray(value) && Object.getPrototypeOf(value) !== Object.prototype && Object.getPrototypeOf(value) !== null) throw new Error('Expected plain JSON content');
  parents.add(value);
  for (const child of Array.isArray(value) ? value : Object.values(value)) assertJson(child, parents);
  parents.delete(value);
}
export function knownFields(entity: ContentEntity): Set<string> {
  const spec = specFor(entity);
  return new Set(['id', ...Object.keys(spec.scalars), ...Object.keys(spec.documents), ...Object.keys(spec.relations), ...(entity === 'courses' ? ['script'] : [])]);
}
export function extensions(entity: ContentEntity, record: ContentRecord): Record<string, unknown> {
  const known = knownFields(entity);
  return Object.fromEntries(Object.entries(record).filter(([field]) => !known.has(field)));
}
