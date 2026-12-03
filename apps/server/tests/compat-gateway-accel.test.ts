import { createServer, type Server } from 'node:http';
import { afterEach, expect, test } from 'vitest';
import { createGatewayServer } from '../src/services/compat-gateway/server.js';
const servers: Server[] = [];
async function listen(server: Server) { servers.push(server); await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  return `http://127.0.0.1:${(server.address() as any).port}`; }
afterEach(async () => { for (const server of servers.reverse().splice(0)) {
  server.closeAllConnections(); await new Promise<void>(resolve => server.close(() => resolve()));
} });
test('relays X-Accel metadata without waiting for video bytes or corrupting normal Range streams', async () => {
  const asset = await listen(createServer((req, res) => {
    expect(req.headers.range).toBe('bytes=0-3');
    if (req.url?.includes('delegated')) {
      res.writeHead(200, { 'x-accel-redirect': '/_infini_media/delegated.mp4', 'content-length': 1_000_000_000,
        'content-type': 'video/mp4', etag: '"checksum"' });
      res.end();
    } else {
      res.writeHead(206, { 'content-length': 4, 'content-range': 'bytes 0-3/100' }); res.end('test');
    }
  }));
  const base = await listen(createGatewayServer({ origins: { asset }, streamTimeoutMs: 1000 }));
  const response = await fetch(base + '/api/media/delegated.mp4', { headers: { range: 'bytes=0-3' } });
  expect(response.status).toBe(200); expect(response.headers.get('x-accel-redirect')).toBe('/_infini_media/delegated.mp4');
  expect(response.headers.get('etag')).toBe('"checksum"'); expect(await response.text()).toBe('');
  const ordinary = await fetch(base + '/api/media/node.mp4', { headers: { range: 'bytes=0-3' } });
  expect(ordinary.status).toBe(206); expect(ordinary.headers.get('content-range')).toBe('bytes 0-3/100');
  expect(await ordinary.text()).toBe('test');
});
