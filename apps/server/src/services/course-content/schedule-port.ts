import type { PgExecutor } from '../../data/postgres/index.js';
import type { ScheduleContentSnapshot } from '../course-schedules/ports.js';
import type { CourseScheduleReferences } from './model.js';
import { createContentRules } from './legacy-rules.js';
import { readCourseState } from './course-read.js';

/** Same-client adapter; the caller owns commit/rollback and the course-domain guard. */
export async function readScheduleContentSnapshot(tx: PgExecutor, clock = () => new Date().toISOString()): Promise<ScheduleContentSnapshot> {
  const state = await readCourseState(tx, { basics: true });
  const rules = createContentRules(state, clock);
  const courses = state.courses.map(record => rules.getCourseBasicsById(record.id));
  return { packages: state.coursePackages, courses };
}

/** Production reference read: no remote DB, outer transaction, or empty fallback. */
export const postgresCourseScheduleReferences: CourseScheduleReferences = {
  async readSchedules(tx, courseId) {
    const result = await tx.query('SELECT course_id, begin_time FROM course_schedules WHERE course_id = $1 ORDER BY source_ordinal', [courseId]);
    return result.rows.map(row => ({ courseId: Number(row.course_id), beginTime: row.begin_time }));
  },
};
