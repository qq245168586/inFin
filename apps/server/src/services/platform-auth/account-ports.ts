import type { AccessTokenContext, PlatformSqlTransaction } from './ports.js';

/** No caller-provided role/id is trusted. Repositories resolve this credential in SQL. */
export interface PlatformActor { accessToken: string; context?: AccessTokenContext }
export interface CoachVenuePackageProfile {
  coursePackageIds: number[];
  activeCoursePackageId: number | null;
  currentCoursePackageId?: number | null;
}
/** Read-only, coach-owned projection. No cross-database writer is exposed. */
export interface CoachVenueProfilePort {
  readVenuePackages(venueId: string): Promise<CoachVenuePackageProfile>;
}
export interface CoursePackageCatalogPort {
  existingPackageIds(ids: readonly number[]): Promise<readonly number[]>;
}
export interface PlatformLifecyclePort {
  record(tx: PlatformSqlTransaction, event: PlatformVenueEvent): Promise<PlatformLifecycleTicket>;
}
export interface PlatformVenueEvent {
  kind: 'venue.created' | 'venue.updated' | 'venue.deleted'; venueId: string; name: string;
  accountNamespace: string; previousAccountNamespace: string;
}
export interface PlatformLifecycleTicket { eventId: string; revision: string; venueId: string; status: 'pending' }
export class PlatformAccountError extends Error {
  constructor(public readonly code: string, message = code) { super(message); this.name = 'PlatformAccountError'; }
}
