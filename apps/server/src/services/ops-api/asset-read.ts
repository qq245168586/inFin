import type { IncomingMessage } from 'node:http';
import type { AssetRegistryApplication } from '../asset-registry/application.js';
import { readInternalJson, type OwnerHttpHandler } from '../service-runtime/host.js';

/** Asset owner installs this beside its existing internal routes; no public upload bypass. */
export function createOpsAssetReadHandler(app: Pick<AssetRegistryApplication, 'listAppPackages' | 'config'>,
  authorizeInternal: (request: IncomingMessage) => boolean | Promise<boolean>): OwnerHttpHandler {
  if (typeof authorizeInternal !== 'function') throw new Error('Explicit asset ops authorization required');
  return async (request, response, url) => {
    if (url.pathname !== '/internal/asset/ops/packages') return false;
    const reply = (status: number, body: unknown) => { response.writeHead(status, { 'content-type': 'application/json', 'cache-control': 'no-store' }); response.end(JSON.stringify(body)); };
    if (!await authorizeInternal(request)) { reply(403, { message: 'Internal authentication required.' }); return true; }
    if (request.method !== 'POST') { response.setHeader('allow', 'POST'); reply(405, { message: 'Method not allowed.' }); return true; }
    const input = await readInternalJson(request);
    if (input.platform !== 'tv' || !Number.isSafeInteger(input.limit) || Number(input.limit) < 1 || Number(input.limit) > 8 || Object.keys(input).some(key => !['platform', 'limit'].includes(key))) throw new SyntaxError('Invalid package selector');
    reply(200, { data: { items: (await app.listAppPackages('tv')).slice(0, Number(input.limit)), mediaStorage: app.config.oss ? 'oss' : 'local' } });
    return true;
  };
}
