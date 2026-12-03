import { packageId } from './model.js';
import type { CourseCatalogTransaction, CourseCatalogUnitOfWork, CoursePackageReferences } from './transaction.js';

export interface PackageReferenceInput { packageId: number; ownerId: string; operationId: string }
export type ReferenceReleaseReason = 'bind_rolled_back' | 'unbind_committed';
export class PackageReferenceConflict extends Error {}

function validate(input: PackageReferenceInput) {
  packageId(input.packageId);
  for (const value of [input.ownerId, input.operationId]) {
    if (typeof value !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9:._/-]{0,199}$/.test(value)) throw new SyntaxError('Invalid reference identity');
  }
}

/** Never expires a reservation: an uncertain remote commit must continue blocking deletion. */
export class DurableCoursePackageReferences implements CoursePackageReferences {
  constructor(private readonly uow: CourseCatalogUnitOfWork) {}

  async withDeletionGuard<T>(id: number, work: (refs: import('./transaction.js').PackageReferences, tx?: CourseCatalogTransaction) => Promise<T>): Promise<T> {
    packageId(id);
    return this.uow.transaction(async tx => {
      // Match content/schedule lock order. No coach query or second UoW is involved.
      const guard = await tx.query('SELECT singleton_id FROM course_schedule_guard WHERE singleton_id=1 FOR UPDATE');
      if (guard.rowCount !== 1) throw new Error('Course schedule guard missing');
      await tx.query('SELECT id FROM course_packages WHERE id=$1 FOR UPDATE', [id]);
      const result = await tx.query(`SELECT
        EXISTS(SELECT 1 FROM course_package_references WHERE package_id=$1 AND state <> 'released') AS venues,
        EXISTS(SELECT 1 FROM course_schedules WHERE course_package_id=$1) AS schedules,
        EXISTS(SELECT 1 FROM courses WHERE owner_package_id=$1 AND deleted_at IS NULL) AS courses`, [id]);
      const row = result.rows[0];
      return work({ hasVenueBindings: row.venues, hasSchedules: row.schedules, hasOwnedCourses: row.courses }, tx);
    });
  }

  reserveReference(input: PackageReferenceInput) { return this.mutate(input, 'reserved'); }
  confirmReference(input: PackageReferenceInput) { return this.mutate(input, 'confirmed'); }
  releaseReference(input: PackageReferenceInput, reason: ReferenceReleaseReason) {
    if (reason !== 'bind_rolled_back' && reason !== 'unbind_committed') throw new SyntaxError('Definitive release reason required');
    return this.mutate(input, 'released', reason);
  }

  private async mutate(input: PackageReferenceInput, state: 'reserved' | 'confirmed' | 'released', reason?: ReferenceReleaseReason) {
    validate(input);
    return this.uow.transaction(async tx => {
      const pkg = (await tx.query('SELECT deleted_at FROM course_packages WHERE id=$1 FOR UPDATE', [input.packageId])).rows[0];
      if (!pkg || (pkg.deleted_at && state !== 'released')) throw new PackageReferenceConflict('Course package unavailable');
      // ON CONFLICT also serializes a reused operation key supplied with a different package.
      if (state !== 'confirmed') await tx.query(`INSERT INTO course_package_references(owner_id,operation_id,package_id,state,release_reason)
        VALUES($1,$2,$3,$4,$5) ON CONFLICT(owner_id,operation_id) DO NOTHING`,
      [input.ownerId, input.operationId, input.packageId, state === 'released' ? state : 'reserved', reason ?? null]);
      const row = (await tx.query('SELECT package_id,state FROM course_package_references WHERE owner_id=$1 AND operation_id=$2 FOR UPDATE',
        [input.ownerId, input.operationId])).rows[0];
      if (!row) throw new PackageReferenceConflict('Reservation required before confirmation');
      if (Number(row.package_id) !== input.packageId) throw new PackageReferenceConflict('Operation already belongs to another package');
      if (row.state === 'released' && state !== 'released') throw new PackageReferenceConflict('Released operation cannot be reused');
      const next = state === 'reserved' ? row.state : state;
      await tx.query('UPDATE course_package_references SET state=$3,release_reason=$4,updated_at=CURRENT_TIMESTAMP WHERE owner_id=$1 AND operation_id=$2',
        [input.ownerId, input.operationId, next, reason ?? null]);
      return { ...input, state: next as 'reserved' | 'confirmed' | 'released' };
    });
  }
}
