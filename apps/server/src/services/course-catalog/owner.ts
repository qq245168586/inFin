import type { OwnerApplication, OwnerContext } from '../service-runtime/context.js';
import { isSuperAdminActor, type PublicActor } from '../service-runtime/identity.js';
import { requireInternalCredential, validateInternalToken, ServiceDependencyError } from '../service-runtime/internal.js';
import { ASSET_RPC } from '../asset-registry/http-internal.js';
import { CourseCoachReads } from '../course-schedules/coach-reads.js';
import { createCourseOwnerReadHandler } from './http-owner-reads.js';
import { createOpsDatabaseStatusHandler } from '../ops-api/database-status.js';
import { CourseContentRepository, createCourseContentHttpHandler, createCourseMetadataService, readCourseScope } from '../course-content/index.js';
import { CourseTvSnapshotService, createCourseTvSnapshotHandler, createCourseSchedulesHttpHandler, createPostgresCourseSchedulesService } from '../course-schedules/index.js';
import { CoursePackageRepository } from './repository.js';
import { CourseCatalogApplication } from './application.js';
import { createCourseCatalogMetadataPort } from './metadata-port.js';
import { createCourseCatalogHttpHandler } from './http.js';
import { DurableCoursePackageReferences } from './references.js';
import { createCoursePackageReferenceHandler } from './http-references.js';

export async function createCourseOwner(ctx: OwnerContext): Promise<OwnerApplication> {
  if (ctx.config.name !== 'course' || !ctx.uow || !ctx.identity) throw new Error('Course owner requires PostgreSQL and identity');
  const uow = ctx.uow, token = ctx.config.internalToken;
  validateInternalToken(token);
  const references = new DurableCoursePackageReferences(uow);
  const catalog = new CoursePackageRepository(uow, references);
  const application = new CourseCatalogApplication(catalog, { async authorize(actor, operation) {
    if (operation !== 'readScope' && !isSuperAdminActor(actor.user as PublicActor)) throw new Error('Admin authorization required');
  } }, { readCourses: readCourseScope });
  const content = new CourseContentRepository(uow);
  const asset = ctx.rpc('asset');
  const coachReads = new CourseCoachReads(uow, { async mediaByUrls(urls) {
    const rows = await asset.call<unknown>(ASSET_RPC.mediaByUrls, { urls });
    if (!Array.isArray(rows) || rows.some(row => !row || typeof row !== 'object' || typeof row.url !== 'string' || !urls.includes(row.url.trim()))) throw new ServiceDependencyError();
    return rows;
  } });
  const schedules = createPostgresCourseSchedulesService(uow);
  const metadata = createCourseMetadataService(content, createCourseCatalogMetadataPort(catalog), schedules);
  const authorizeInternal = (req: import('node:http').IncomingMessage) => requireInternalCredential(req, token);
  const readiness = async () => {
    if (!(await uow.healthCheck()).ok) throw new Error('Course PostgreSQL unavailable');
    await uow.transaction(async tx => {
      const guard = await tx.query('SELECT singleton_id FROM course_schedule_guard WHERE singleton_id=1');
      const order = await tx.query('SELECT singleton_id FROM course_package_order WHERE singleton_id=1');
      if (guard.rowCount !== 1 || order.rowCount !== 1) throw new Error('Course schema not initialized');
      await tx.query('SELECT id,source_ordinal FROM course_packages LIMIT 0');
      await tx.query('SELECT id,owner_package_id FROM courses LIMIT 0');
      await tx.query('SELECT id,begin_at FROM course_schedules LIMIT 0');
      await tx.query('SELECT package_id,state FROM course_package_references LIMIT 0');
    });
  };
  await readiness();
  return { readiness, handlers: [
    createOpsDatabaseStatusHandler(ctx),
    createCourseOwnerReadHandler(catalog, content, coachReads, authorizeInternal),
    createCoursePackageReferenceHandler(references, authorizeInternal),
    createCourseTvSnapshotHandler(new CourseTvSnapshotService(uow), authorizeInternal),
    createCourseCatalogHttpHandler(application, ctx.identity),
    createCourseSchedulesHttpHandler(schedules, ctx.identity),
    // Asset thumbnail transport is not yet in OwnerContext. Content fails closed (503).
    createCourseContentHttpHandler(content, ctx.identity, { metadata })
  ] };
}
