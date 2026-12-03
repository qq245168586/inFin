import type { IncomingMessage, ServerResponse } from 'node:http';
import { authenticateOwnerRequest, isSuperAdminActor, type IdentityPort } from '../service-runtime/identity.js';
import { browserCookie } from '../../interfaces/http/browser-session-auth.js';
import { isBrowserClient } from '../../domain/browser-session.js';
import { sendJson } from '../../utils/http.js';
import { DiagnosticError } from '../tv-diagnostic-schema.js';
import type { OwnerHttpHandler } from '../service-runtime/host.js';
import type { OpsDiagnosticPort, OpsEventPort, OpsReadPorts } from './ports.js';
import { opsFilter, OpsQueryError, sanitizeOpsValue } from './safety.js';
import { summarizeOpsEvents, summarizeOpsScreens } from './summary.js';

export interface OpsHttpOptions {
  identity: IdentityPort; events: OpsEventPort; diagnostics: OpsDiagnosticPort; reads: OpsReadPorts;
  now?: () => number; heartbeatMs?: number; maxStreams?: number;
}
const paths = new Set(['/api/ops/overview', '/api/ops/mqtt/events', '/api/ops/tv-diagnostics', '/api/ops/mqtt/stream']);

/** Owns only the four ops reads. Stream disposal is also invoked by owner shutdown. */
export function createOpsHttpHandler(options: OpsHttpOptions): { handler: OwnerHttpHandler; close(): void } {
  if (!options.identity || !options.events || !options.diagnostics || !options.reads) throw new Error('Explicit ops ports required');
  const now = options.now || Date.now;
  const interval = options.heartbeatMs ?? 15_000;
  const maxStreams = options.maxStreams ?? 128;
  if (!Number.isSafeInteger(interval) || interval < 10 || !Number.isSafeInteger(maxStreams) || maxStreams < 1) throw new Error('Invalid stream bounds');
  const streams = new Set<() => void>();
  let closed = false;
  const handler: OwnerHttpHandler = async (request, response, url) => {
    if (request.method !== 'GET' || !paths.has(url.pathname)) return false;
    if (closed) throw new Error('Ops owner closed');
    const stream = url.pathname.endsWith('/stream');
    const auth = await authenticateOwnerRequest(request, response, url, options.identity, 'optional');
    if (auth.handled === true) return true;
    let user = auth.user;
    let bearer = String(request.headers.authorization || '').startsWith('Bearer ') ? String(request.headers.authorization).slice(7).trim() : '';
    const selected = request.headers['x-infini-client'] || (stream ? url.searchParams.get('browserClient') : '');
    // Browser authentication above is authoritative. Never rescue an expired cookie with a query token.
    if (!user && stream && !selected && url.searchParams.get('accessToken') &&
        (!url.searchParams.get('tokenType') || url.searchParams.get('tokenType')!.trim().toLowerCase() === 'bearer')) {
      bearer = url.searchParams.get('accessToken')!.trim();
      user = await options.identity.resolveBearer(bearer);
    }
    if (!user || !isSuperAdminActor(user)) {
      const message = !user ? '登录已失效，请重新登录。' : '当前账号没有管理权限。';
      sendJson(response, 403, { code: 403, message, msg: message }); return true;
    }
    response.setHeader('cache-control', 'no-store');
    try {
      if (url.pathname.endsWith('/tv-diagnostics')) {
        const query = Object.fromEntries(['source', 'namespace', 'deviceId', 'date', 'screenNumber', 'type', 'code', 'limit'].map(key => [key, url.searchParams.get(key) || (key === 'limit' ? '200' : '')]));
        sendJson(response, 200, { data: sanitizeOpsValue(await options.diagnostics.query(query)) });
        return true;
      }
      const filter = opsFilter(url);
      if (stream) {
        await options.events.readiness();
        if (streams.size >= maxStreams) { sendJson(response, 429, { message: 'Too many ops streams.' }); return true; }
        let opened = false, disposed = false, checking = false;
        let unsubscribe: (() => void) | undefined;
        let timer: ReturnType<typeof setInterval> | undefined;
        const dispose = () => {
          if (disposed) return;
          disposed = true; if (timer) clearInterval(timer);
          try { unsubscribe?.(); } catch { /* Disposal must also work after a failed event source. */ } finally {
            streams.delete(dispose); response.off('close', dispose); response.off('error', dispose); request.off('aborted', dispose);
            response.destroy();
          }
        };
        const write = (frame: string) => {
          if (disposed || response.destroyed) return;
          try { if (Buffer.byteLength(frame) > 128 * 1024 || !response.write(frame)) dispose(); } catch { dispose(); }
        };
        try {
          unsubscribe = options.events.subscribe(event => {
            if (!opened || disposed) return;
            if (filter.namespace && String(event.namespace || '').toLowerCase() !== filter.namespace.toLowerCase()) return;
            if (filter.deviceId && String(event.deviceId || '').toUpperCase() !== filter.deviceId.toUpperCase()) return;
            if (filter.topic && !String(event.topic || '').includes(filter.topic)) return;
            if (filter.type && !String(event.type || '').includes(filter.type)) return;
            write(`data: ${JSON.stringify(sanitizeOpsValue(event))}\n\n`);
          });
          response.writeHead(200, { 'Content-Type': 'text/event-stream; charset=utf-8', 'Cache-Control': 'no-cache, no-store, must-revalidate',
            Connection: 'keep-alive', 'X-Accel-Buffering': 'no', 'Access-Control-Allow-Origin': '*' });
          opened = true; streams.add(dispose);
          response.once('close', dispose); response.once('error', dispose); request.once('aborted', dispose);
          write(`event: ready\ndata: ${JSON.stringify({ ok: true, now: now() })}\n\n`);
          if (disposed) return true;
          timer = setInterval(() => {
            if (checking || disposed) return;
            checking = true;
            void (async () => {
              await options.events.readiness();
              let token = bearer;
              if (isBrowserClient(selected)) {
                const resolved = await options.identity.resolve(selected, browserCookie(request, selected), false);
                if ('error' in resolved) { dispose(); return; }
                const expected = String(request.headers['x-infini-session'] || '');
                if (expected && expected !== resolved.data.access_token) { dispose(); return; }
                token = resolved.accessToken;
              }
              const actor = await options.identity.resolveBearer(token, isBrowserClient(selected) ? selected : undefined);
              if (!isSuperAdminActor(actor) || actor?.id !== user?.id) { dispose(); return; }
              write(': keepalive\n\n');
            })().catch(dispose).finally(() => { checking = false; });
          }, interval);
          timer.unref();
        } catch (error) {
          if (!opened) { unsubscribe?.(); throw error; }
          dispose();
        }
        return true;
      }
      const items = await options.events.read({ ...filter, limit: url.pathname.endsWith('/overview') ? '500' : filter.limit });
      if (url.pathname.endsWith('/events')) { sendJson(response, 200, { data: { items: sanitizeOpsValue(items) } }); return true; }
      const { limit: _limit, ...filters } = filter;
      const screenPayload = filter.namespace ? await options.reads.readScreens(filter.namespace) : { generatedAt: new Date(now()).toISOString(), screens: [] };
      const tv = (await options.reads.readTvPackages()).slice(0, 8);
      const server = await options.reads.readServerStatus();
      sendJson(response, 200, { data: sanitizeOpsValue({ generatedAt: new Date(now()).toISOString(), filters, server,
        mqtt: summarizeOpsEvents(items), screens: { generatedAt: screenPayload.generatedAt, requiresNamespace: !filter.namespace,
          summary: summarizeOpsScreens(screenPayload.screens), items: screenPayload.screens.filter(item => String(item?.deviceId || '').trim()) }, appPackages: { tv } }) });
    } catch (error) {
      if (error instanceof DiagnosticError) sendJson(response, error.status, { code: error.code, message: error.message });
      else if (error instanceof OpsQueryError) sendJson(response, 400, { message: error.message });
      else throw error;
    }
    return true;
  };
  return { handler, close() { closed = true; for (const dispose of [...streams]) dispose(); } };
}
