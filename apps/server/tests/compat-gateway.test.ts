import { readFileSync } from 'node:fs';
import { createServer, request, type Server, type IncomingMessage, type ServerResponse } from 'node:http';
import { once } from 'node:events';
import { afterEach, expect, test } from 'vitest';
import { createGatewayServer, GATEWAY_ROUTES, OWNERS, resolveGatewayRoute, type GatewayConfig } from '../src/services/compat-gateway/index.js';
import { sendNoContent } from '../src/utils/http.js';
import { executeAggregation, type AggregationRequest } from '../src/services/compat-gateway/aggregation.js';

const servers: Server[] = [];
async function listen(server: Server) {
  servers.push(server);
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  return `http://127.0.0.1:${(server.address() as { port: number }).port}`;
}
afterEach(async () => {
  await Promise.all(servers.splice(0).reverse().map(server => new Promise<void>(resolve => {
    server.close(() => resolve());
    server.closeAllConnections();
  })));
});
async function fixture(handler: (req: IncomingMessage, res: ServerResponse) => void, timeoutMs = 500) {
  const upstream = await listen(createServer(handler));
  return listen(createGatewayServer({
    origins: Object.fromEntries(OWNERS.filter(o => o !== 'gateway').map(o => [o, upstream])),
    timeoutMs, streamTimeoutMs: timeoutMs, publicOrigin: 'https://fixture.example',
  }));
}
function exchange(base: string, path: string, method = 'GET', headers = {}) {
  return new Promise<{ status: number; headers: IncomingMessage['headers']; body: string }>((resolve, reject) => {
    const req = request(base, { path, method, headers }, res => {
      const chunks: Buffer[] = [];
      res.on('data', chunk => chunks.push(chunk));
      res.on('error', reject);
      res.on('end', () => resolve({ status: res.statusCode!, headers: res.headers, body: Buffer.concat(chunks).toString() }));
    });
    req.on('error', reject);
    req.end();
  });
}

test('all 112 manifest routes have explicit ownership and reach only their configured loopback owner', async () => {
  const manifest = readFileSync(new URL('./contracts/gateway-routes.txt', import.meta.url), 'utf8').trim().split('\n');
  expect(manifest).toHaveLength(112);
  expect(GATEWAY_ROUTES.map(r => `${r.method} ${r.path}`).sort()).toEqual([...manifest].sort());
  expect(new Set(manifest).size).toBe(GATEWAY_ROUTES.length);
  const origins: GatewayConfig['origins'] = {};
  for (const owner of OWNERS.filter(o => o !== 'gateway')) {
    origins[owner] = await listen(createServer((req, res) => {
      res.setHeader('x-owner', owner);
      res.end(JSON.stringify({ url: req.url, method: req.method }));
    }));
  }
  const base = await listen(createGatewayServer({ origins }));
  for (const route of GATEWAY_ROUTES) {
    const path = route.path === '*' ? '/preflight' : route.path.replace(/:[^/]+/g, 'fixture');
    expect(resolveGatewayRoute(route.method, path)).toEqual(route);
    const result = await exchange(base, path + '?a=%2F&a=two+words', route.method);
    if (route.owner === 'gateway') {
      expect(result.status).toBe(route.method === 'OPTIONS' ? 204 : route.path === '/api/health' ? 200 : 501);
    } else {
      expect(result.headers['x-owner']).toBe(route.owner);
      expect(result.status).toBe(200);
      if (route.method !== 'HEAD') expect(JSON.parse(result.body)).toEqual({ url: path + '?a=%2F&a=two+words', method: route.method });
    }
  }
  expect(resolveGatewayRoute('GET', '/api/courses/options')?.path).toBe('/api/courses/options');
  expect(resolveGatewayRoute('GET', '/api/tv/playback-sessions/current')?.path).toBe('/api/tv/playback-sessions/current');
  expect(resolveGatewayRoute('POST', '/api/courses/options')).toBeUndefined();
});

test('preserves credentials, query, range, status and separate Set-Cookie; removes hop and forged trust headers', async () => {
  let received: IncomingHttpHeadersForTest;
  const base = await fixture((req, res) => {
    received = req.headers;
    expect(req.url).toBe('/api/media/movie?raw=%2f&raw=+&url=http%3A%2F%2Fnot-a-backend');
    res.writeHead(206, { 'set-cookie': ['one=1; HttpOnly', 'two=2; Secure'],
      'content-range': 'bytes 0-2/10', 'accept-ranges': 'bytes', 'content-type': 'video/mp4',
      connection: 'x-private-hop', 'x-private-hop': 'remove-me', 'cache-control': 'private' });
    res.end('abc');
  });
  const result = await exchange(base, '/api/media/movie?raw=%2f&raw=+&url=http%3A%2F%2Fnot-a-backend', 'GET', {
    cookie: 'session=alice', authorization: 'Bearer fixture', range: 'bytes=0-2',
    'x-infini-client': 'course-web', 'x-infini-session': 'csrf',
    connection: 'x-hop-secret', 'x-hop-secret': 'discard',
    'x-internal-identity': 'admin', 'x-infini-user-id': 'admin', 'x-user-id': 'admin',
    'x-auth-request-user': 'admin', 'x-forwarded-user': 'admin',
    'x-forwarded-for': '10.0.0.1', 'x-forwarded-proto': 'http',
    forwarded: 'for=trusted', 'x-request-id': 'spoof',
  });
  expect(result.status).toBe(206);
  expect(result.body).toBe('abc');
  expect(result.headers['set-cookie']).toEqual(['one=1; HttpOnly', 'two=2; Secure']);
  expect(result.headers['content-range']).toBe('bytes 0-2/10');
  expect(result.headers['cache-control']).toBe('private');
  expect(result.headers['x-private-hop']).toBeUndefined();
  expect(received!).toMatchObject({ cookie: 'session=alice', authorization: 'Bearer fixture', range: 'bytes=0-2',
    host: 'fixture.example', 'x-infini-client': 'course-web', 'x-infini-session': 'csrf', 'x-forwarded-proto': 'https' });
  for (const name of ['x-hop-secret', 'x-internal-identity', 'x-infini-user-id', 'x-user-id',
    'x-auth-request-user', 'x-forwarded-user', 'x-forwarded-for', 'forwarded']) expect(received![name]).toBeUndefined();
  expect(received!['x-request-id']).not.toBe('spoof');
});
type IncomingHttpHeadersForTest = IncomingMessage['headers'];

test('does not cache across users and leaves owner authentication and errors untouched', async () => {
  let calls = 0;
  const base = await fixture((req, res) => {
    calls++;
    res.writeHead(req.headers.cookie ? 200 : 401);
    res.end(req.headers.cookie || 'owner rejected');
  });
  const results = await Promise.all(['alice', 'bob'].map(user => exchange(base, '/api/courses', 'GET', { cookie: user })));
  expect(results.map(r => r.body)).toEqual(['alice', 'bob']);
  expect((await exchange(base, '/api/courses')).status).toBe(401);
  expect(calls).toBe(3);
});

test('preserves legacy package selection and diagnostic credentials for owner validation', async () => {
  const legacy = { 'x-course-package-id': 'package-fixture', 'x-infini-namespace': 'venue-fixture',
    'x-infini-pair-token': 'untrusted-pair-fixture', 'x-infini-device-id': 'device-fixture',
    'x-infini-screen-number': '1', 'x-infini-app-version': '1.0', 'x-infini-log-id': 'log-fixture' };
  const base = await fixture((req, res) => {
    expect(req.headers).toMatchObject(legacy);
    res.writeHead(403);
    res.end('owner must verify binding');
  });
  expect((await exchange(base, '/api/tv/diagnostics', 'POST', legacy)).status).toBe(403);
});

test.each([500, 502, 503, 504])('passes owner %i through without auth remapping or write retry', async status => {
  let calls = 0;
  const base = await fixture((req, res) => { calls++; res.writeHead(status); res.end('owner failure'); });
  const result = await exchange(base, '/api/courses', 'POST');
  expect(result).toMatchObject({ status, body: 'owner failure' });
  expect(calls).toBe(1);
});

test('deadline and reset return 504/502 without retrying POST', async () => {
  let calls = 0;
  const base = await fixture((req, res) => { calls++; if (req.url!.includes('reset')) req.socket.destroy(); }, 50);
  expect((await exchange(base, '/api/courses', 'POST')).status).toBe(504);
  expect((await exchange(base, '/api/courses?reset', 'POST')).status).toBe(502);
  expect(calls).toBe(2);
});

test('rejects ambiguous or absolute targets, fails closed for unconfigured owners and never follows redirects', async () => {
  for (const invalid of ['http://user:pass@localhost', 'file:///tmp', 'http://localhost/base', 'http://localhost/?x=1']) {
    expect(() => createGatewayServer({ origins: { course: invalid } })).toThrow();
  }
  expect(() => createGatewayServer({ origins: {}, timeoutMs: 0 })).toThrow();
  const empty = await listen(createGatewayServer({ origins: {} }));
  expect((await exchange(empty, '/api/courses')).status).toBe(503);
  expect((await exchange(empty, '/not-registered')).status).toBe(404);
  for (const path of ['http://elsewhere/api/courses', '//elsewhere/api/courses', '/api/%2e%2e/courses',
    '/api/courses%2foptions', '/api/courses/%zz', '/api/courses\\options']) {
    expect((await exchange(empty, path)).status).toBe(400);
  }
  const base = await fixture((req, res) => { res.writeHead(307, { location: 'http://not-contacted.invalid/private' }); res.end(); });
  const result = await exchange(base, '/api/courses');
  expect(result.status).toBe(307);
  expect(result.headers.location).toBe('http://not-contacted.invalid/private');
});

test('MP4 first chunk arrives before owner finishes and HEAD keeps metadata', async () => {
  let finish: () => void;
  const base = await fixture((req, res) => {
    res.writeHead(206, { 'content-type': 'video/mp4', 'content-length': '6', 'content-range': 'bytes 0-5/20' });
    if (req.method === 'HEAD') { res.end(); return; }
    res.write('abc');
    finish = () => res.end('def');
  });
  await new Promise<void>((resolve, reject) => {
    request(base + '/api/media/movie', res => {
      let body = '';
      res.once('data', chunk => { expect(chunk.toString()).toBe('abc'); finish(); });
      res.on('data', chunk => { body += chunk; });
      res.on('end', () => { expect(body).toBe('abcdef'); resolve(); });
      res.on('error', reject);
    }).on('error', reject).end();
  });
  const head = await exchange(base, '/api/media/movie', 'HEAD');
  expect(head.headers['content-length']).toBe('6');
  expect(head.body).toBe('');
});

test('upload first chunk reaches owner before client ends; payload is not buffered', async () => {
  let sawChunk!: () => void;
  const first = new Promise<void>(resolve => { sawChunk = resolve; });
  const base = await fixture((req, res) => {
    let size = 0;
    req.on('data', chunk => { size += chunk.length; sawChunk(); });
    req.on('end', () => res.end(String(size)));
  });
  const body = new Promise<string>((resolve, reject) => {
    const req = request(base + '/api/upload/video', { method: 'POST', headers: { 'content-type': 'video/mp4' } }, res => {
      let result = '';
      res.on('data', chunk => { result += chunk; });
      res.on('end', () => resolve(result));
    });
    req.on('error', reject);
    req.write(Buffer.alloc(65536));
    first.then(() => req.end(Buffer.alloc(65536)));
  });
  expect(await body).toBe('131072');
});

test('client disconnect cancels the owner response stream', async () => {
  let closed!: () => void;
  const ownerClosed = new Promise<void>(resolve => { closed = resolve; });
  const base = await fixture((req, res) => {
    res.on('close', closed);
    res.write('first');
  });
  await new Promise<void>((resolve, reject) => {
    request(base + '/api/media/movie', res => {
      res.once('data', () => { res.destroy(); resolve(); });
    }).on('error', reject).end();
  });
  await ownerClosed;
});

test('truncated owner response is aborted, not rewritten to 401 or a successful body', async () => {
  let breakStream!: () => void;
  const base = await fixture((req, res) => {
    res.writeHead(200, { 'content-length': '100' });
    res.write('partial');
    breakStream = () => res.destroy();
  });
  await new Promise<void>((resolve, reject) => {
    request(base + '/api/media/movie', res => {
      expect(res.statusCode).toBe(200);
      res.once('data', () => breakStream());
      res.once('aborted', () => resolve());
      res.on('error', () => {});
      res.on('end', () => reject(new Error('Truncation was hidden')));
    }).on('error', reject).end();
  });
});

test('SSE uses a separate inactivity budget, not the ordinary absolute API deadline', async () => {
  const upstream = await listen(createServer((req, res) => {
    expect(req.headers['last-event-id']).toBe('event-fixture-42');
    res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-cache' });
    res.write('data: first\n\n');
    let count = 0;
    const interval = setInterval(() => {
      res.write('data: tick\n\n');
      if (++count === 4) { clearInterval(interval); res.end(); }
    }, 30);
    res.on('close', () => clearInterval(interval));
  }));
  const base = await listen(createGatewayServer({ origins: { ops: upstream }, timeoutMs: 20, streamTimeoutMs: 500 }));
  const result = await exchange(base, '/api/ops/mqtt/stream', 'GET', { 'Last-Event-ID': 'event-fixture-42' });
  expect(result.status).toBe(200);
  expect(result.headers['content-type']).toBe('text/event-stream');
  expect(result.headers['x-accel-buffering']).toBe('no');
  expect(result.body).toBe('data: first\n\n' + 'data: tick\n\n'.repeat(4));
});

test('stream timeout after headers closes the response without appending a JSON error', async () => {
  const base = await fixture((req, res) => { res.write('partial'); }, 50);
  await new Promise<void>((resolve, reject) => {
    request(base + '/api/media/movie', res => {
      let body = '';
      expect(res.statusCode).toBe(200);
      res.on('data', chunk => { body += chunk; });
      res.on('aborted', () => { expect(body).toBe('partial'); resolve(); });
      res.on('error', () => {});
      res.on('end', () => reject(new Error('Timeout was hidden')));
    }).on('error', reject).end();
  });
});

test('aborting an unfinished upload closes the owner request', async () => {
  let started!: () => void;
  let aborted!: () => void;
  const first = new Promise<void>(resolve => { started = resolve; });
  const ownerAborted = new Promise<void>(resolve => { aborted = resolve; });
  const base = await fixture((req, res) => {
    req.on('data', started);
    req.on('aborted', aborted);
    req.on('error', () => {});
  });
  const req = request(base + '/api/upload/video', { method: 'POST' });
  req.on('error', () => {});
  req.write(Buffer.alloc(65536));
  await first;
  req.destroy();
  await ownerAborted;
});

test('OPTIONS matches legacy CORS without reflecting origins, adding headers/methods or granting cookies', async () => {
  const legacy = await listen(createServer((req, res) => sendNoContent(res)));
  const gateway = await listen(createGatewayServer({ origins: {} }));
  const headers = { origin: 'https://untrusted.invalid', 'access-control-request-method': 'PATCH',
    'access-control-request-headers': 'X-Internal-Identity, X-Infini-Session, Authorization', cookie: 'session=fixture' };
  const expected = await exchange(legacy, '/api/courses', 'OPTIONS', headers);
  for (const path of ['/api/courses', '/unknown-route', '*']) {
    const actual = await exchange(gateway, path, 'OPTIONS', headers);
    expect(actual.status).toBe(204);
    expect(actual.body).toBe('');
    for (const name of ['access-control-allow-origin', 'access-control-allow-methods', 'access-control-allow-headers']) {
      expect(actual.headers[name]).toBe(expected.headers[name]);
    }
    expect(actual.headers['access-control-allow-origin']).toBe('*');
    expect(actual.headers['access-control-allow-headers']).toBe('Content-Type, Authorization');
    expect(actual.headers['access-control-allow-methods']).toBe('GET,HEAD,POST,PUT,DELETE,OPTIONS');
    expect(actual.headers['access-control-allow-credentials']).toBeUndefined();
    expect(actual.headers['set-cookie']).toBeUndefined();
  }
  const unknown = await exchange(gateway, '/unknown-route');
  expect(unknown.status).toBe(404);
  expect(JSON.parse(unknown.body)).toEqual({ message: 'Route not found.' });
});

test.each(['/api/meta', '/api/editor/bootstrap'])('unwired aggregation %s remains 501 with no fake data', async path => {
  const base = await listen(createGatewayServer({ origins: {} }));
  const result = await exchange(base, path);
  expect(result.status).toBe(501);
  expect(JSON.parse(result.body)).toEqual({ message: 'Gateway aggregation not implemented.' });
});

test('typed aggregation preserves query/owner auth results and passes sanitized headers, not trusted identity', async () => {
  const received: AggregationRequest[] = [];
  const port = { async execute(input: AggregationRequest) {
    received.push(input);
    return { status: input.headers.authorization ? 200 : 401, body: { marker: input.headers.cookie || 'owner denied' },
      headers: { 'Set-Cookie': ['session=fixture; HttpOnly; SameSite=Strict'],
        'Access-Control-Allow-Credentials': 'true', 'Access-Control-Allow-Origin': 'https://untrusted.invalid',
        Connection: 'X-Hop', 'X-Hop': 'discard', 'Content-Length': '999', 'Content-Encoding': 'gzip' } };
  } };
  const base = await listen(createGatewayServer({ origins: {}, publicOrigin: 'https://public.invalid',
    aggregations: { metadata: port, editor: port } }));
  for (const [path, endpoint] of [['/api/meta', 'metadata'], ['/api/editor/bootstrap', 'editor']]) {
    const result = await exchange(base, path + '?includeActions=false&courseId=1&raw=%2f+', 'GET', {
      Authorization: 'Bearer fixture', Cookie: `user=${endpoint}`, 'x-infini-session': 'session-fixture',
      'x-infini-client': 'course-web', 'x-course-package-id': 'package-fixture',
      'x-internal-user': 'admin', 'x-forwarded-proto': 'http', 'x-request-id': 'spoof',
    });
    expect(result.status).toBe(200);
    expect(JSON.parse(result.body)).toEqual({ marker: `user=${endpoint}` });
    expect(result.headers['set-cookie']).toEqual(['session=fixture; HttpOnly; SameSite=Strict']);
    expect(result.headers['access-control-allow-origin']).toBe('*');
    for (const name of ['access-control-allow-credentials', 'x-hop', 'content-encoding']) expect(result.headers[name]).toBeUndefined();
    const input = received.at(-1)!;
    expect(input.endpoint).toBe(endpoint);
    expect(input.target).toBe(path + '?includeActions=false&courseId=1&raw=%2f+');
    expect(input.headers).toMatchObject({ authorization: 'Bearer fixture', cookie: `user=${endpoint}`,
      'x-infini-session': 'session-fixture', 'x-infini-client': 'course-web', 'x-course-package-id': 'package-fixture',
      host: 'public.invalid', 'x-forwarded-proto': 'https' });
    expect(input.headers['x-internal-user']).toBeUndefined();
    expect(input.headers['x-request-id']).not.toBe('spoof');
  }
  expect((await exchange(base, '/api/meta')).status).toBe(401);
});

test.each(['throw', '500', 'timeout', 'invalid'])('aggregation dependency %s yields 503, never partial success or 401', async failure => {
  let signal: AbortSignal | undefined;
  let calls = 0;
  const base = await listen(createGatewayServer({ origins: {}, timeoutMs: 40, aggregations: { metadata: {
    async execute(input) {
      signal = input.signal;
      calls++;
      if (failure === 'throw') throw new Error('sensitive internal error');
      if (failure === 'timeout') return new Promise(() => {});
      if (failure === 'invalid') return undefined as never;
      return { status: 500, body: { secret: 'do not expose dependency body' } };
    },
  } } }));
  const result = await exchange(base, '/api/meta');
  expect(result.status).toBe(503);
  expect(JSON.parse(result.body)).toEqual({ message: 'Aggregation dependency unavailable.' });
  expect(calls).toBe(1);
  expect(signal?.aborted).toBe(true);
});

test('aggregation client cancellation propagates to its port', async () => {
  let started!: () => void;
  let stopped!: () => void;
  const ready = new Promise<void>(resolve => { started = resolve; });
  const aborted = new Promise<void>(resolve => { stopped = resolve; });
  const base = await listen(createGatewayServer({ origins: {}, aggregations: { metadata: {
    execute({ signal }) { signal.addEventListener('abort', stopped, { once: true }); started(); return new Promise(() => {}); },
  } } }));
  const req = request(base + '/api/meta');
  req.on('error', () => {});
  req.end();
  await ready;
  req.destroy();
  await aborted;
});

test('already-aborted aggregation never invokes the port or leaks an unhandled rejection', async () => {
  let calls = 0;
  const controller = new AbortController();
  controller.abort();
  await expect(executeAggregation({ execute: async () => { calls++; return { status: 200, body: null }; } },
    { endpoint: 'metadata', target: '/api/meta', headers: {} }, 100, controller.signal)).rejects.toThrow('Aggregation dependency unavailable.');
  expect(calls).toBe(0);
});

test('SSE headers are forwarded before the first event; default stream budget is independent of API timeout', async () => {
  let finish!: () => void;
  const upstream = await listen(createServer((req, res) => {
    res.writeHead(200, { 'content-type': 'text/event-stream' });
    res.flushHeaders();
    finish = () => res.end('data: after-headers\n\n');
  }));
  const base = await listen(createGatewayServer({ origins: { ops: upstream }, timeoutMs: 10 }));
  await new Promise<void>((resolve, reject) => {
    request(base + '/api/ops/mqtt/stream', res => {
      expect(res.headers['x-accel-buffering']).toBe('no');
      const timer = setTimeout(finish, 80);
      res.resume();
      res.on('end', resolve);
      res.on('error', reject);
      res.on('close', () => clearTimeout(timer));
    }).on('error', reject).end();
  });
});
