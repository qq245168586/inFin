import { spawn, type ChildProcess } from 'node:child_process';
import { createServer, type Server } from 'node:http';
import { once } from 'node:events';
import { fileURLToPath } from 'node:url';
import { afterEach, expect, test, vi } from 'vitest';
import { loadGatewayConfig, OWNER_ORIGIN_ENV } from '../src/services/compat-gateway/config.js';
import { startGatewayProcess } from '../src/services/compat-gateway/main.js';

function environment(origin = 'http://127.0.0.1:4101'): NodeJS.ProcessEnv {
  return { ...Object.fromEntries(Object.values(OWNER_ORIGIN_ENV).map(name => [name, origin])),
    INFINI_GATEWAY_PUBLIC_ORIGIN: 'https://public.invalid', INFINI_GATEWAY_HOST: '127.0.0.1', INFINI_GATEWAY_PORT: '0' };
}
const children: ChildProcess[] = [];
const servers: Server[] = [];
afterEach(async () => {
  for (const child of children.splice(0)) {
    if (child.exitCode !== null || child.signalCode !== null) continue;
    const exited = once(child, 'exit');
    child.kill('SIGTERM');
    const timer = setTimeout(() => child.kill('SIGKILL'), 6_000);
    try { await exited; } finally { clearTimeout(timer); }
  }
  await Promise.all(servers.splice(0).map(server => new Promise<void>(resolve => {
    server.close(() => resolve()); server.closeAllConnections();
  })));
});
function launch(env: NodeJS.ProcessEnv) {
  const child = spawn(process.execPath, ['--import', 'tsx', fileURLToPath(new URL('../src/services/compat-gateway/main.ts', import.meta.url))], {
    cwd: fileURLToPath(new URL('..', import.meta.url)), env, stdio: ['ignore', 'pipe', 'pipe'],
  });
  children.push(child);
  let stdout = '', stderr = '';
  child.stdout!.on('data', chunk => { stdout += chunk; });
  child.stderr!.on('data', chunk => { stderr += chunk; });
  return { child, exited: once(child, 'exit'), output: () => ({ stdout, stderr }) };
}

test('loader requires explicit configuration and has independent API/stream defaults', () => {
  expect(() => loadGatewayConfig({})).toThrow('Missing INFINI_GATEWAY_PLATFORM_ORIGIN');
  const config = loadGatewayConfig(environment());
  expect(config).toMatchObject({ host: '127.0.0.1', port: 0, timeoutMs: 30000, streamTimeoutMs: 300000 });
  expect(Object.keys(config.origins).sort()).toEqual(Object.keys(OWNER_ORIGIN_ENV).sort());
  const env = environment();
  env.INFINI_GATEWAY_TIMEOUT_MS = '20';
  expect(loadGatewayConfig(env).streamTimeoutMs).toBe(300000);
  expect(() => loadGatewayConfig({ DATABASE_URL: 'ignored', PORT: '3000', HOST: '127.0.0.1' })).toThrow();
});

test.each([...Object.values(OWNER_ORIGIN_ENV), 'INFINI_GATEWAY_PUBLIC_ORIGIN', 'INFINI_GATEWAY_HOST', 'INFINI_GATEWAY_PORT'])(
  'missing or blank %s fails closed', name => {
    for (const value of [undefined, '', '  ']) {
      expect(() => loadGatewayConfig({ ...environment(), [name]: value })).toThrow(`Missing ${name}`);
    }
  },
);

test.each(['ftp://127.0.0.1', 'http://user:secret@127.0.0.1', 'http://127.0.0.1/path', 'http://127.0.0.1/?q=1',
  'http://127.0.0.1/#fragment', 'http://127.0.0.1/a/..', 'not-an-origin'])(
  'invalid origin %s fails without leaking input', value => {
    expect(() => loadGatewayConfig({ ...environment(), INFINI_GATEWAY_COURSE_ORIGIN: value })).toThrow('Invalid INFINI_GATEWAY_COURSE_ORIGIN');
  },
);

test.each([
  ['INFINI_GATEWAY_PORT', '65536'], ['INFINI_GATEWAY_PORT', '-1'], ['INFINI_GATEWAY_PORT', '3.2'],
  ['INFINI_GATEWAY_HOST', 'localhost'], ['INFINI_GATEWAY_TIMEOUT_MS', '0'],
  ['INFINI_GATEWAY_STREAM_TIMEOUT_MS', ''], ['INFINI_GATEWAY_STREAM_TIMEOUT_MS', 'Infinity'],
])('invalid %s=%s is rejected', (key, value) => {
  expect(() => loadGatewayConfig({ ...environment(), [key]: value })).toThrow();
});

test('start function rejects missing config before listening; CLI exits nonzero without defaults', async () => {
  await expect(startGatewayProcess({})).rejects.toThrow('Missing');
  const process = launch({});
  const [code] = await process.exited;
  expect(code).toBe(1);
  expect(process.output().stdout).toBe('');
  expect(process.output().stderr).toContain('Gateway startup failed');
});

test('CLI is a separate configured loopback process, forwards auth, and shuts down on SIGTERM', async () => {
  const upstream = createServer((req, res) => {
    res.writeHead(401, { 'set-cookie': ['owner=fixture; HttpOnly'], 'content-type': 'application/json' });
    res.end(JSON.stringify({ authorization: req.headers.authorization, cookie: req.headers.cookie,
      identity: req.headers['x-internal-identity'] ?? null, host: req.headers.host }));
  });
  servers.push(upstream);
  upstream.listen(0, '127.0.0.1');
  await once(upstream, 'listening');
  const origin = `http://127.0.0.1:${(upstream.address() as { port: number }).port}`;
  const process = launch(environment(origin));
  await vi.waitFor(() => expect(process.output().stdout).toContain('gateway-listening'), { timeout: 5_000 });
  const { address } = JSON.parse(process.output().stdout.trim());
  const base = `http://127.0.0.1:${address.port}`;
  expect((await fetch(base + '/api/health')).status).toBe(200);
  const response = await fetch(base + '/api/courses', { headers: { authorization: 'Bearer fixture', cookie: 'session=fixture',
    'x-internal-identity': 'admin' } });
  expect(response.status).toBe(401);
  expect(await response.json()).toEqual({ authorization: 'Bearer fixture', cookie: 'session=fixture', identity: null, host: 'public.invalid' });
  expect(response.headers.get('set-cookie')).toBe('owner=fixture; HttpOnly');
  expect((await fetch(base + '/unknown')).status).toBe(404);
  const metadata = await fetch(base + '/api/meta', { headers: { cookie: 'session=fixture' } });
  expect(metadata.status).toBe(401);
  expect(await metadata.json()).toEqual({ cookie: 'session=fixture', identity: null, host: 'public.invalid' });
  process.child.kill('SIGTERM');
  const [code] = await process.exited;
  expect(code).toBe(0);
  expect(process.output().stderr).toBe('');
});

test('CLI listener collision fails instead of switching ports or falling back', async () => {
  const occupied = createServer();
  servers.push(occupied);
  occupied.listen(0, '127.0.0.1');
  await once(occupied, 'listening');
  const env = environment();
  env.INFINI_GATEWAY_PORT = String((occupied.address() as { port: number }).port);
  const process = launch(env);
  const [code] = await process.exited;
  expect(code).toBe(1);
  expect(process.output().stdout).toBe('');
  expect(process.output().stderr).toContain('Gateway startup failed');
});
