import type { IncomingMessage } from 'node:http';
import { readInternalJson, type OwnerHttpHandler } from '../service-runtime/host.js';
import type { PublicActor } from '../service-runtime/identity.js';
import type { CourseContentRepository } from '../course-content/index.js';
import type { CourseCoachReads } from '../course-schedules/coach-reads.js';
import type { CoursePackageRepository } from './repository.js';

export const COURSE_READ_RPC = Object.freeze({ package: '/internal/course/package', existing: '/internal/course/packages/existing',
  schedule: '/internal/course/coach-schedule', plan: '/internal/course/coach-plan', thumbnail: '/internal/course/action-for-thumbnail' });
function id(value: unknown): number {
  if ((typeof value !== 'number' && typeof value !== 'string') || !Number.isSafeInteger(Number(value)) || Number(value) <= 0) throw new SyntaxError('Invalid identifier');
  return Number(value);
}
function actor(value: unknown): PublicActor {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new SyntaxError('Explicit thumbnail actor required');
  const user = value as PublicActor;
  if (!user.id || typeof user.username !== 'string' || !user.username.trim() || typeof user.role !== 'string' || !user.role.trim()) throw new SyntaxError('Invalid thumbnail actor');
  if (user.coursePackageIds !== undefined && (!Array.isArray(user.coursePackageIds) || user.coursePackageIds.some(value => typeof value !== 'number' || id(value) !== value))) throw new SyntaxError('Invalid actor grants');
  return user;
}
export function createCourseOwnerReadHandler(catalog: CoursePackageRepository, content: CourseContentRepository, coach: CourseCoachReads,
  authorizeInternal: (req: IncomingMessage) => boolean | Promise<boolean>): OwnerHttpHandler {
  if (typeof authorizeInternal !== 'function') throw new Error('Explicit internal authorization required');
  return async (req, res, url) => {
    if (!(Object.values(COURSE_READ_RPC) as readonly string[]).includes(url.pathname)) return false;
    const send = (status: number, body: unknown) => {
      res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' }); res.end(JSON.stringify(body));
    };
    if (!await authorizeInternal(req)) { send(403, { code: 'FORBIDDEN' }); return true; }
    if (req.method !== 'POST') { res.setHeader('Allow', 'POST'); send(405, { code: 'METHOD_NOT_ALLOWED' }); return true; }
    const body = await readInternalJson(req);
    let data: unknown;
    switch (url.pathname) {
      case COURSE_READ_RPC.package: data = await catalog.get(id(body.coursePackageId)); break;
      case COURSE_READ_RPC.existing: {
        if (!Array.isArray(body.ids) || body.ids.length > 4096) throw new SyntaxError('Invalid package IDs');
        const requested = [...new Set(body.ids.map(id))];
        data = { ids: await catalog.existingPackageIds(requested) }; break;
      }
      case COURSE_READ_RPC.schedule: {
        const scheduleId = id(body.scheduleId);
        data = await coach.schedule(String(scheduleId), id(body.coursePackageId)); break;
      }
      case COURSE_READ_RPC.plan: {
        if (typeof body.venueId !== 'string' || !body.venueId.trim() || body.venueId.length > 200) throw new SyntaxError('Explicit venue identifier required');
        // Coach owns venue authorization and revision fencing; no platform/coach callback cycle.
        data = await coach.plan(id(body.courseId), id(body.coursePackageId)); break;
      }
      default: {
        const user = actor(body.actor), actionId = id(body.actionId);
        const options = body.coursePackageId === undefined || body.coursePackageId === 0 ? {} : { coursePackageId: id(body.coursePackageId) };
        const action = await content.getVisibleAction(actionId, user, options);
        data = action ? { id: action.id, updateTime: action.updateTime, media: action.media ?? null } : null;
      }
    }
    send(200, { data }); return true;
  };
}
