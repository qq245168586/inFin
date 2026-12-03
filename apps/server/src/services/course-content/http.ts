import type { IncomingMessage, ServerResponse } from 'node:http';
import { sendJson } from '../../utils/http.js';
import { authenticateOwnerRequest, type IdentityPort } from '../service-runtime/identity.js';
import { readInternalJson, type OwnerHttpHandler } from '../service-runtime/host.js';
import type { ContentOptions, ContentRecord } from './model.js';
import type { CourseContentRepository } from './repository.js';
import type { CourseMetadataPort } from './metadata.js';
import { ContentValidationError } from './errors.js';

export interface ContentMediaPort {
  /** Receives only an already authorized action; implements file/HEAD/range responses. */
  sendActionThumbnail(request: IncomingMessage, response: ServerResponse, action: ContentRecord): Promise<void>;
}
export interface ContentHttpOptions { metadata?: CourseMetadataPort; media?: ContentMediaPort }

function scope(request: IncomingMessage, url: URL, payload: Record<string, any> = {}, fallback: unknown = 0): ContentOptions {
  const id = Number(url.searchParams.get('coursePackageId') || request.headers['x-course-package-id'] ||
    payload.requestCoursePackageId || payload.currentCoursePackageId || fallback) || 0;
  return id > 0 ? { coursePackageId: id } : {};
}
function full(value: unknown) { return ['full', 'true', '1'].includes(String(value || '').trim().toLowerCase()); }
function included(value: string | null) { return !['0', 'false', 'no', 'off'].includes(String(value || '').trim().toLowerCase()); }
function missing(response: ServerResponse, noun: string) { sendJson(response, 404, { message: `${noun}不存在。` }); }

export function createCourseMetadataHttpHandler(metadata: CourseMetadataPort, identity: IdentityPort): OwnerHttpHandler {
  if (!identity) throw new Error('Explicit content identity port required');
  return async (request, response, url) => {
    if (request.method !== 'GET' || !['/api/meta', '/api/editor/bootstrap'].includes(url.pathname)) return false;
    const auth = await authenticateOwnerRequest(request, response, url, identity, 'optional');
    if (auth.handled === true) return true;
    response.setHeader('cache-control', 'no-store');
    sendJson(response, 200, await metadata.getMetaPayload(auth.user, {
      includeFullCourses: full(url.searchParams.get('courseDetail') || url.searchParams.get('detail')),
      includeSchedules: included(url.searchParams.get('includeSchedules')),
      includeActions: included(url.searchParams.get('includeActions')),
      includeTemplates: included(url.searchParams.get('includeTemplates')),
      coursePackageId: url.searchParams.get('coursePackageId') || '', courseId: url.searchParams.get('courseId') || '',
    }));
    return true;
  };
}

/** Public content only. Raw imports, unscoped reads and TV snapshots are never routed. */
export function createCourseContentHttpHandler(content: CourseContentRepository, identity: IdentityPort,
  options: ContentHttpOptions = {}): OwnerHttpHandler {
  if (!identity) throw new Error('Explicit content identity port required');
  const metadataHandler = options.metadata && createCourseMetadataHttpHandler(options.metadata, identity);
  return async (request, response, url) => {
    if (metadataHandler && await metadataHandler(request, response, url)) return true;
    const method = request.method || '';
    const path = url.pathname;
    const type = /^\/api\/(action-types|lesson-types)$/.exec(path)?.[1];
    const thumbnail = /^\/api\/actions\/(\d+)\/thumbnail$/.exec(path);
    const courseOptions = path === '/api/courses/options' && method === 'GET';
    const match = /^\/api\/(actions|courses|templates)(?:\/([^/]+))?$/.exec(path);
    const entity = match?.[1];
    const id = match?.[2];
    const typeRoute = Boolean(type && ['GET', 'POST'].includes(method));
    const thumbnailRoute = Boolean(thumbnail && ['GET', 'HEAD'].includes(method));
    const entityRoute = Boolean(entity && (id ? ['GET', 'PUT', 'DELETE'].includes(method) : ['GET', 'POST'].includes(method)));
    if (!typeRoute && !thumbnailRoute && !courseOptions && !entityRoute) return false;
    const optional = courseOptions || (typeRoute && method === 'GET') || entity === 'templates' || (entity === 'courses' && !id && method === 'GET');
    const auth = await authenticateOwnerRequest(request, response, url, identity, optional ? 'optional' : 'user');
    if (auth.handled === true) return true;
    const user = auth.user;
    response.setHeader('cache-control', 'no-store');
    const requestScope = scope(request, url);
    try {
      if (typeRoute) {
        if (method === 'GET') {
          const data = type === 'action-types' ? await content.listActionTypes(user, requestScope) : await content.listLessonTypes(user, requestScope);
          sendJson(response, 200, { data });
        } else {
          const payload = await readInternalJson(request, 16 * 1024 * 1024);
          if (typeof payload.name !== 'string' || !payload.name.trim()) {
            throw new ContentValidationError(type === 'action-types' ? '动作分类名称不能为空。' : '课程分类名称不能为空。');
          }
          const selected = scope(request, url, payload, Array.isArray(payload.coursePackageIds) ? payload.coursePackageIds[0] : 0);
          const data = type === 'action-types' ? await content.addActionType(payload, user, selected) : await content.addLessonType(payload, user, selected);
          sendJson(response, 201, { data });
        }
      } else if (thumbnailRoute) {
        const action = await content.getVisibleAction(thumbnail![1], user, requestScope);
        if (!action?.media?.url) sendJson(response, 404, { message: '动作视频不存在。' });
        else {
          try {
            if (!options.media) throw new Error('Content media port is unavailable');
            await options.media.sendActionThumbnail(request, response, action);
          } catch (error) {
            if (response.headersSent) throw error;
            sendJson(response, 503, { message: '动作缩略图生成失败。' });
          }
        }
      } else if (courseOptions) {
        sendJson(response, 200, { data: await content.listCourseOptions(url.searchParams.get('coursePackageId') || '', user) });
      } else if (!id && method === 'GET') {
        if (entity === 'courses') {
          const detail = full(url.searchParams.get('detail'));
          sendJson(response, 200, { data: detail ? await content.listCourses(user, requestScope) : await content.listCourseSummaries(user, requestScope),
            meta: { detail: detail ? 'full' : 'summary' } });
        } else sendJson(response, 200, { data: entity === 'actions' ? await content.listActions(user, requestScope) : await content.listTemplates(user, requestScope) });
      } else if (method === 'GET') {
        const data = entity === 'actions' ? await content.getVisibleAction(id, user, requestScope) : entity === 'courses'
          ? await content.getVisibleCourse(id, user, requestScope) : await content.getTemplateById(id, user, requestScope);
        if (!data) missing(response, entity === 'actions' ? '动作' : entity === 'courses' ? '课程' : '模板');
        else sendJson(response, 200, { data });
      } else if (method === 'DELETE') {
        // The original course delete returns a business conflict for an unknown/non-numeric ID.
        const result = entity === 'courses' && (!Number.isSafeInteger(Number(id)) || Number(id) <= 0) ? { ok: false, message: '课程不存在。' } :
          entity === 'actions' ? await content.deleteAction(id, user, requestScope) : entity === 'courses'
            ? await content.deleteCourse(id, user, requestScope) : await content.deleteTemplate(id, user, requestScope);
        sendJson(response, result.ok ? 200 : entity === 'templates' ? 404 : 409, result);
      } else {
        // Legacy PUT preflight existence checks differ from its subsequent scoped write checks.
        if (id) {
          const existing = entity === 'actions' ? await content.getActionById(id) : entity === 'courses'
            ? await content.getCourseById(id) : await content.getTemplateById(id, user, requestScope);
          if (!existing) { missing(response, entity === 'actions' ? '动作' : entity === 'courses' ? '课程' : '模板'); return true; }
        }
        const payload = await readInternalJson(request, 16 * 1024 * 1024);
        if (!id && entity !== 'templates' && (typeof payload.name !== 'string' || !payload.name.trim())) {
          throw new ContentValidationError(entity === 'actions' ? '动作名称不能为空。' : '课程名称不能为空。');
        }
        const packageIds = Array.isArray(payload.coursePackageIds) ? payload.coursePackageIds : [];
        const fallback = entity === 'actions' ? packageIds[0] : entity === 'courses' ? payload.coursePackageId : payload.coursePackageId || packageIds[0];
        const selected = scope(request, url, payload, fallback);
        const input = id ? { ...payload, id: Number(id) } : payload;
        const data = entity === 'actions' ? await content.saveAction(input, user, selected) : entity === 'courses'
          ? await content.saveCourse(input, user, selected) : await content.saveTemplate(input, user, selected);
        sendJson(response, id ? 200 : 201, { data });
      }
    } catch (error) {
      if (!(error instanceof ContentValidationError)) throw error;
      sendJson(response, 400, { message: error.message });
    }
    return true;
  };
}
