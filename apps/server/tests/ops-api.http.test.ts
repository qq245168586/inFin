import { randomBytes, randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { describe, it, expect, vi } from 'vitest';
import { createOpsHttpHandler } from '../src/services/ops-api/http.js';
import { TvDiagnosticFiles } from '../src/services/tv-diagnostic-files.js';
import { createOwnerServer } from '../src/services/service-runtime/host.js';
import type { IdentityPort } from '../src/services/service-runtime/identity.js';
import type { OpsRecord, OpsEventPort } from '../src/services/ops-api/ports.js';

async function scenario(work: (ctx: any) => Promise<void>) {
  const root = await mkdtemp(path.join(tmpdir(), 'infini-ops-http-'));
  const listeners = new Set<(event: OpsRecord) => void>();
  let revoked = false;
  const identity: IdentityPort = {
    async resolveBearer(token, client) {
      if (token === 'outage') throw new Error('SECRET identity failure');
      if (token === 'browser-admin') return client === 'ops-web' && !revoked ? { id: 1, username: 'test-ops', role: 'superadmin' } : null;
      return ['admin', 'member'].includes(token) && !revoked ? { id: 1, username: 'test-ops', role: token === 'admin' ? 'superadmin' : 'editor' } : null;
    },
    async resolve(client, token) { return client === 'ops-web' && token === 'valid' && !revoked ? { data: { access_token: 'public-id' }, accessToken: 'browser-admin' } : { error: 'SESSION_EXPIRED' }; },
    async login() { return null; }, async logout() {},
  };
  const records = [{ id: 'a', namespace: 'venue-a', deviceId: 'TV1', topic: 'infini/tv/control/venue-a', type: 'start', direction: 'in', receivedAt: '2026-12-03T03:00:00Z', payload: { value: 42, password: 'SECRET' } }];
  const events: OpsEventPort = { read: vi.fn(async () => records), readiness: vi.fn(async () => {}),
    subscribe: vi.fn(listener => { listeners.add(listener); return () => { listeners.delete(listener); }; }), close: vi.fn(async () => {}) };
  const reads = { readScreens: vi.fn(async () => ({ generatedAt: 'screen-time', screens: [{ deviceId: '' }, { deviceId: 'TV1', online: true, playbackState: 'RUNNING', pairToken: 'SECRET' }] })),
    readTvPackages: vi.fn(async () => [{ id: 9, name: 'Actual read port result' }]),
    readServerStatus: vi.fn(async () => ({ dbSafety: { usingExternalDataRoot: true, backupCount: 7, latestBackupAt: 'backup-time', dbSizeBytes: 12345 },
      mediaStorage: 'local', tvControl: { url: 'mqtts://broker.test' } })) };
  const diagnostics = new TvDiagnosticFiles(root);
  const http = createOpsHttpHandler({ identity, events, reads, diagnostics, heartbeatMs: 30 });
  const server = createOwnerServer({ name: 'ops', publicOrigin: 'http://localhost', internalToken: randomBytes(32).toString('hex'), handlers: [http.handler], readiness: async () => {} });
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  const address = server.address(); if (!address || typeof address === 'string') throw new Error('No test listener');
  const origin = `http://127.0.0.1:${address.port}`;
  const call = async (route: string, token = 'admin', headers = {}) => {
    const res = await fetch(origin + route, { headers: { origin, ...(token ? { authorization: 'Bearer ' + token } : {}), ...headers } });
    return { status: res.status, body: await res.json(), headers: res.headers };
  };
  try { await work({ call, origin, records, events, reads, listeners, diagnostics, revoke: () => { revoked = true; }, http }); }
  finally {
    http.close(); await new Promise<void>((resolve, reject) => { server.close(error => error ? reject(error) : resolve()); server.closeAllConnections(); });
    await rm(root, { recursive: true, force: true });
  }
}

describe('ops HTTP and SSE contracts', () => {
  it('preserves overview structure, nonzero dependency values, filters and events envelopes', async () => {
    await scenario(async ({ call, reads, events }) => {
      const result = await call('/api/ops/overview?namespace=venue-a&deviceId=tv1&topic=control&type=start&date=2026-12-03');
      expect(result.status).toBe(200);
      expect(result.body.data).toMatchObject({ filters: { namespace: 'venue-a', deviceId: 'tv1', topic: 'control', type: 'start', date: '2026-12-03' },
        mqtt: { total: 1, inbound: 1, outbound: 0, uniqueDevices: 1 }, screens: { requiresNamespace: false, summary: { slots: 2, bound: 1, online: 1, running: 1 } },
        appPackages: { tv: [{ id: 9 }] }, server: { dbSafety: { backupCount: 7, dbSizeBytes: 12345 } } });
      expect(JSON.stringify(result.body)).not.toContain('SECRET');
      expect(events.read).toHaveBeenCalledWith(expect.objectContaining({ limit: '500' }));
      reads.readScreens.mockClear();
      expect((await call('/api/ops/overview')).body.data.screens).toMatchObject({ requiresNamespace: true, items: [], summary: { slots: 0 } });
      expect(reads.readScreens).not.toHaveBeenCalled();
      expect((await call('/api/ops/mqtt/events?limit=10')).body.data.items[0].payload).toEqual({ value: 42, password: '[redacted]' });
    });
  });
  it('rejects anonymous/non-admin, selected-cookie expiry, stale session, CSRF and unsafe filters before reads', async () => {
    await scenario(async ({ call, events }) => {
      for (const route of ['overview', 'mqtt/events', 'tv-diagnostics', 'mqtt/stream']) {
        expect((await call('/api/ops/' + route, '')).status).toBe(403);
        expect((await call('/api/ops/' + route, 'member')).status).toBe(403);
        expect((await call('/api/ops/' + route, '', { 'x-infini-client': 'ops-web' })).status).toBe(401);
      }
      expect((await call('/api/ops/mqtt/stream?browserClient=ops-web&accessToken=admin', '')).status).toBe(401);
      const headers = { 'x-infini-client': 'ops-web', cookie: 'infini-session-ops-web=valid' };
      expect((await call('/api/ops/overview', '', { ...headers, 'x-infini-session': 'stale' })).status).toBe(409);
      expect((await call('/api/ops/overview', '', { ...headers, origin: 'https://foreign.test' })).status).toBe(403);
      for (const query of ['namespace=..%2F..', 'deviceId=..%5Csecrets', 'date=2026-02-30', 'limit=NaN', 'topic=%00']) {
        expect((await call('/api/ops/mqtt/events?' + query)).status).toBe(400);
      }
      expect(events.read).not.toHaveBeenCalled();
      expect((await call('/api/ops/mqtt/events/..%2Fprivate')).status).toBe(400);
      expect((await call('/api/ops/mqtt/unknown')).status).toBe(404);
    });
  });
  it('propagates read/RPC/identity and stream setup failures as sanitized 503, never empty success', async () => {
    await scenario(async ({ call, reads, events }) => {
      const outage = await call('/api/ops/overview', 'outage');
      expect(outage.status).toBe(503); expect(outage.headers.get('set-cookie')).toBeNull();
      reads.readTvPackages.mockRejectedValueOnce(new Error('SECRET SQL unavailable'));
      const result = await call('/api/ops/overview');
      expect(result.status).toBe(503); expect(result.body).not.toHaveProperty('data'); expect(JSON.stringify(result.body)).not.toContain('SECRET');
      events.read.mockRejectedValueOnce(new Error('SECRET filesystem error'));
      expect((await call('/api/ops/mqtt/events')).status).toBe(503);
      events.readiness.mockRejectedValueOnce(new Error('SECRET broker offline'));
      expect((await call('/api/ops/mqtt/stream')).status).toBe(503);
      events.subscribe.mockImplementationOnce(() => { throw new Error('SECRET subscribe failed'); });
      expect((await call('/api/ops/mqtt/stream')).status).toBe(503);
    });
  });
  it('queries actual diagnostic files, preserves counts and refuses malformed diagnostic filters', async () => {
    await scenario(async ({ call, diagnostics }) => {
      const record = { id: randomUUID(), occurredAt: new Date().toISOString(), type: 'API_ERROR', code: 'HTTP_TIMEOUT', message: 'password=SECRET timeout' };
      await diagnostics.receive({ accountNamespace: 'venue-a', deviceId: 'TV1', screenNumber: 1, appVersion: '1.0' }, randomUUID(), Buffer.from(JSON.stringify(record)));
      const result = await call('/api/ops/tv-diagnostics?namespace=venue-a&type=API_ERROR');
      expect(result.status).toBe(200); expect(result.body.data.summary).toMatchObject({ total: 1, filteredTotal: 1, retentionDays: 10 });
      expect(result.body.data.items[0]).toMatchObject({ id: record.id, code: record.code });
      expect(JSON.stringify(result.body)).not.toContain('SECRET');
      for (const query of ['namespace=../secret', 'type=BAD', 'screenNumber=6']) {
        expect((await call('/api/ops/tv-diagnostics?' + query)).body.code).toBe('INVALID_DIAGNOSTIC_QUERY');
      }
    });
  });
  it('streams ready/matching redacted events, then disposes listeners when a browser session is revoked', async () => {
    await scenario(async ({ origin, listeners, revoke }) => {
      const controller = new AbortController(); const deadline = setTimeout(() => controller.abort(), 3000);
      const response = await fetch(origin + '/api/ops/mqtt/stream?browserClient=ops-web&namespace=venue-a&deviceId=tv1&type=start', {
        headers: { referer: origin + '/infini/ops/', cookie: 'infini-session-ops-web=valid' }, signal: controller.signal });
      const reader = response.body!.pipeThrough(new TextDecoderStream()).getReader();
      let input = '';
      const frame = async () => {
        while (!input.includes('\n\n')) { const part = await reader.read(); if (part.done) throw new Error('Stream ended'); input += part.value; }
        const index = input.indexOf('\n\n'); const result = input.slice(0, index); input = input.slice(index + 2); return result;
      };
      try {
        expect(response.status).toBe(200); expect(response.headers.get('x-accel-buffering')).toBe('no');
        expect(await frame()).toMatch(/^event: ready\ndata: \{"ok":true,"now":\d+\}$/);
        expect(listeners.size).toBe(1);
        for (const fn of listeners) {
          fn({ namespace: 'other', deviceId: 'TV1', type: 'start', payload: {} });
          fn({ namespace: 'venue-a', deviceId: 'TV2', type: 'start', payload: {} });
          fn({ namespace: 'venue-a', deviceId: 'TV1', type: 'end', payload: {} });
          fn({ namespace: 'venue-a', deviceId: 'TV1', type: 'start', payload: { token: 'SECRET', value: 12 } });
        }
        const event = await frame(); expect(event).not.toContain('SECRET'); expect(JSON.parse(event.slice(6)).payload.value).toBe(12);
        revoke(); await vi.waitFor(() => expect(listeners.size).toBe(0));
      } finally { clearTimeout(deadline); controller.abort(); await reader.cancel().catch(() => {}); }
    });
  });
  it('supports legacy query bearer only for SSE and disposes on disconnect/owner close', async () => {
    await scenario(async ({ call, origin, listeners, http }) => {
      expect((await call('/api/ops/overview?accessToken=admin', '')).status).toBe(403);
      expect((await call('/api/ops/mqtt/stream?accessToken=admin&tokenType=Basic', '')).status).toBe(403);
      const controller = new AbortController();
      const response = await fetch(origin + '/api/ops/mqtt/stream?accessToken=admin&tokenType=Bearer', { signal: controller.signal });
      expect(response.status).toBe(200); expect(listeners.size).toBe(1);
      controller.abort(); await response.body?.cancel().catch(() => {});
      await vi.waitFor(() => expect(listeners.size).toBe(0));
      const second = new AbortController();
      const open = await fetch(origin + '/api/ops/mqtt/stream', { headers: { authorization: 'Bearer admin' }, signal: second.signal });
      expect(listeners.size).toBe(1); http.close(); expect(listeners.size).toBe(0);
      second.abort(); await open.body?.cancel().catch(() => {});
    });
  });
});
