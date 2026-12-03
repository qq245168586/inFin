import { test, expect, vi } from 'vitest';
import { authenticateOwnerRequest } from '../src/services/service-runtime/identity.js';

function fixture(headers: Record<string, string> = {}) {
  const request = { headers, method: 'GET', socket: {} } as any;
  const result = { status: 0, body: null as any };
  const response = { setHeader: vi.fn(), writeHead: (status: number) => { result.status = status; },
    end: (body: string) => { result.body = JSON.parse(body); } } as any;
  const identity = { login: vi.fn(), resolve: vi.fn(), logout: vi.fn(), resolveBearer: vi.fn().mockResolvedValue(null) };
  return { request, response, result, identity };
}
test('legacy missing identity retains original 403 envelope; optional TV reads stay anonymous', async () => {
  const x = fixture(); const url = new URL('http://localhost/api/courses');
  expect(await authenticateOwnerRequest(x.request, x.response, url, x.identity)).toEqual({ handled: true });
  expect(x.result).toEqual({ status: 403, body: { code: 403, message: '登录已失效，请重新登录。', msg: '登录已失效，请重新登录。' } });
  expect(await authenticateOwnerRequest(x.request, x.response, url, x.identity, 'optional')).toEqual({ handled: false, user: null });
});
test('dependency failure escapes as infrastructure failure without writing authentication status', async () => {
  const x = fixture({ authorization: 'Bearer token' });
  x.identity.resolveBearer.mockRejectedValue(new Error('unavailable'));
  await expect(authenticateOwnerRequest(x.request, x.response, new URL('http://localhost/api/courses'), x.identity)).rejects.toThrow('unavailable');
  expect(x.result.status).toBe(0);
});
test('browser identity is resolved under its selected client; spoofed identity headers never authorize', async () => {
  const x = fixture({ host: 'localhost', origin: 'http://localhost', 'x-infini-client': 'course-web',
    cookie: 'infini-session-course-web=secret', 'x-user-role': 'superadmin' });
  x.identity.resolve.mockResolvedValue({ data: { access_token: 'public' }, accessToken: 'internal' });
  x.identity.resolveBearer.mockResolvedValue({ id: 7, username: 'fixture', role: 'venue' });
  expect(await authenticateOwnerRequest(x.request, x.response, new URL('http://localhost/api/admin/users'), x.identity, 'superadmin')).toEqual({ handled: true });
  expect(x.identity.resolveBearer).toHaveBeenCalledWith('internal', 'course-web');
  expect(x.result.status).toBe(403);
});
