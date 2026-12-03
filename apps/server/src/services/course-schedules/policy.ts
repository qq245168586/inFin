import { CoursePackageScope } from "../course-catalog/index.js";
import type { ScheduleContentSnapshot, ScheduleRecord, ScheduleUser } from "./ports.js";
import { calendarDate, text } from "./calendar.js";

export const normalizedId = (value: unknown, fallback = 0) => Number.isFinite(Number(value)) && Number(value) > 0 ? Number(value) : fallback;
export class SchedulePolicy {
  readonly scope: CoursePackageScope;
  constructor(readonly snapshot: ScheduleContentSnapshot) {
    this.scope = new CoursePackageScope(snapshot.packages, snapshot.courses);
  }
  defaultPackageId() {
    return normalizedId(this.snapshot.packages.find(item => item.isDefault)?.id || this.snapshot.packages[0]?.id, 1);
  }
  inferPackage(courseId: number) {
    const matches = this.snapshot.packages.filter(item => this.scope.getCoursePackageCourseIdSet(item.id)?.has(courseId)).map(item => item.id);
    return matches.length === 1 ? matches[0] : matches.includes(this.defaultPackageId()) ? this.defaultPackageId() : matches[0] || 0;
  }
  resolveWrite(user: ScheduleUser, requested: number, existing: number, requestScope: number) {
    const valid = new Set(this.snapshot.packages.map(item => item.id));
    const wanted = valid.has(requested) ? requested : 0;
    const previous = valid.has(existing) ? existing : 0;
    if (requestScope > 0) {
      if (!this.scope.userCanAccessCoursePackage(user, requestScope)) throw new Error("当前账号不能访问这个课程包。");
      if (this.scope.requestUsesGlobalCoursePackage(user, requestScope)) return previous || requestScope;
      if (previous && previous !== requestScope) throw new Error("当前账号不能保存其它课程包的数据。");
      return previous || requestScope;
    }
    const visible = this.scope.getUserVisibleCoursePackageIdSet(user);
    if (!visible) return wanted || previous || this.defaultPackageId();
    const ids = [...visible].filter(Boolean);
    if (!ids.length) throw new Error("当前账号没有绑定课程包。");
    if (ids.length === 1) return ids[0];
    const candidate = wanted || previous;
    if (!candidate) throw new Error("请选择课程包。");
    if (!visible.has(candidate)) throw new Error("当前账号不能保存其它课程包的数据。");
    return candidate;
  }
  matches(record: ScheduleRecord, packageId: number) {
    if (!packageId) return false;
    const stored = normalizedId(record.coursePackageId);
    return stored ? stored === packageId : Boolean(this.scope.getCoursePackageCourseIdSet(packageId)?.has(Number(record.courseId)));
  }
  exists(record: ScheduleRecord) {
    return normalizedId(record.courseId) > 0 && this.snapshot.courses.some(course => course.id === Number(record.courseId));
  }
  summary(record: ScheduleRecord) {
    const course = this.snapshot.courses.find(course => course.id === record.courseId);
    const deleted = Boolean(record.courseId) && !course;
    // Unknown import fields remain in storage, never leak scripts into the week DTO.
    return {
      id: record.id, courseId: record.courseId, coursePackageId: normalizedId(record.coursePackageId, 1),
      courseName: course?.name || (deleted ? "课程已删除" : text(record.courseName)),
      version: record.version || course?.version || "", beginTime: record.beginTime, duration: record.duration,
      date: record.date || (record.beginTime ? calendarDate(record.beginTime) : ""), courseDeleted: deleted,
      description: course?.description || "", topic: course?.topic || "", rotationType: course?.rotationType || "REGION",
      stationRules: course?.stationRules || { set: "", work: "", rest: "", switch: "pod", port: "", leader: "" }
    };
  }
}
