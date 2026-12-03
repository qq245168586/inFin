import type { InternalRpcClient } from '../service-runtime/internal.js';
import { ServiceDependencyError } from '../service-runtime/internal.js';
import type { CoachVenuePackageProfile, CoachVenueProfilePort, CoursePackageCatalogPort } from './account-ports.js';

/** Required owner-local read RPCs; implementations must not call back into platform. */
export const PLATFORM_DEPENDENCY_RPC = Object.freeze({
  coursePackages: '/internal/course/packages/existing',
  coachVenuePackages: '/internal/coach/venues/packages/read',
});
const positiveId = (value: unknown): value is number => typeof value === 'number' && Number.isSafeInteger(value) && value > 0;
const packageId = (value: unknown): value is number | null => value === null || value === 0 || positiveId(value);
function object(value: unknown): value is Record<string, unknown> { return Boolean(value) && typeof value === 'object' && !Array.isArray(value); }

export function createRemoteCoursePackageCatalog(rpc: Pick<InternalRpcClient, 'call'>): CoursePackageCatalogPort {
  return {
    async existingPackageIds(ids) {
      const requested = [...new Set(ids)];
      if (!requested.every(positiveId)) throw new Error('Invalid package identifiers');
      if (!requested.length) return [];
      const result = await rpc.call<unknown>(PLATFORM_DEPENDENCY_RPC.coursePackages, { ids: requested });
      if (!object(result) || !Array.isArray(result.ids) || !result.ids.every(positiveId) ||
          result.ids.some(id => !requested.includes(id)) || new Set(result.ids).size !== result.ids.length) throw new ServiceDependencyError();
      // Account grant ordering belongs to the caller, not to the catalog response.
      const existing = new Set(result.ids);
      return requested.filter(id => existing.has(id));
    }
  };
}

export function createRemoteCoachVenueProfile(rpc: Pick<InternalRpcClient, 'call'>): CoachVenueProfilePort {
  return {
    async readVenuePackages(venueId) {
      if (typeof venueId !== 'string' || !venueId.trim()) throw new Error('Explicit venue identifier required');
      const result = await rpc.call<unknown>(PLATFORM_DEPENDENCY_RPC.coachVenuePackages, { venueId });
      if (!object(result) || !Array.isArray(result.coursePackageIds) || !result.coursePackageIds.every(positiveId) ||
          new Set(result.coursePackageIds).size !== result.coursePackageIds.length || !packageId(result.activeCoursePackageId) ||
          (result.currentCoursePackageId !== undefined && !packageId(result.currentCoursePackageId)) ||
          (positiveId(result.activeCoursePackageId) && !result.coursePackageIds.includes(result.activeCoursePackageId))) throw new ServiceDependencyError();
      return { coursePackageIds: [...result.coursePackageIds], activeCoursePackageId: result.activeCoursePackageId,
        ...(result.currentCoursePackageId === undefined ? {} : { currentCoursePackageId: result.currentCoursePackageId }) } as CoachVenuePackageProfile;
    }
  };
}
