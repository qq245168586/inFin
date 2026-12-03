import { sortByNewest } from "../../utils/record-order.js";
import { serializeCoursePackage, type CoursePackageRecord } from "./model.js";

export interface ScopeUser { role?: unknown; username?: unknown; coursePackageIds?: unknown }
export interface ScopeCourse { id: unknown; coursePackageId?: unknown }
const trim = (value: unknown) => typeof value === "string" ? value.trim() : "";
const id = (value: unknown, fallback = 0) => Number.isFinite(Number(value)) && Number(value) > 0 ? Number(value) : fallback;
const numbers = (value: unknown): number[] => Array.isArray(value)
  ? [...new Set(value.map(Number).filter(number => Number.isFinite(number) && number > 0))] : [];

/** Read-only legacy scope rules over a single trusted snapshot, not authentication. */
export class CoursePackageScope {
  private readonly packages: CoursePackageRecord[];
  private readonly courses: ScopeCourse[];
  constructor(packages: CoursePackageRecord[], courses: ScopeCourse[]) {
    this.packages = structuredClone(packages);
    this.courses = structuredClone(courses);
  }

  isSuperAdminUser(user: ScopeUser | null) {
    return !!user && (trim(user.role) === "superadmin" || ["13689547720", "zhiyou"].includes(trim(user.username)));
  }

  normalizeUserPackageIds(value: unknown) {
    const valid = new Set(this.packages.map(record => id(record.id, 1)));
    return numbers(value).filter(value => valid.has(value));
  }

  coursePackageHasGlobalAccess(packageId: unknown) {
    const record = this.packages.find(record => id(record.id, 1) === id(packageId));
    return trim(record?.accessScope).toUpperCase() === "GLOBAL";
  }

  userCanAccessCoursePackage(user: ScopeUser | null, packageId: unknown) {
    const requested = id(packageId);
    return requested > 0 && (!user || this.isSuperAdminUser(user) || this.normalizeUserPackageIds(user.coursePackageIds).includes(requested));
  }

  requestUsesGlobalCoursePackage(user: ScopeUser | null, packageId: unknown) {
    return id(packageId) > 0 && this.userCanAccessCoursePackage(user, packageId) && this.coursePackageHasGlobalAccess(packageId);
  }

  getCoursePackageCourseIdSet(packageId: unknown = 0): Set<number> | null {
    const requested = id(packageId);
    if (!requested) return null;
    const record = this.packages.find(record => id(record.id, 1) === requested);
    if (!record) return new Set();
    if (this.coursePackageHasGlobalAccess(requested)) return new Set(this.courses.map(course => Number(course.id)).filter(Boolean));
    const ids = new Set(numbers(record.courseIds));
    for (const course of this.courses) if (id(course.coursePackageId) === requested) ids.add(Number(course.id));
    return ids;
  }

  coursePackageAllowsCourse(packageId: unknown, courseId: unknown) {
    if (this.coursePackageHasGlobalAccess(packageId)) return this.courses.some(course => Number(course.id) === Number(courseId));
    const allowed = this.getCoursePackageCourseIdSet(packageId);
    return allowed === null || allowed.has(Number(courseId));
  }

  getUserVisibleCoursePackageIdSet(user: ScopeUser | null, requestedPackageId: unknown = 0): Set<number> | null {
    if (!user) return null;
    const requested = id(requestedPackageId);
    if (requested) {
      if (!this.userCanAccessCoursePackage(user, requested)) return new Set();
      return this.coursePackageHasGlobalAccess(requested) ? null : new Set([requested]);
    }
    return this.isSuperAdminUser(user) ? null : new Set(this.normalizeUserPackageIds(user.coursePackageIds));
  }

  getUserVisibleCourseIdSet(user: ScopeUser | null, requestedPackageId: unknown = 0): Set<number> | null {
    const packages = this.getUserVisibleCoursePackageIdSet(user, requestedPackageId);
    if (packages === null) return null;
    const courses = new Set<number>();
    for (const packageId of packages) for (const courseId of this.getCoursePackageCourseIdSet(packageId) || []) courses.add(courseId);
    return courses;
  }

  listCoursePackagesForUser(user: ScopeUser | null, now: string) {
    const visible = this.getUserVisibleCoursePackageIdSet(user);
    return sortByNewest(this.packages, "updateTime").map(record => serializeCoursePackage(record, now))
      .filter(record => visible === null || visible.has(Number(record.id)));
  }
}
