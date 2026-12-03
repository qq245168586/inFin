import { readCoursePackageScope } from "../course-catalog/scope-reader.js";
import { readCourseScope, readTvContentInTransaction } from "../course-content/index.js";
import { addDays, normalizedDate } from "./calendar.js";
import { normalizedId, SchedulePolicy } from "./policy.js";
import { ScheduleRepository } from "./repository.js";
import type { ScheduleRecord, ScheduleUnitOfWork } from "./ports.js";

export interface CourseTvSnapshotInput {
  date?: string;
  timeZone?: string;
  coursePackageId?: unknown;
  scheduleId?: unknown;
}

export class CourseTvSnapshotService {
  private readonly repository: ScheduleRepository;
  constructor(uow: ScheduleUnitOfWork, private readonly clock = () => new Date()) {
    this.repository = new ScheduleRepository(uow);
  }
  async readSnapshot(input: CourseTvSnapshotInput) {
    return this.snapshot(input);
  }
  async readCoachSnapshot(scheduleId: number, coursePackageId: number) {
    return this.snapshot({ scheduleId }, coursePackageId);
  }
  private async snapshot(input: CourseTvSnapshotInput, requiredPackageId?: number) {
    return this.repository.transaction(false, async session => {
      let records: ScheduleRecord[];
      if (Object.hasOwn(input, "scheduleId")) {
        // The old by-ID endpoint is not narrowed by the caller's active package/date.
        const id = Number(input.scheduleId);
        const record = Number.isSafeInteger(id) && id > 0 ? await session.get(id) : null;
        records = record ? [record] : [];
      } else {
        const activeId = normalizedId(input.coursePackageId);
        if (!Number.isSafeInteger(activeId) || activeId <= 0) return { schedules: [], courses: [], actions: [] };
        const pkg = await readCoursePackageScope(session.tx, activeId);
        if (!pkg) return { schedules: [], courses: [], actions: [] };
        const zone = input.timeZone || "Asia/Shanghai";
        const date = normalizedDate(input.date, this.clock(), zone);
        const candidates = await session.records(date, addDays(date, 1), zone);
        const scope = await readCourseScope(session.tx);
        const global = String(pkg.accessScope || "").trim().toUpperCase() === "GLOBAL";
        const allowed = new Set(pkg.courseIds || []);
        for (const course of scope) if (global || course.coursePackageId === activeId) allowed.add(course.id);
        records = candidates.filter(record => {
          const stored = normalizedId(record.coursePackageId);
          return stored > 0 ? stored === activeId : allowed.has(Number(record.courseId));
        });
      }
      if (requiredPackageId !== undefined) {
        const pkg = await readCoursePackageScope(session.tx, requiredPackageId);
        if (!pkg) return { schedules: [], courses: [], actions: [] };
        const courses = await readCourseScope(session.tx);
        const allowed = new Set(pkg.courseIds);
        for (const course of courses) {
          if (pkg.accessScope === 'GLOBAL' || course.coursePackageId === requiredPackageId) allowed.add(course.id);
        }
        records = records.filter(record => normalizedId(record.coursePackageId)
          ? Number(record.coursePackageId) === requiredPackageId : allowed.has(Number(record.courseId)));
      }
      const ids = [...new Set(records.map(record => Number(record.courseId)).filter(id => Number.isSafeInteger(id) && id > 0))];
      if (!ids.length) return { schedules: [], courses: [], actions: [] };
      const content = await readTvContentInTransaction(session.tx, ids);
      const available = new Set(content.courses.map(course => Number(course.id)));
      const policy = new SchedulePolicy({ packages: [], courses: content.courses.map(course => ({
        id: Number(course.id), coursePackageId: Number(course.coursePackageId) || 0, name: course.name,
        version: course.version, description: course.description, topic: course.topic, rotationType: course.rotationType,
        stationRules: course.stationRules
      })) });
      const schedules = records.filter(record => available.has(Number(record.courseId))).map(record => policy.summary(record))
        .sort((a, b) => Date.parse(String(a.beginTime)) - Date.parse(String(b.beginTime)));
      return { schedules, courses: content.courses, actions: content.actions };
    });
  }
}
