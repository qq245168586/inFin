import type { IncomingMessage, ServerResponse } from 'node:http';
import { readInternalJson, type OwnerHttpHandler } from '../service-runtime/host.js';
import type { AssetRegistryApplication } from './application.js';

export const ASSET_RPC = Object.freeze({ mediaByUrls: '/internal/asset/media-by-urls', package: '/internal/asset/package' });

function privateJson(response: ServerResponse, status: number, body: unknown) {
  response.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  response.end(JSON.stringify(body));
}

export function createAssetInternalHandler(app: Pick<AssetRegistryApplication, 'getMediaByUrls' | 'getAppPackageById'>,
  authorizeInternal: (request: IncomingMessage) => boolean | Promise<boolean>): OwnerHttpHandler {
  if (typeof authorizeInternal !== 'function') throw new Error('Explicit internal authorization required');
  return async (request, response, url) => {
    if (url.pathname !== ASSET_RPC.mediaByUrls && url.pathname !== ASSET_RPC.package) return false;
    try {
      // Credential checks precede body parsing and any SQL/file operations.
      if (!await authorizeInternal(request)) {
        request.resume(); privateJson(response, 403, { code: 'FORBIDDEN', message: 'Internal credential required.' }); return true;
      }
      if (request.method !== 'POST') {
        response.setHeader('Allow', 'POST'); privateJson(response, 405, { code: 'METHOD_NOT_ALLOWED' }); return true;
      }
      const input = await readInternalJson(request);
      if (url.pathname === ASSET_RPC.mediaByUrls) {
        if (!Array.isArray(input.urls) || input.urls.length > 4096
          || input.urls.some(value => typeof value !== 'string' || !value.length || value.length > 8192)) throw new SyntaxError('Invalid media URLs');
        privateJson(response, 200, { data: await app.getMediaByUrls(input.urls as string[]) });
      } else {
        if (!['string', 'number'].includes(typeof input.id) || !Number.isSafeInteger(Number(input.id)) || Number(input.id) <= 0) throw new SyntaxError('Invalid package id');
        privateJson(response, 200, { data: await app.getAppPackageById(Number(input.id)) });
      }
    } catch (error) {
      request.resume();
      privateJson(response, error instanceof SyntaxError ? 400 : 503,
        { code: error instanceof SyntaxError ? 'INVALID_REQUEST' : 'ASSET_REGISTRY_UNAVAILABLE',
          message: error instanceof SyntaxError ? 'Invalid request.' : 'Asset dependency unavailable.' });
    }
    return true;
  };
}
