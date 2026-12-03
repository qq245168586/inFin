import { createServer, type Server } from 'node:http';
import { afterEach, describe, expect, it } from 'vitest';
import { InternalRpcClient, requireInternalCredential, validateInternalToken } from '../src/services/service-runtime/internal.js';
import { INTERNAL_AUTH_HEADER } from '../src/services/service-runtime/contracts.js';

const secret = 'isolated-runtime-test-secret-1234567890';
const servers: Server[] = [];
async function serve(handler: Parameters<typeof createServer>[0]) {
  const server = createServer(handler as any); servers.push(server);
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  return `http://127.0.0.1:${(server.address() as any).port}`;
}
afterEach(async () => {
  for (const server of servers.splice(0)) {
    server.closeAllConnections();
    await new Promise<void>(resolve => server.close(() => resolve()));
  }
});

describe('private owner transport', () => {
  it('rejects missing, placeholder and unequal credentials without throwing on malformed headers', () => {
    for (const token of ['', 'short', 'change-me-change-me-change-me-change-me']) expect(() => validateInternalToken(token)).toThrow();
    expect(requireInternalCredential({ headers: {} } as any, secret)).toBe(false);
    expect(requireInternalCredential({ headers: { [INTERNAL_AUTH_HEADER]: [secret] } } as any, secret)).toBe(false);
    expect(requireInternalCredential({ headers: { [INTERNAL_AUTH_HEADER]: secret + 'x' } } as any, secret)).toBe(false);
    expect(requireInternalCredential({ headers: { [INTERNAL_AUTH_HEADER]: secret } } as any, secret)).toBe(true);
  });

  it('accepts only fixed origins and private paths', () => {
    for (const origin of ['http://remote.example', 'http://localhost', 'http://user:pass@127.0.0.1', 'https://host/path', 'https://host/?query=1']) {
      expect(() => new InternalRpcClient({ origin, token: secret })).toThrow();
    }
    const client = new InternalRpcClient({ origin: 'http://127.0.0.1', token: secret });
    for (const path of ['/api/meta', '//evil/internal/a', '/internal/../api', '/internal/a?x=1', '/internal/%2e%2e/api']) {
      expect(() => client.call(path, {})).toThrow();
    }
  });

  it('authenticates POST JSON, preserves null and does not rewrite body fields', async () => {
    const origin = await serve(async (req, res) => {
      expect(req.method).toBe('POST');
      expect(requireInternalCredential(req, secret)).toBe(true);
      const chunks = []; for await (const chunk of req) chunks.push(chunk);
      expect(JSON.parse(Buffer.concat(chunks).toString())).toEqual({ id: 4 });
      res.setHeader('content-type', 'application/json'); res.end(JSON.stringify({ data: null }));
    });
    const client = new InternalRpcClient({ origin, token: secret });
    await expect(client.call('/internal/test/read', { id: 4 })).resolves.toBe(null);
  });

  it('never retries or follows redirects and redacts dependency errors', async () => {
    let calls = 0;
    const origin = await serve((_req, res) => { calls++; res.writeHead(503); res.end(secret); });
    const client = new InternalRpcClient({ origin, token: secret });
    await expect(client.call('/internal/test/write', {})).rejects.toMatchObject({ code: 'SERVICE_DEPENDENCY_UNAVAILABLE' });
    expect(calls).toBe(1);
    const redirect = await serve((_req, res) => { res.writeHead(302, { location: origin }); res.end(); });
    await expect(new InternalRpcClient({ origin: redirect, token: secret }).call('/internal/test/read', {})).rejects.toThrow('Service dependency unavailable');
    expect(calls).toBe(1);
  });

  it('bounds response bytes and total time, validates the RPC envelope', async () => {
    const oversized = await serve((_req, res) => res.end(JSON.stringify({ data: 'x'.repeat(1024) })));
    await expect(new InternalRpcClient({ origin: oversized, token: secret, maxResponseBytes: 64 }).call('/internal/test/read', {})).rejects.toThrow();
    const invalid = await serve((_req, res) => res.end('{"ok":true}'));
    await expect(new InternalRpcClient({ origin: invalid, token: secret }).call('/internal/test/read', {})).rejects.toThrow();
    const stalled = await serve((_req, _res) => {});
    await expect(new InternalRpcClient({ origin: stalled, token: secret, timeoutMs: 30 }).call('/internal/test/read', {})).rejects.toThrow();
  });
});
