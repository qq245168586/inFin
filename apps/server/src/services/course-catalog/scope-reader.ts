import type { CourseCatalogTransaction } from "./transaction.js";
import { packageId, type CoursePackageRecord } from "./model.js";

/** Same-transaction scope lookup; caller acquires the course domain guard first. */
export async function readCoursePackageScope(tx: CourseCatalogTransaction, id: number): Promise<CoursePackageRecord | null> {
  // The downstream content reader takes this allocator before package rows too.
  // Taking a row first would invert the order against concurrent catalog writes.
  const order = await tx.query("SELECT singleton_id FROM course_package_order WHERE singleton_id = 1 FOR UPDATE");
  if (order.rowCount !== 1) throw new Error("Course catalog migration missing");
  packageId(id);
  // Lock in the same source order as catalog.list/content, not one selected row
  // ahead of an eventual whole-catalog read (which could invert row lock order).
  const { rows } = await tx.query("SELECT id, access_scope FROM course_packages WHERE deleted_at IS NULL ORDER BY source_ordinal FOR SHARE");
  const row = rows.find(row => Number(row.id) === id);
  if (!row) return null;
  const links = await tx.query("SELECT course_id FROM course_package_links WHERE package_id = $1 ORDER BY sort_order", [id]);
  return { id, accessScope: row.access_scope, courseIds: links.rows.map(row => Number(row.course_id)) };
}
