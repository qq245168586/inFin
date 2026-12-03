import { timingSafeEqual } from 'node:crypto';
import { request as httpRequest, type IncomingMessage } from 'node:http';
import { request as httpsRequest } from 'node:https';
import { INTERNAL_AUTH_HEADER } from './contracts.js';

export class ServiceDependencyError extends Error {
  readonly code = 'SERVICE_DEPENDENCY_UNAVAILABLE';
  readonly status = 503;
  constructor() { super('Service dependency unavailable.'); }
}

/** Credentials are deployment secrets, never request-derived or defaulted. */
export function validateInternalToken(token: string): void {
  if (typeof token !== 'string' || token.length < 32 || token.length > 4096 ||
      /\s|change.?me|placeholder|replace.?me|example/i.test(token)) throw new Error('Invalid internal service credential');
}

export function requireInternalCredential(request: IncomingMessage, expected: string): boolean {
  validateInternalToken(expected);
  const supplied = request.headers[INTERNAL_AUTH_HEADER];
  if (typeof supplied !== 'string') return false;
  const a = Buffer.from(supplied); const b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
}

export interface InternalRpcOptions {
  origin: string;
  token: string;
  timeoutMs?: number;
  maxResponseBytes?: number;
  maxRequestBytes?: number;
}

function positive(value: number | undefined, fallback: number): number {
  const n = value ?? fallback;
  if (!Number.isSafeInteger(n) || n < 1 || n > 2_147_483_647) throw new Error('Invalid internal request bound');
  return n;
}

/** Bounded, non-retrying owner RPC. A failed mutation may already have committed. */
export class InternalRpcClient {
  private readonly origin: URL;
  private readonly token: string;
  private readonly timeoutMs: number;
  private readonly maxResponseBytes: number;
  private readonly maxRequestBytes: number;
  constructor(options: InternalRpcOptions) {
    validateInternalToken(options.token);
    const origin = new URL(options.origin);
    if (!/^https?:\/\/[^\s/?#\\]+\/?$/.test(options.origin) || origin.username || origin.password ||
        (origin.protocol !== 'https:' && !(origin.protocol === 'http:' && ['127.0.0.1', '[::1]'].includes(origin.hostname)))) {
      throw new Error('Internal services require a fixed HTTPS or numeric loopback origin');
    }
    this.origin = origin; this.token = options.token;
    this.timeoutMs = positive(options.timeoutMs, 10_000);
    this.maxResponseBytes = positive(options.maxResponseBytes, 16 * 1024 * 1024);
    this.maxRequestBytes = positive(options.maxRequestBytes, 2 * 1024 * 1024);
  }

  call<T>(path: string, input: unknown): Promise<T> {
    if (!/^\/internal\/[a-zA-Z0-9_-]+(?:\/[a-zA-Z0-9_-]+)*$/.test(path)) throw new Error('Invalid private RPC path');
    const encoded = JSON.stringify(input);
    if (encoded === undefined) throw new Error('Private RPC requires JSON input');
    const body = Buffer.from(encoded);
    if (body.length > this.maxRequestBytes) throw new Error('Private RPC request too large');
    return new Promise<T>((resolve, reject) => {
      let settled = false;
      const req = (this.origin.protocol === 'https:' ? httpsRequest : httpRequest)({
        protocol: this.origin.protocol, hostname: this.origin.hostname.replace(/^\[|\]$/g, ''),
        port: this.origin.port, method: 'POST', path,
        headers: { [INTERNAL_AUTH_HEADER]: this.token, 'content-type': 'application/json', 'content-length': body.length },
      });
      const fail = () => {
        if (settled) return;
        settled = true; clearTimeout(timer); req.destroy(); reject(new ServiceDependencyError());
      };
      const timer = setTimeout(fail, this.timeoutMs);
      req.on('error', fail);
      req.on('response', response => {
        if (response.statusCode !== 200) { response.destroy(); fail(); return; }
        let size = 0; const chunks: Buffer[] = [];
        response.on('data', (chunk: Buffer) => {
          size += chunk.length;
          if (size > this.maxResponseBytes) { response.destroy(); fail(); } else chunks.push(chunk);
        });
        response.on('error', fail); response.on('aborted', fail);
        response.on('end', () => {
          if (settled) return;
          try {
            const envelope = JSON.parse(Buffer.concat(chunks).toString('utf8'));
            if (!envelope || typeof envelope !== 'object' || Array.isArray(envelope) || !Object.hasOwn(envelope, 'data')) throw new Error();
            settled = true; clearTimeout(timer); resolve(envelope.data as T);
          } catch { fail(); }
        });
      });
      req.end(body);
    });
  }
}
