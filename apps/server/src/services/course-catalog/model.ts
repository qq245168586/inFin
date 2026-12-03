export interface CoursePackageRecord {
  id: number;
  name?: string | null;
  description?: string | null;
  accessScope?: string | null;
  isDefault?: boolean | null;
  createTime?: string | null;
  updateTime?: string | null;
  courseIds?: number[] | null;
  [key: string]: unknown;
}

export const packageFields = ["id", "name", "description", "accessScope", "isDefault", "createTime", "updateTime", "courseIds"] as const;
/** Reject values JSON would silently omit/coerce instead of claiming lossless import. */
export function assertJsonValue(value: unknown, parents = new Set<object>()): void {
  if (value === null || typeof value === "string" || typeof value === "boolean") return;
  if (typeof value === "number" && Number.isFinite(value)) return;
  if (typeof value !== "object" || parents.has(value)) throw new Error("Expected acyclic JSON data");
  if (!Array.isArray(value) && Object.getPrototypeOf(value) !== Object.prototype && Object.getPrototypeOf(value) !== null) {
    throw new Error("Expected plain JSON data");
  }
  parents.add(value);
  for (const child of Array.isArray(value) ? value : Object.values(value)) assertJsonValue(child, parents);
  parents.delete(value);
}
const trim = (value: unknown) => typeof value === "string" ? value.trim() : "";
export function packageId(value: unknown): number {
  const id = Number(value);
  if (!Number.isSafeInteger(id) || id <= 0) throw new Error("Invalid course package ID");
  return id;
}

export function serializeCoursePackage(record: CoursePackageRecord, now: string) {
  const courseIds = [...new Set((record.courseIds ?? []).map(Number).filter(id => Number.isFinite(id) && id > 0))];
  return {
    id: record.id,
    name: trim(record.name) || "默认课程包",
    description: trim(record.description),
    accessScope: trim(record.accessScope).toUpperCase() === "GLOBAL" ? "GLOBAL" : "PACKAGE_ONLY",
    isDefault: Boolean(record.isDefault),
    createTime: trim(record.createTime) || now,
    updateTime: trim(record.updateTime) || trim(record.createTime) || now,
    courseIds,
    courseCount: courseIds.length
  };
}
