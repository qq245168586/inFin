import type { OwnerApplication, OwnerContext } from '../service-runtime/context.js';
import { ServiceDependencyError } from '../service-runtime/internal.js';
import { DEVICE_RPC } from '../device-registry/http-internal.js';
import { COACH_ACTIVE_PACKAGE_PATH } from '../coach-control/http-internal.js';
import { COURSE_TV_SNAPSHOT_PATH } from '../course-schedules/http-internal.js';
import { ASSET_RPC } from '../asset-registry/http-internal.js';
import { TvBundleService } from './service.js';
import { createTvApiHttpHandler } from './http.js';
import type { TvContentSnapshot } from './bundles.js';

const object = (value: unknown): value is Record<string, any> => Boolean(value) && typeof value === 'object' && !Array.isArray(value);
const records = (value: unknown): value is Record<string, any>[] => Array.isArray(value) && value.every(object);
function valid(ok: unknown): asserts ok { if (!ok) throw new ServiceDependencyError(); }

/** TV composition cannot access any domain database or silently substitute old JSON. */
export async function createTvApiOwner(ctx: OwnerContext): Promise<OwnerApplication> {
  if (ctx.config.name !== 'tv-api' || ctx.uow) throw new Error('TV API must be a database-free read composition');
  const device = ctx.rpc('device'), coach = ctx.rpc('coach'), course = ctx.rpc('course'), asset = ctx.rpc('asset');
  const service = new TvBundleService({
    devices: { resolveNamespace: async input => {
      const value = await device.call<unknown>(DEVICE_RPC.resolveNamespace, input); valid(typeof value === 'string'); return value;
    } },
    coach: { activePackage: async namespace => {
      const value = await coach.call<unknown>(COACH_ACTIVE_PACKAGE_PATH, { namespace });
      valid(object(value) && Number.isSafeInteger(value.coursePackageId) && value.coursePackageId >= 0 && typeof value.revision === 'string');
      return { coursePackageId: value.coursePackageId, revision: value.revision };
    } },
    course: { snapshot: async input => {
      const value = await course.call<unknown>(COURSE_TV_SNAPSHOT_PATH, input);
      valid(object(value) && records(value.schedules) && records(value.courses) && records(value.actions));
      return value as TvContentSnapshot;
    } },
    assets: { mediaByUrls: async urls => {
      const value = await asset.call<unknown>(ASSET_RPC.mediaByUrls, { urls });
      valid(records(value) && value.every(item => typeof item.url === 'string' && urls.includes(item.url.trim())));
      return value;
    } },
  });
  return { handlers: [createTvApiHttpHandler(service, ctx.identity)], async readiness() {
    for (const rpc of [device, coach, course, asset]) {
      const value = await rpc.call<unknown>('/internal/health', {});
      valid(object(value) && value.ok === true);
    }
  } };
}
