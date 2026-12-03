import type { IncomingMessage, ServerResponse } from 'node:http';
import { readInternalJson, type OwnerHttpHandler } from '../service-runtime/host.js';
import type { PostgresDeviceRegistry } from './service.js';
import { DeviceRegistryError, type DevicePayload } from './ports.js';

export const DEVICE_RPC = Object.freeze({
  resolveNamespace:'/internal/device/resolve-namespace', lookup:'/internal/device/lookup',
  screens:'/internal/device/screens', diagnosticAuth:'/internal/device/diagnostics/authenticate',
});
export type DeviceInternalRegistry = Pick<PostgresDeviceRegistry,'resolveTvRequestNamespace' | 'lookupTvScreenForRequest' |
  'lookupTvScreens' | 'authenticateInternalTvDiagnosticUpload'>;
function json(response: ServerResponse, status: number, data: unknown) {
  response.writeHead(status,{'content-type':'application/json; charset=utf-8','cache-control':'no-store'});
  response.end(JSON.stringify(data));
}
function selector(input: Record<string,unknown>): DevicePayload {
  for(const key of ['accountNamespace','deviceId']) if(input[key] !== undefined && typeof input[key] !== 'string') throw new SyntaxError('Invalid device selector');
  if(input.screenNumber !== undefined && !['string','number'].includes(typeof input.screenNumber)) throw new SyntaxError('Invalid physical screen');
  const screen = Number(input.screenNumber || 0);
  if(!Number.isInteger(screen) || screen < 0 || screen > 5) throw new SyntaxError('Invalid physical screen');
  return {accountNamespace:input.accountNamespace || '',deviceId:input.deviceId || '',screenNumber:screen};
}
/** The trusted principal must be granted lookup only by the registry permission
 * adapter. It cannot bypass public mutation authorization. */
export function createDeviceInternalHandler(registry: DeviceInternalRegistry,
  authorizeInternal: (req: IncomingMessage) => boolean | Promise<boolean>, trustedServicePrincipal: unknown): OwnerHttpHandler {
  if(typeof authorizeInternal !== 'function' || trustedServicePrincipal == null || !registry?.resolveTvRequestNamespace) throw new Error('Explicit device internal authorization and principal required');
  return async (req,res,url) => {
    if(!(Object.values(DEVICE_RPC) as string[]).includes(url.pathname)) return false;
    try {
      if(await authorizeInternal(req) !== true) { json(res,403,{code:'FORBIDDEN',message:'Internal credential required.'}); return true; }
      const readAlias = req.method === 'GET' && (url.pathname === DEVICE_RPC.lookup || url.pathname === DEVICE_RPC.screens);
      if(req.method !== 'POST' && !readAlias) { res.setHeader('Allow','POST'); json(res,405,{code:'METHOD_NOT_ALLOWED'}); return true; }
      const input = readAlias ? Object.fromEntries(url.searchParams) : await readInternalJson(req);
      let data: unknown;
      if(url.pathname === DEVICE_RPC.resolveNamespace) data = await registry.resolveTvRequestNamespace(trustedServicePrincipal,selector(input));
      else if(url.pathname === DEVICE_RPC.lookup) data = await registry.lookupTvScreenForRequest(trustedServicePrincipal,selector(input));
      else if(url.pathname === DEVICE_RPC.screens) data = await registry.lookupTvScreens(trustedServicePrincipal,String(selector(input).accountNamespace));
      else {
        if(!input.headers || typeof input.headers !== 'object' || Array.isArray(input.headers)) throw new SyntaxError('Invalid diagnostic headers');
        try { data = await registry.authenticateInternalTvDiagnosticUpload(trustedServicePrincipal,input.headers as Record<string,string|string[]|undefined>); }
        catch(error) {
          if(error instanceof DeviceRegistryError && ['DEVICE_IDENTITY_MISMATCH','DEVICE_CREDENTIAL_REJECTED'].includes(error.code)) data = null;
          else throw error;
        }
      }
      json(res,200,{data});
    } catch(error) {
      const status = error instanceof SyntaxError ? 400 : error instanceof DeviceRegistryError ? error.status : 503;
      json(res,status,{code:status===400?'INVALID_REQUEST':status===403?'FORBIDDEN':'DEVICE_UNAVAILABLE',message:status===400?'Invalid request.':'Device dependency unavailable.'});
    } finally { if(!req.destroyed) req.resume(); }
    return true;
  };
}
