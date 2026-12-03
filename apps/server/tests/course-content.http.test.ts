import { Readable } from 'node:stream';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { describe, expect, it, vi } from 'vitest';
import { createCourseContentHttpHandler } from '../src/services/course-content/http.js';
import type { CourseContentRepository } from '../src/services/course-content/repository.js';
import type { IdentityPort } from '../src/services/service-runtime/identity.js';

function request(method: string, path: string, body = '') {
  const req = Readable.from(body ? [Buffer.from(body)] : []) as IncomingMessage;
  req.method = method; req.url = path; req.headers = {};
  const res = { writeHead: vi.fn(), end: vi.fn(), setHeader: vi.fn() } as unknown as ServerResponse;
  return { req, res, url: new URL(path, 'http://localhost') };
}

describe('course content HTTP ownership', () => {
  it('does not consume or authenticate unmatched routes and methods', async () => {
    const resolveBearer = vi.fn();
    const handler = createCourseContentHttpHandler({} as CourseContentRepository, { resolveBearer } as unknown as IdentityPort);
    for (const [method, path] of [['GET', '/api/schedules'], ['GET', '/api/course-packages'], ['PATCH', '/api/courses/1'], ['POST', '/internal/course/tv-snapshot']]) {
      const { req, res, url } = request(method, path, '{"sentinel":true}');
      expect(await handler(req, res, url)).toBe(false);
      expect(req.readableEnded).toBe(false);
      expect(res.end).not.toHaveBeenCalled();
    }
    expect(resolveBearer).not.toHaveBeenCalled();
  });
  it('requires an actor on action routes before parsing or touching content', async () => {
    const listActions = vi.fn();
    const handler = createCourseContentHttpHandler({ listActions } as unknown as CourseContentRepository, {} as IdentityPort);
    const { req, res, url } = request('GET', '/api/actions');
    expect(await handler(req, res, url)).toBe(true);
    expect(res.writeHead).toHaveBeenCalledWith(403, expect.anything());
    expect(listActions).not.toHaveBeenCalled();
  });
});
