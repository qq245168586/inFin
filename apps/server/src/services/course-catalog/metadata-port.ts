import type { CoursePackageRepository } from "./repository.js";
import { CoursePackageScope, type ScopeUser } from "./scope.js";

/** Legacy optional-auth metadata read, not an administrative application bypass. */
export function createCourseCatalogMetadataPort(repository: Pick<CoursePackageRepository, "readScopeSnapshot">,
  clock = () => new Date().toISOString()) {
  return {
    async listCoursePackagesForUser(user: ScopeUser | null = null) {
      const snapshot = await repository.readScopeSnapshot(async () => []);
      return new CoursePackageScope(snapshot.packages, []).listCoursePackagesForUser(user, clock());
    }
  };
}
