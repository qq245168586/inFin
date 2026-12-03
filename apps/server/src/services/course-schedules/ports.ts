import type { PgExecutor } from "../../data/postgres/index.js";
import type { CoursePackageRecord, ScopeUser } from "../course-catalog/index.js";

export interface ScheduleUnitOfWork {
  transaction<T>(work: (tx: PgExecutor) => Promise<T>): Promise<T>;
}
export type ScheduleUser = ScopeUser | null;
export interface ScheduleCourseBasics {
  id: number;
  coursePackageId?: number;
  name: string;
  version?: string;
  description?: string;
  topic?: string;
  rotationType?: string;
  stationRules?: Record<string, string>;
}
export interface ScheduleContentSnapshot {
  packages: CoursePackageRecord[];
  courses: ScheduleCourseBasics[];
}
export interface ScheduleCourseContentPort {
  /**
   * Same course-domain transaction, no JSON or cross-schema SQL. Return serialized
   * basics (never scripts) and package grants in source order. Hold deletion/update
   * locks until commit; every participant takes course_schedule_guard FIRST.
   */
  readSnapshot(tx: PgExecutor): Promise<ScheduleContentSnapshot>;
}
export interface ScheduleOptions {
  user?: ScheduleUser;
  coursePackageId?: unknown;
  timeZone?: string;
  today?: string;
  allowImplicitCoursePackage?: boolean;
}
export interface ScheduleRecord {
  id: number;
  courseId?: number | null;
  coursePackageId?: number | null;
  courseName?: string | null;
  version?: string | null;
  beginTime?: string | null;
  duration?: number | null;
  [key: string]: unknown;
}
export interface SchedulePayload {
  id?: unknown;
  courseId?: unknown;
  coursePackageId?: unknown;
  version?: unknown;
  beginTime?: unknown;
  date?: unknown;
  duration?: unknown;
}
export interface CopyWeekPayload {
  coursePackageId?: unknown;
  sourceWeekStart?: unknown;
  targetWeekStart?: unknown;
  replaceExisting?: unknown;
}
