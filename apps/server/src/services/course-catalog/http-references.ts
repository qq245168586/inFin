import type { IncomingMessage } from 'node:http';
import { readInternalJson } from '../service-runtime/host.js';
import type { CourseHttpHandler } from './http-common.js';
import { DurableCoursePackageReferences, PackageReferenceConflict, type PackageReferenceInput, type ReferenceReleaseReason } from './references.js';

export const COURSE_PACKAGE_REFERENCE_PATHS = Object.freeze({
  reserve: '/internal/course/package-references/reserve',
  confirm: '/internal/course/package-references/confirm',
  release: '/internal/course/package-references/release'
});
export function createCoursePackageReferenceHandler(service: DurableCoursePackageReferences,
  authorizeInternal: (req: IncomingMessage) => boolean | Promise<boolean>): CourseHttpHandler {
  if (typeof authorizeInternal !== 'function') throw new Error('Explicit internal authorization required');
  return async (req, res, url) => {
    const operation = Object.entries(COURSE_PACKAGE_REFERENCE_PATHS).find(([, path]) => path === url.pathname)?.[0];
    if (!operation) return false;
    const send = (status: number, body: unknown) => {
      res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
      res.end(JSON.stringify(body));
    };
    if (!await authorizeInternal(req)) { send(403, { code: 'FORBIDDEN' }); return true; }
    if (req.method !== 'POST') { res.setHeader('Allow', 'POST'); send(405, { code: 'METHOD_NOT_ALLOWED' }); return true; }
    const body = await readInternalJson(req);
    if (!Number.isSafeInteger(body.packageId) || Number(body.packageId) < 1) throw new SyntaxError('Invalid packageId');
    const input: PackageReferenceInput = { packageId: body.packageId as number, ownerId: body.ownerId as string, operationId: body.operationId as string };
    try {
      const data = operation === 'reserve' ? await service.reserveReference(input) : operation === 'confirm'
        ? await service.confirmReference(input) : await service.releaseReference(input, body.reason as ReferenceReleaseReason);
      send(200, { data });
    } catch (error) {
      if (!(error instanceof PackageReferenceConflict)) throw error;
      send(409, { code: 'REFERENCE_CONFLICT', message: error.message });
    }
    return true;
  };
}
