import type { QueryResult, QueryResultRow } from "pg";

export interface CourseCatalogTransaction {
  query<T extends QueryResultRow = QueryResultRow>(sql: string, values?: readonly unknown[]): Promise<QueryResult<T>>;
}

/** Callback rejection must roll back; resolution must await durable commit. */
export interface CourseCatalogUnitOfWork {
  transaction<T>(work: (tx: CourseCatalogTransaction) => Promise<T>): Promise<T>;
}

export interface PackageReferences {
  hasVenueBindings: boolean;
  hasSchedules: boolean;
  // Course ownership does not block deletion under the existing JSON contract.
  hasOwnedCourses: boolean;
}

export interface CoursePackageReferences {
  /**
   * Fence new references until work settles (including database commit).
   * The owning services must participate; a cached snapshot alone is insufficient.
   * Include past schedules. Dependency failures must reject, never return empty refs.
   * Production durable guards pass their transaction to avoid nesting a UoW.
   * The optional transaction retains compatibility with isolated legacy contract tests.
   */
  withDeletionGuard<T>(packageId: number, work: (refs: PackageReferences, tx?: CourseCatalogTransaction) => Promise<T>): Promise<T>;
}
