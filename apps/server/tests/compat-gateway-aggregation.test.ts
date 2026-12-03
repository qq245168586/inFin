import { createServer, type Server } from 'node:http';
import { afterEach, describe, expect, it } from 'vitest';
import { createOwnerAggregation } from '../src/services/compat-gateway/http-aggregation.js';
const servers: Server[] = [];
async function serve(handler: any) {
  const server = createServer(handler); servers.push(server);
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  return `http://127.0.0.1:${(server.address() as any).port}`;
}
afterEach(async () => { for (const server of servers.splice(0)) {
  server.closeAllConnections(); await new Promise<void>(resolve => server.close(() => resolve()));
} });
const input = () => ({ endpoint: 'metadata' as const, target: '/api/meta?courseId=7&includeActions=0',
  headers: { cookie: 'test-cookie', 'x-infini-client': 'course-web' }, signal: new AbortController().signal });
describe('metadata owner transport', () => {
  it('preserves query, cookie scope, auth errors and distinct Set-Cookie headers', async () => {
    const origin = await serve((req, res) => {
      expect(req.url).toBe(input().target); expect(req.headers.cookie).toBe('test-cookie');
      expect(req.headers['x-infini-client']).toBe('course-web');
      res.writeHead(401, { 'Set-Cookie': ['one=a; Path=/', 'two=b; Path=/'], 'content-type': 'application/json' });
      res.end('{"code":"SESSION_EXPIRED"}');
    });
    const result = await createOwnerAggregation(origin).execute(input());
    expect(result.status).toBe(401); expect(result.body).toEqual({ code: 'SESSION_EXPIRED' });
    expect(result.headers?.['set-cookie']).toHaveLength(2);
  });
  it('fails closed on dependency errors and does not retry or return empty metadata', async () => {
    let calls = 0;
    const origin = await serve((_req, res) => { calls++; res.writeHead(503); res.end('dependency details'); });
    await expect(createOwnerAggregation(origin).execute(input())).rejects.toThrow('Aggregation dependency unavailable');
    expect(calls).toBe(1);
  });
  it('bounds JSON and permits only the fixed aggregation endpoints', async () => {
    const origin = await serve((_req, res) => res.end(JSON.stringify({ payload: 'x'.repeat(256) })));
    await expect(createOwnerAggregation(origin, 32).execute(input())).rejects.toThrow();
    await expect(createOwnerAggregation(origin).execute({ ...input(), target: '/internal/secrets' })).rejects.toThrow();
  });
});
