import type { PgExecutor } from "../../data/postgres/index.js";
import { packageId } from "../course-catalog/model.js";
import { readScheduleContentSnapshot } from "../course-content/index.js";
import { ScheduleRepository } from "./repository.js";
import { CourseSchedulesService } from "./service.js";
import type { ScheduleCourseContentPort, ScheduleUnitOfWork } from "./ports.js";

export class PostgresScheduleCourseContentPort implements ScheduleCourseContentPort {
  constructor(private readonly clock = () => new Date().toISOString()) {}
  readSnapshot(tx: PgExecutor) {
    return readScheduleContentSnapshot(tx, this.clock);
  }
}

/** Same course DB/transaction: no nested UoW, remote lookup, or fallback data. */
export async function readCourseScheduleReferences(tx: PgExecutor, courseId: number) {
  packageId(courseId);
  const guard = await tx.query("SELECT singleton_id FROM course_schedule_guard WHERE singleton_id = 1 FOR UPDATE");
  if (guard.rowCount !== 1) throw new Error("Schedule migration/guard missing");
  const { rows } = await tx.query("SELECT course_id, begin_time FROM course_schedules WHERE course_id = $1 ORDER BY source_ordinal", [courseId]);
  return rows.map(row => ({ courseId: Number(row.course_id), beginTime: row.begin_time as string | null }));
}

export function createCourseScheduleReferencePort() {
  return { readSchedules: readCourseScheduleReferences };
}

export function createPostgresCourseSchedulesService(uow: ScheduleUnitOfWork, clock = () => new Date()) {
  return new CourseSchedulesService(new ScheduleRepository(uow), new PostgresScheduleCourseContentPort(() => clock().toISOString()), clock);
}
