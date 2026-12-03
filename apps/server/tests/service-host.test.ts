import type { Server } from 'node:http';
import { afterEach, describe, expect, it } from 'vitest';
import { createOwnerServer, readInternalJson, type OwnerRequestLog } from '../src/services/service-runtime/host.js';
import { INTERNAL_AUTH_HEADER } from '../src/services/service-runtime/contracts.js';
import { loadOwnerProcessConfig } from '../src/services/service-runtime/config.js';
const token = 'isolated-owner-host-test-token-1234567890';
const servers: Server[] = [];
async function listen(server: Server) {
  servers.push(server); await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  return `http://127.0.0.1:${(server.address() as any).port}`;
}
afterEach(async () => { for (const server of servers.splice(0)) {
  server.closeAllConnections(); await new Promise<void>(resolve => server.close(() => resolve()));
} });
const options = { name: 'test', internalToken: token, publicOrigin: 'https://example.test', readiness: async () => {} };
describe('independent owner host', () => {
  it('protects internal routes before dispatch and requires readiness to actually succeed', async () => {
    let count = 0;
    const origin = await listen(createOwnerServer({ ...options, readiness: async () => { throw new Error('db disconnected'); },
      handlers: [async (_req, res) => { count++; res.end(); return true; }] }));
    expect((await fetch(origin + '/internal/health', { method: 'POST' })).status).toBe(403);
    const response = await fetch(origin + '/internal/health', { method: 'POST', headers: { [INTERNAL_AUTH_HEADER]: token } });
    expect(response.status).toBe(503); expect(count).toBe(0);
  });
  it('never clears cookies or leaks credentials on a dependency failure', async () => {
    const logs: OwnerRequestLog[] = [];
    const origin = await listen(createOwnerServer({ ...options, observe: event => logs.push(event),
      handlers: [async () => { throw new Error(token); }] }));
    const response = await fetch(origin + '/api/meta?token=private', { headers: { cookie: 'session=private' } });
    expect(response.status).toBe(503); expect(response.headers.get('set-cookie')).toBe(null);
    expect(await response.text()).not.toContain(token);
    expect(logs).toHaveLength(1); expect(logs[0].pathname).toBe('/api/meta'); expect(JSON.stringify(logs)).not.toContain('private');
  });
  it('decodes only bounded object JSON and maps malformed input without calling downstream', async () => {
    let writes = 0;
    const origin = await listen(createOwnerServer({ ...options, handlers: [async (req, res) => {
      await readInternalJson(req, 32); writes++; res.end('{}'); return true;
    }] }));
    for (const body of ['[]', '{broken', JSON.stringify({ text: 'a'.repeat(100) })]) {
      const response = await fetch(origin + '/internal/test', { method: 'POST', headers: { [INTERNAL_AUTH_HEADER]: token }, body });
      expect(response.status).toBe(400);
    }
    expect(writes).toBe(0);
  });
  it('requires explicit PG credentials only for database owners and forbids public owner binding', () => {
    const env = { INFINI_SERVICE_NAME: 'tv-api', INFINI_SERVICE_BIND_HOST: '127.0.0.1', INFINI_SERVICE_PORT: '0',
      INFINI_INTERNAL_TOKEN: token, INFINI_PUBLIC_ORIGIN: 'https://example.test' };
    expect(loadOwnerProcessConfig(env).pg).toBeUndefined();
    expect(() => loadOwnerProcessConfig({ ...env, INFINI_SERVICE_NAME: 'course' })).toThrow('INFINI_DB_HOST');
    expect(() => loadOwnerProcessConfig({ ...env, INFINI_SERVICE_BIND_HOST: '0.0.0.0' })).toThrow();
    expect(() => loadOwnerProcessConfig({ ...env, INFINI_SERVICE_NAME: 'unknown' })).toThrow();
  });
});
