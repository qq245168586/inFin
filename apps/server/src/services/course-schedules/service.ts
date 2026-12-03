import { packageId } from "../course-catalog/model.js";
import type { PgExecutor } from "../../data/postgres/index.js";
import { addDays, beginTime, calendarDate, dayDifference, normalizedDate, parseWeek, text, weekStart } from "./calendar.js";
import { normalizedId, SchedulePolicy } from "./policy.js";
import { ScheduleRepository, type ScheduleTransaction } from "./repository.js";
import type { CopyWeekPayload, ScheduleCourseContentPort, ScheduleOptions, SchedulePayload, ScheduleRecord, ScheduleUser } from "./ports.js";

export class CourseSchedulesService {
  constructor(private readonly repository: ScheduleRepository, private readonly content: ScheduleCourseContentPort,
    private readonly clock = () => new Date()) {}
  private async policy(session: ScheduleTransaction) {
    return new SchedulePolicy(await this.content.readSnapshot(session.tx));
  }
  private visible(records: ScheduleRecord[], policy: SchedulePolicy, options: ScheduleOptions) {
    const ids = policy.scope.getUserVisibleCoursePackageIdSet(options.user || null, options.coursePackageId);
    const requested = normalizedId(options.coursePackageId);
    return records.filter(item => (!ids || ids.has(normalizedId(item.coursePackageId, 1))) &&
      (!requested || normalizedId(item.coursePackageId, 1) === requested));
  }
  async listSchedulesByScope(scope = "CURRENTWEEK", options: ScheduleOptions = {}) {
    const current = weekStart(calendarDate(this.clock()));
    const start = scope === "CURRENTWEEK" ? current : scope === "LASTWEEK" ? addDays(current, -7) : undefined;
    return this.repository.transaction(false, async session => {
      const policy = await this.policy(session);
      const records = this.visible(await session.records(start, start ? addDays(start, 7) : undefined), policy, options);
      return records.map(item => policy.summary(item)).sort((a, b) => {
        const diff = Date.parse(String(a.beginTime)) - Date.parse(String(b.beginTime));
        return scope === "HISTORY" ? -diff : diff;
      });
    });
  }
  async listSchedulesByWeekDate(dateText = "", options: ScheduleOptions = {}) {
    const zone = options.timeZone || "Asia/Shanghai";
    const date = normalizedDate(dateText, this.clock(), zone);
    const start = weekStart(date, zone);
    const end = addDays(start, 7);
    return this.repository.transaction(false, async session => {
      const policy = await this.policy(session);
      const records = this.visible(await session.records(start, end, zone), policy, options);
      return { date, weekStart: start, weekEnd: addDays(start, 6), weekEndExclusive: end,
        schedules: records.map(item => policy.summary(item)).sort((a, b) => Date.parse(String(a.beginTime)) - Date.parse(String(b.beginTime))) };
    });
  }
  async saveSchedule(payload: SchedulePayload, user: ScheduleUser = null, options: ScheduleOptions = {}) {
    return this.repository.transaction(true, session => this.saveInSession(session, payload, user, options));
  }
  async saveScheduleInTransaction(tx: PgExecutor, payload: SchedulePayload, user: ScheduleUser = null, options: ScheduleOptions = {}) {
    return this.repository.inTransaction(tx, true, session => this.saveInSession(session, payload, user, options));
  }
  private async saveInSession(session: ScheduleTransaction, payload: SchedulePayload, user: ScheduleUser, options: ScheduleOptions) {
      const policy = await this.policy(session);
      const courseId = Number(payload.courseId);
      const course = policy.snapshot.courses.find(course => course.id === courseId);
      if (!course) return null;
      const id = payload.id ? packageId(payload.id) : undefined;
      const existing = id ? await session.get(id) : null;
      const requested = normalizedId(payload.coursePackageId || existing?.coursePackageId);
      const requestScope = normalizedId(options.coursePackageId || requested);
      const owner = policy.resolveWrite(user, requested || policy.inferPackage(courseId), normalizedId(existing?.coursePackageId), requestScope);
      if (!policy.scope.coursePackageAllowsCourse(owner, courseId)) throw new Error("该课程不属于当前课程包，不能排课。");
      const begin = beginTime(payload);
      if (!begin) throw new Error("排课日期无效。");
      const next = { courseId, coursePackageId: owner, courseName: course.name, version: text(payload.version) || course.version || "",
        beginTime: begin, duration: Number(payload.duration) || 0 };
      const record = existing ? await session.update({ ...next, id: existing.id }) : await session.insert(next, id);
      return policy.summary(record);
  }
  async deleteSchedule(scheduleId: unknown) {
    const id = Number(scheduleId);
    return this.repository.transaction(true, async session => {
      if (Number.isSafeInteger(id) && id > 0) await session.delete([id]);
      return { ok: true };
    });
  }
  async pruneFutureDeletedCourseSchedules(options: ScheduleOptions = {}) {
    const today = normalizedDate(text(options.today), this.clock());
    return this.repository.transaction(true, async session => {
      const policy = await this.policy(session);
      const removed = (await session.records()).filter(item => {
        if (policy.exists(item)) return false;
        const date = item.beginTime ? calendarDate(item.beginTime) : text(item.date);
        return !date || date >= today;
      });
      const summaries = removed.map(item => policy.summary(item));
      await session.delete(removed.map(item => item.id));
      return { ok: true, removedCount: removed.length, removed: summaries };
    });
  }
  async copyWeekSchedules(payload: CopyWeekPayload = {}, user: ScheduleUser = null, options: ScheduleOptions = {}) {
    return this.repository.transaction(true, async session => {
      const requested = normalizedId(payload.coursePackageId);
      if (!requested && !options.allowImplicitCoursePackage) throw new Error("请选择课程包。");
      const policy = await this.policy(session);
      const targetPackage = policy.resolveWrite(user, requested, 0, requested);
      if (!targetPackage) throw new Error("请选择课程包。");
      const sourceStart = parseWeek(payload.sourceWeekStart, "来源周");
      const targetStart = parseWeek(payload.targetWeekStart, "目标周");
      const currentDate = normalizedDate(text(options.today), this.clock());
      const currentStart = weekStart(currentDate);
      const copyStart = targetStart === currentStart ? currentDate : targetStart;
      const targetEnd = addDays(targetStart, 7);
      if (sourceStart > currentStart) throw new Error("来源周必须是过去周或本周。");
      if (targetStart < currentStart) throw new Error("目标周必须是本周或未来周。");
      if (sourceStart === targetStart) throw new Error("来源周和目标周不能相同。");
      const source = (await session.records(sourceStart, addDays(sourceStart, 7))).filter(item => policy.matches(item, targetPackage));
      if (!source.length) throw new Error("来源周没有排课。");
      const copyable = source.filter(item => policy.exists(item));
      if (!copyable.length) throw new Error("来源周没有可复制课程。");
      const shift = dayDifference(sourceStart, targetStart);
      const planned = copyable.flatMap(item => {
        const begin = new Date(String(item.beginTime));
        begin.setUTCDate(begin.getUTCDate() + shift);
        const date = calendarDate(begin);
        if (date < copyStart || date >= targetEnd) return [];
        const source = policy.summary(item);
        return [{ courseId: Number(item.courseId) || 0, coursePackageId: targetPackage, courseName: source.courseName,
          version: source.version, beginTime: begin.toISOString(), duration: Number(item.duration) || 0 }];
      });
      if (!planned.length) throw new Error("目标周没有可复制日期。");
      const target = (await session.records(copyStart, targetEnd)).filter(item => policy.matches(item, targetPackage));
      if (target.length && !payload.replaceExisting) throw Object.assign(new Error("目标周已有排课。"), { statusCode: 409 });
      if (payload.replaceExisting) await session.delete(target.map(item => item.id));
      const copied = [];
      for (const record of planned) copied.push(policy.summary(await session.insert(record)));
      return copied;
    });
  }
  async copyLastWeekSchedules(coursePackageId: unknown = "", user: ScheduleUser = null) {
    const currentStart = weekStart(calendarDate(this.clock()));
    return this.copyWeekSchedules({ coursePackageId, sourceWeekStart: addDays(currentStart, -7), targetWeekStart: currentStart, replaceExisting: true },
      user, { allowImplicitCoursePackage: true });
  }
}
