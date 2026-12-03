import { createServer, request as httpRequest, type IncomingHttpHeaders, type ServerResponse } from 'node:http';
import { request as httpsRequest } from 'node:https';
import { randomUUID } from 'node:crypto';
import { resolveGatewayRoute, type RouteOwner } from './routes.js';
import { parseGatewayOrigin } from './config.js';
import { LEGACY_CORS_HEADERS } from './cors.js';
import { executeAggregation, type GatewayAggregationPorts } from './aggregation.js';

export interface GatewayConfig {
  origins: Partial<Record<Exclude<RouteOwner, 'gateway'>, string>>;
  /** Fixed public origin for owner-side browser CSRF/cookie checks behind TLS termination. */
  publicOrigin?: string;
  timeoutMs?: number;
  streamTimeoutMs?: number;
  aggregations?: GatewayAggregationPorts;
}

const hopHeaders = new Set(['connection', 'keep-alive', 'proxy-authenticate', 'proxy-authorization',
  'te', 'trailer', 'transfer-encoding', 'upgrade', 'proxy-connection']);
// Unlisted custom headers cannot become a trusted identity at an owner. These
// legacy client hints remain untrusted; owners must authenticate and authorize.
const requestHeaders = new Set(['accept', 'accept-encoding', 'accept-language', 'authorization',
  'cookie', 'content-type', 'content-length', 'content-encoding', 'range', 'if-range',
  'if-match', 'if-none-match', 'if-modified-since', 'if-unmodified-since', 'origin', 'referer',
  'user-agent', 'cache-control', 'pragma', 'last-event-id', 'sec-fetch-site', 'sec-fetch-mode', 'sec-fetch-dest',
  'access-control-request-method', 'access-control-request-headers',
  'x-infini-client', 'x-infini-session', 'x-infini-release', 'x-infini-log-id',
  'x-course-package-id', 'x-infini-namespace', 'x-infini-pair-token',
  'x-infini-app-version', 'x-infini-device-id', 'x-infini-media-checksum',
  'x-infini-media-intent', 'x-infini-screen-number']);

function filteredHeaders(headers: IncomingHttpHeaders, incoming: boolean): IncomingHttpHeaders {
  const normalized = Object.fromEntries(Object.entries(headers).map(([name, value]) => [name.toLowerCase(), value]));
  const denied = new Set([...hopHeaders, ...String(normalized.connection || '').toLowerCase()
    .split(',').map(s => s.trim())]);
  return Object.fromEntries(Object.entries(normalized).filter(([name]) =>
    !denied.has(name) && (!incoming || requestHeaders.has(name))));
}

function sendError(response: ServerResponse, status: number, message: string) {
  if (response.destroyed) return;
  if (response.headersSent) { response.destroy(); return; }
  response.writeHead(status, { ...LEGACY_CORS_HEADERS, 'content-type': 'application/json', 'cache-control': 'no-store' });
  response.end(JSON.stringify({ message }));
}

/** Returns an unbound, independently listenable server. No store, auth, cache or retry. */
export function createGatewayServer(config: GatewayConfig) {
  const origins = new Map(Object.entries(config.origins).map(([owner, value]) => [owner, parseGatewayOrigin(value)]));
  const publicOrigin = config.publicOrigin ? parseGatewayOrigin(config.publicOrigin) : undefined;
  const aggregations = { ...config.aggregations };
  const timeout = config.timeoutMs ?? 30_000;
  const streamTimeout = config.streamTimeoutMs ?? 300_000;
  for (const value of [timeout, streamTimeout]) {
    if (!Number.isSafeInteger(value) || value <= 0 || value > 2_147_483_647) throw new Error('Invalid gateway timeout');
  }
  return createServer((request, response) => {
    if (request.method === 'OPTIONS') {
      response.writeHead(204, LEGACY_CORS_HEADERS);
      response.end();
      request.resume();
      return;
    }
    const target = request.url || '';
    const pathname = target.split('?')[0];
    // Do not normalize or resolve a user URL against the configured backend.
    // Reject ambiguous routing while retaining the original query byte-for-byte.
    let decoded: string;
    try { decoded = decodeURIComponent(pathname); } catch { sendError(response, 400, 'Invalid path.'); return; }
    if (!target.startsWith('/') || target.startsWith('//') || /[\\#\x00-\x20\x7f]/.test(target) ||
        /[\\?#\x00-\x20\x7f]/.test(decoded) || /%2f|%5c/i.test(pathname) ||
        decoded.split('/').some(p => p === '.' || p === '..')) {
      sendError(response, 400, 'Invalid path.'); return;
    }
    const route = resolveGatewayRoute(request.method || 'GET', decoded);
    if (!route) { sendError(response, 404, 'Route not found.'); return; }
    if (route.owner === 'gateway') {
      if (route.path === '/api/health') {
        response.writeHead(200, { ...LEGACY_CORS_HEADERS, 'content-type': 'application/json', 'cache-control': 'no-store' });
        response.end(JSON.stringify({ ok: true, service: 'infini-compat-gateway', scope: 'transport-only' }));
      } else {
        const endpoint = route.path === '/api/meta' ? 'metadata' : 'editor';
        const port = aggregations[endpoint];
        if (!port) { sendError(response, 501, 'Gateway aggregation not implemented.'); return; }
        const controller = new AbortController();
        const cancel = () => controller.abort();
        const headers = filteredHeaders(request.headers, true);
        headers.host = publicOrigin?.host || request.headers.host;
        headers['x-forwarded-proto'] = publicOrigin?.protocol.slice(0, -1) ||
          ((request.socket as typeof request.socket & { encrypted?: boolean }).encrypted ? 'https' : 'http');
        headers['x-request-id'] = randomUUID();
        request.once('aborted', cancel);
        response.once('close', cancel);
        void executeAggregation(port, { endpoint, target, headers: Object.freeze(headers) }, timeout, controller.signal)
          .then(result => {
            if (response.destroyed) return;
            const body = JSON.stringify(result.body);
            const resultHeaders = filteredHeaders(result.headers || {}, false);
            // Serialization owns framing; adapters cannot widen legacy CORS.
            for (const name of Object.keys(resultHeaders)) {
              if (name.startsWith('access-control-') || ['content-length', 'content-encoding'].includes(name)) delete resultHeaders[name];
            }
            response.writeHead(result.status, { ...resultHeaders, ...LEGACY_CORS_HEADERS,
              'content-type': 'application/json', 'cache-control': 'no-store' });
            response.end(body);
          })
          .catch(() => sendError(response, 503, 'Aggregation dependency unavailable.'))
          .finally(() => { request.off('aborted', cancel); response.off('close', cancel); });
      }
      return;
    }
    const backend = origins.get(route.owner);
    if (!backend) { sendError(response, 503, 'Owner origin not configured.'); return; }
    const headers = filteredHeaders(request.headers, true);
    headers.host = publicOrigin?.host || request.headers.host || backend.host;
    headers['x-forwarded-proto'] = publicOrigin?.protocol.slice(0, -1) ||
      ((request.socket as typeof request.socket & { encrypted?: boolean }).encrypted ? 'https' : 'http');
    headers['x-request-id'] = randomUUID();
    const streaming = route.owner === 'asset' || route.path === '/api/ops/mqtt/stream';
    const budget = streaming ? streamTimeout : timeout;
    let downstream: import('node:http').IncomingMessage | undefined;
    let finished = false;
    const upstream = (backend.protocol === 'https:' ? httpsRequest : httpRequest)({
      protocol: backend.protocol, hostname: backend.hostname.replace(/^\[|\]$/g, ''), port: backend.port,
      method: request.method, path: target, headers,
    });
    const cleanup = () => { clearTimeout(deadline); };
    const fail = (status: number, message: string) => {
      if (finished) return;
      finished = true;
      cleanup();
      request.unpipe(upstream);
      upstream.destroy();
      downstream?.destroy();
      sendError(response, status, message);
      request.resume();
    };
    // Ordinary APIs have an absolute deadline; streams have an inactivity budget.
    const deadline = streaming ? undefined : setTimeout(() => fail(504, 'Owner timeout.'), budget);
    upstream.setTimeout(budget, () => fail(504, 'Owner timeout.'));
    upstream.on('error', () => fail(502, 'Owner unavailable.'));
    upstream.on('response', incoming => {
      downstream = incoming;
      if (finished) { incoming.destroy(); return; }
      const responseHeaders = filteredHeaders(incoming.headers, false);
      if (route.path === '/api/ops/mqtt/stream') responseHeaders['x-accel-buffering'] = 'no';
      if (route.owner === 'asset' && typeof responseHeaders['x-accel-redirect'] === 'string') {
        // The asset owner delegates file bytes to the outer Nginx. Do not wait for
        // an advertised file body from its metadata-only upstream response.
        finished = true;
        cleanup();
        delete responseHeaders['content-encoding'];
        responseHeaders['content-length'] = '0';
        response.writeHead(incoming.statusCode || 200, responseHeaders);
        response.end();
        incoming.destroy();
        upstream.destroy();
        return;
      }
      response.writeHead(incoming.statusCode || 502, responseHeaders);
      if (route.path === '/api/ops/mqtt/stream') response.flushHeaders();
      incoming.on('error', () => fail(502, 'Owner response interrupted.'));
      incoming.on('aborted', () => fail(502, 'Owner response interrupted.'));
      incoming.on('end', () => { finished = true; cleanup(); });
      incoming.pipe(response);
    });
    const cancel = () => { finished = true; cleanup(); upstream.destroy(); downstream?.destroy(); };
    request.on('aborted', cancel);
    request.on('error', cancel);
    response.on('close', () => { if (!response.writableFinished) cancel(); });
    request.pipe(upstream);
  });
}
