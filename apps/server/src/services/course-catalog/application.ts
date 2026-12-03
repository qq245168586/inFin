import type { CoursePackageRecord } from "./model.js";
import { CoursePackageRepository } from "./repository.js";
import { CoursePackageScope, type ScopeCourse, type ScopeUser } from "./scope.js";
import type { CourseCatalogTransaction } from "./transaction.js";

export interface CourseCatalogActor { user: ScopeUser; subject: string }
export type CatalogOperation = "list" | "get" | "save" | "delete" | "readScope";
export interface CourseCatalogAuthorization {
  /** Trusted identity/client policy; reject on denial or dependency failure. No default allow. */
  authorize(actor: CourseCatalogActor, operation: CatalogOperation, packageId?: number): Promise<void>;
}
export interface CourseScopeReader {
  /** Same course-domain transaction; return all ID/owner projections, never remote/cross-schema SQL. */
  readCourses(tx: CourseCatalogTransaction): Promise<ScopeCourse[]>;
}

/** Admin catalog CRUD and user-scoped reads are deliberately separate API surfaces. */
export class CourseCatalogApplication {
  constructor(private readonly repository: CoursePackageRepository,
    private readonly authorization: CourseCatalogAuthorization,
    private readonly courses: CourseScopeReader,
    private readonly clock = () => new Date().toISOString()) {}

  private async authorize(actor: CourseCatalogActor, operation: CatalogOperation, id?: number) {
    if (!actor?.user || !actor.subject?.trim()) throw new Error("Authenticated course catalog actor required");
    await this.authorization.authorize(actor, operation, id);
  }

  async list(actor: CourseCatalogActor) {
    await this.authorize(actor, "list");
    return this.repository.list();
  }
  async get(actor: CourseCatalogActor, id: number) {
    await this.authorize(actor, "get", id);
    return this.repository.get(id);
  }
  async save(actor: CourseCatalogActor, payload: Partial<CoursePackageRecord>) {
    await this.authorize(actor, "save", payload.id);
    return this.repository.save(payload);
  }
  async delete(actor: CourseCatalogActor, id: number) {
    await this.authorize(actor, "delete", id);
    return this.repository.delete(id);
  }
  private async scope(actor: CourseCatalogActor) {
    await this.authorize(actor, "readScope");
    const snapshot = await this.repository.readScopeSnapshot(tx => this.courses.readCourses(tx));
    return new CoursePackageScope(snapshot.packages, snapshot.courses);
  }
  async listForUser(actor: CourseCatalogActor) {
    return (await this.scope(actor)).listCoursePackagesForUser(actor.user, this.clock());
  }
  async readScope(actor: CourseCatalogActor, requestedPackageId: unknown = 0) {
    const scope = await this.scope(actor);
    const packages = scope.getUserVisibleCoursePackageIdSet(actor.user, requestedPackageId);
    const courses = scope.getUserVisibleCourseIdSet(actor.user, requestedPackageId);
    return { packageIds: packages === null ? null : [...packages], courseIds: courses === null ? null : [...courses],
      usesGlobalPackage: scope.requestUsesGlobalCoursePackage(actor.user, requestedPackageId) };
  }
}
