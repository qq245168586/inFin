import type { PgExecutor } from '../../data/postgres/index.js';
import { contentId } from './model.js';

/** Pass to CoursePackageRepository.readScopeSnapshot, using its SAME transaction. */
export async function readCourseScope(tx: PgExecutor) {
  const result = await tx.query('SELECT id, owner_package_id FROM courses WHERE deleted_at IS NULL ORDER BY source_ordinal');
  return result.rows.map(row => ({ id: contentId(Number(row.id)), coursePackageId: Number(row.owner_package_id) || 0 }));
}
