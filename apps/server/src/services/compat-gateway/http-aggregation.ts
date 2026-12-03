import { request as httpRequest } from 'node:http';
import { request as httpsRequest } from 'node:https';
import { parseGatewayOrigin } from './config.js';
import { AggregationDependencyError, type GatewayAggregationPort, type AggregationResponse } from './aggregation.js';

/** The course owner authenticates and composes metadata; the gateway owns only transport. */
export function createOwnerAggregation(origin: string, maxBytes = 16 * 1024 * 1024): GatewayAggregationPort {
  const upstream = parseGatewayOrigin(origin);
  if (!Number.isSafeInteger(maxBytes) || maxBytes < 1) throw new Error('Invalid aggregation response bound');
  return { execute(input) {
    const path = input.target.split('?')[0];
    if (path !== (input.endpoint === 'metadata' ? '/api/meta' : '/api/editor/bootstrap')) return Promise.reject(new AggregationDependencyError());
    return new Promise<AggregationResponse>((resolve, reject) => {
      let settled = false;
      const req = (upstream.protocol === 'https:' ? httpsRequest : httpRequest)({
        protocol: upstream.protocol, hostname: upstream.hostname.replace(/^\[|\]$/g, ''), port: upstream.port,
        method: 'GET', path: input.target, headers: { ...input.headers, 'accept-encoding': 'identity' },
      });
      const cleanup = () => input.signal.removeEventListener('abort', fail);
      const fail = () => { if (settled) return; settled = true; cleanup(); req.destroy(); reject(new AggregationDependencyError()); };
      input.signal.addEventListener('abort', fail, { once: true });
      req.on('error', fail);
      req.on('response', response => {
        if (!response.statusCode || response.statusCode < 200 || response.statusCode >= 500 ||
            (response.statusCode >= 300 && response.statusCode < 400) ||
            (response.headers['content-encoding'] && response.headers['content-encoding'] !== 'identity')) {
          response.destroy(); fail(); return;
        }
        let bytes = 0; const chunks: Buffer[] = [];
        response.on('error', fail); response.on('aborted', fail);
        response.on('data', (chunk: Buffer) => {
          bytes += chunk.length;
          if (bytes > maxBytes) { response.destroy(); fail(); } else chunks.push(chunk);
        });
        response.on('end', () => {
          if (settled) return;
          try {
            const body = JSON.parse(Buffer.concat(chunks).toString('utf8'));
            settled = true; cleanup(); resolve({ status: response.statusCode!, headers: response.headers, body });
          } catch { fail(); }
        });
      });
      if (input.signal.aborted) fail(); else req.end();
    });
  } };
}
