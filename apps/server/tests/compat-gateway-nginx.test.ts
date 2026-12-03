import { spawn, type ChildProcess } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { createServer, type Server } from 'node:http';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, expect, test } from 'vitest';
import { createGatewayServer } from '../src/services/compat-gateway/server.js';

const nginx = process.env.INFINI_TEST_NGINX || ['/opt/homebrew/bin/nginx', '/usr/sbin/nginx'].find(existsSync);
const servers: Server[] = [];
let directory: string | undefined;
let child: ChildProcess | undefined;
let childClosed: Promise<void> | undefined;

async function listen(server: Server) {
  servers.push(server);
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  return `http://127.0.0.1:${(server.address() as { port: number }).port}`;
}

afterEach(async () => {
  if (child && child.exitCode === null && child.signalCode === null) {
    child.kill('SIGQUIT');
    const timeout = setTimeout(() => child?.kill('SIGKILL'), 3000);
    await childClosed;
    clearTimeout(timeout);
  }
  for (const server of servers.splice(0).reverse()) {
    server.closeAllConnections();
    await new Promise<void>(resolve => server.close(() => resolve()));
  }
  if (directory) await rm(directory, { recursive: true, force: true });
  child = undefined; childClosed = undefined; directory = undefined;
});

test.skipIf(!nginx)('real Nginx serves delegated file bytes, HEAD and Range without a Node video body', async () => {
  directory = await mkdtemp(path.join(tmpdir(), 'infini-nginx-transport-'));
  const media = path.join(directory, 'media');
  await mkdir(media);
  const bytes = Buffer.from(Array.from({ length: 32768 }, (_, i) => i % 251));
  await writeFile(path.join(media, 'sample.mp4'), bytes);
  let metadataResponses = 0;
  const asset = await listen(createServer((req, res) => {
    if (!req.url?.startsWith('/api/media/sample.mp4')) { res.writeHead(404); res.end(); return; }
    metadataResponses++;
    res.writeHead(200, { 'x-accel-redirect': '/_infini_media/sample.mp4',
      'content-type': 'video/mp4', 'content-length': bytes.length, 'cache-control': 'private, max-age=60' });
    // Asset owners return only a descriptor. The actual file is never read here.
    res.end();
  }));
  const gateway = await listen(createGatewayServer({ origins: { asset }, streamTimeoutMs: 1000 }));
  const reservation = createServer();
  const external = await listen(reservation);
  await new Promise<void>(resolve => reservation.close(() => resolve()));
  servers.splice(servers.indexOf(reservation), 1);
  const port = new URL(external).port;
  const quoted = (value: string) => '"' + value.replace(/\\/g, '\\\\').replace(/"/g, '\\"') + '"';
  await writeFile(path.join(directory, 'nginx.conf'), `
daemon off;
master_process off;
pid ${quoted(path.join(directory, 'nginx.pid'))};
error_log ${quoted(path.join(directory, 'error.log'))} warn;
events { worker_connections 64; }
http {
  access_log off;
  client_body_temp_path ${quoted(path.join(directory, 'client-temp'))};
  proxy_temp_path ${quoted(path.join(directory, 'proxy-temp'))};
  server {
    listen 127.0.0.1:${port};
    location /infini/api/ { proxy_pass ${gateway}/api/; }
    location /_infini_media/ { internal; alias ${quoted(media + '/')}; }
    location / { return 404; }
  }
}
`);
  child = spawn(nginx!, ['-p', directory + '/', '-c', path.join(directory, 'nginx.conf')], { stdio: 'pipe' });
  let startupError: Error | undefined;
  child.once('error', error => { startupError = error; });
  childClosed = new Promise(resolve => child!.once('close', () => resolve()));
  const readyUntil = Date.now() + 5000;
  while (true) {
    if (startupError) throw startupError;
    if (child.exitCode !== null || Date.now() > readyUntil) {
      throw new Error('Nginx test startup failed: ' + await readFile(path.join(directory, 'error.log'), 'utf8').catch(() => 'no diagnostic file'));
    }
    try { if ((await fetch(external + '/ready', { signal: AbortSignal.timeout(300) })).status === 404) break; }
    catch { /* Wait only for this owned process to open its loopback listener. */ }
    await new Promise(resolve => setTimeout(resolve, 25));
  }
  const url = external + '/infini/api/media/sample.mp4';
  const full = await fetch(url);
  expect(full.status).toBe(200);
  expect(full.headers.get('content-length')).toBe(String(bytes.length));
  expect(Buffer.from(await full.arrayBuffer())).toEqual(bytes);
  expect(full.headers.get('x-accel-redirect')).toBeNull();
  const head = await fetch(url, { method: 'HEAD' });
  expect(head.status).toBe(200);
  expect(head.headers.get('content-length')).toBe(String(bytes.length));
  expect(await head.text()).toBe('');
  const partial = await fetch(url, { headers: { range: 'bytes=101-120' } });
  expect(partial.status).toBe(206);
  expect(partial.headers.get('content-range')).toBe(`bytes 101-120/${bytes.length}`);
  expect(Buffer.from(await partial.arrayBuffer())).toEqual(bytes.subarray(101, 121));
  const invalid = await fetch(url, { headers: { range: 'bytes=999999-' } });
  expect(invalid.status).toBe(416);
  await invalid.arrayBuffer();
  const denied = await fetch(external + '/_infini_media/sample.mp4');
  expect(denied.status).toBe(404);
  await denied.arrayBuffer();
  expect(metadataResponses).toBe(4);
}, 15000);
