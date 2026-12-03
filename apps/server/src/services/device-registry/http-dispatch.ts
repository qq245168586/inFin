import type { IncomingMessage } from 'node:http';
import { readInternalJson, type OwnerHttpHandler } from '../service-runtime/host.js';
import type { DeviceJobDispatch, DeviceDispatchIdentity, DeviceDispatchSettlement } from './dispatch.js';

export const DEVICE_DISPATCH_RPC=Object.freeze({claim:'/internal/device/dispatch/claim',admit:'/internal/device/dispatch/admit',settle:'/internal/device/dispatch/settle'});
export function createDeviceDispatchHandler(dispatch:DeviceJobDispatch,authorizeInternal:(req:IncomingMessage)=>boolean|Promise<boolean>):OwnerHttpHandler {
  if(!dispatch || typeof authorizeInternal!=='function')throw new Error('Explicit dispatch authorization required');
  return async(req,res,url)=>{
    if(!(Object.values(DEVICE_DISPATCH_RPC) as string[]).includes(url.pathname))return false;
    const reply=(status:number,value:unknown)=>{res.writeHead(status,{'content-type':'application/json','cache-control':'no-store'});res.end(JSON.stringify(value));};
    try {
      if(await authorizeInternal(req)!==true){reply(403,{message:'Internal authorization required.'});return true;}
      if(req.method!=='POST'){res.setHeader('allow','POST');reply(405,{message:'POST required.'});return true;}
      const input=await readInternalJson(req);
      const data=url.pathname===DEVICE_DISPATCH_RPC.claim ? await dispatch.claim(input as unknown as {publisherId:string;leaseMs?:number})
        : url.pathname===DEVICE_DISPATCH_RPC.admit ? await dispatch.admit(input as unknown as DeviceDispatchIdentity)
        : await dispatch.settle(input as unknown as DeviceDispatchSettlement);
      reply(200,{data});
    } catch(error) {reply(error instanceof SyntaxError?400:503,{message:error instanceof SyntaxError?'Invalid dispatch request.':'Device dispatch unavailable.'});}
    finally {if(!req.destroyed)req.resume();}
    return true;
  };
}
