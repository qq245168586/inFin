import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { randomUUID } from 'node:crypto';
import { requireInternalCredential, validateInternalToken } from './internal.js';

export type OwnerHttpHandler = (request: IncomingMessage, response: ServerResponse, url: URL) => Promise<boolean>;
export interface OwnerRequestLog {
  service: string; requestId: string; method: string; pathname: string; status: number; durationMs: number;
}
export interface OwnerHostOptions {
  name: string;
  publicOrigin: string;
  internalToken: string;
  handlers: readonly OwnerHttpHandler[];
  readiness: () => Promise<void>;
  observe?: (event: OwnerRequestLog) => void;
}

function reply(response: ServerResponse, status: number, body: unknown) {
  if (response.destroyed) return;
  if (response.headersSent) { response.destroy(); return; }
  response.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
  response.end(JSON.stringify(body));
}

/** Hosts independently listenable owners; errors never clear a client session. */
export function createOwnerServer(options: OwnerHostOptions) {
  validateInternalToken(options.internalToken);
  const publicOrigin = new URL(options.publicOrigin);
  if (!['http:', 'https:'].includes(publicOrigin.protocol) || publicOrigin.username || publicOrigin.password ||
      publicOrigin.pathname !== '/' || publicOrigin.search || publicOrigin.hash) throw new Error('Invalid public owner origin');
  const handlers = [...options.handlers];
  return createServer({ requestTimeout: 300_000, headersTimeout: 15_000, maxHeaderSize: 16 * 1024 }, (request, response) => {
    const started = performance.now();
    const requestId = randomUUID();
    const raw = request.url || '';
    // Paths only, never query strings, credentials, bodies or raw exception text.
    let pathname = '/invalid';
    response.setHeader('x-request-id', requestId);
    response.once('finish', () => {
      try { options.observe?.({ service: options.name, requestId, method: request.method || '', pathname,
        status: response.statusCode, durationMs: Math.round(performance.now() - started) }); } catch { /* Logging cannot fail a request. */ }
    });
    void (async () => {
      if (!raw.startsWith('/') || raw.startsWith('//') || /[\\#\x00-\x20\x7f]/.test(raw)) {
        reply(response, 400, { message: 'Invalid path.' }); return;
      }
      const url = new URL(raw, publicOrigin);
      const decoded = decodeURIComponent(raw.split('?')[0]);
      if (/[\\?#\x00-\x20\x7f]/.test(decoded) || /%2f|%5c/i.test(raw.split('?')[0]) ||
          decoded.split('/').some(part => part === '.' || part === '..')) {
        reply(response, 400, { message: 'Invalid path.' }); return;
      }
      pathname = url.pathname;
      if (pathname.startsWith('/internal/')) {
        if (!requireInternalCredential(request, options.internalToken)) {
          reply(response, 403, { message: 'Internal authentication required.' }); return;
        }
        if (request.method === 'POST' && pathname === '/internal/health') {
          await options.readiness(); reply(response, 200, { data: { ok: true, service: options.name, backend: 'postgresql' } }); return;
        }
      }
      for (const handler of handlers) if (await handler(request, response, url)) return;
      reply(response, 404, { message: 'Route not found.' });
    })().catch(error => {
      reply(response, error instanceof SyntaxError || error instanceof URIError ? 400 : 503,
        { message: error instanceof SyntaxError || error instanceof URIError ? 'Invalid request.' : 'Service temporarily unavailable.' });
    }).finally(() => { if (!request.readableEnded && response.writableEnded) request.resume(); });
  });
}

/** Internal JSON routes have a smaller bound than streamed public media uploads. */
export async function readInternalJson(request: IncomingMessage, maxBytes = 2 * 1024 * 1024): Promise<Record<string, unknown>> {
  if (!Number.isSafeInteger(maxBytes) || maxBytes < 1) throw new Error('Invalid JSON byte limit');
  let size = 0; const chunks: Buffer[] = [];
  for await (const part of request) {
    const chunk = Buffer.isBuffer(part) ? part : Buffer.from(part);
    size += chunk.length;
    if (size > maxBytes) throw new SyntaxError('Private request too large');
    chunks.push(chunk);
  }
  const value = JSON.parse(Buffer.concat(chunks).toString('utf8'));
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new SyntaxError('Private request requires an object');
  return value;
}
