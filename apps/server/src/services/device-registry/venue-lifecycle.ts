import { createHash } from 'node:crypto';
import type { IncomingMessage } from 'node:http';
import { readInternalJson, type OwnerHttpHandler } from '../service-runtime/host.js';
import { record } from './model.js';
import { history, writeDevice } from './repository.js';
import { DeviceRegistryError, type DeviceUnitOfWork } from './ports.js';

export const DEVICE_PLATFORM_LIFECYCLE_PATH='/internal/device/platform-lifecycle';
export interface DeviceVenueLifecycleEvent {
  eventId:string;revision:string;kind:'venue.created'|'venue.updated'|'venue.deleted';
  venueId:string;name:string;accountNamespace:string;previousAccountNamespace:string;
}
const keys=['eventId','revision','kind','venueId','name','accountNamespace','previousAccountNamespace'] as const;
function parse(input:Record<string,unknown>):DeviceVenueLifecycleEvent {
  if(Object.keys(input).some(key=>!keys.includes(key as typeof keys[number])) || keys.some(key=>typeof input[key]!=='string'))throw new SyntaxError('Invalid lifecycle event');
  const event=Object.fromEntries(keys.map(key=>[key,input[key]])) as unknown as DeviceVenueLifecycleEvent;
  if(!/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i.test(event.eventId) || !/^[1-9]\d{0,18}$/.test(event.revision) ||
    BigInt(event.revision)>9223372036854775807n || !['venue.created','venue.updated','venue.deleted'].includes(event.kind) ||
    !event.venueId.trim() || event.venueId!==event.venueId.trim() || event.venueId.length>191 || !event.name.trim())throw new SyntaxError('Invalid lifecycle identity');
  for(const ns of [event.accountNamespace,event.previousAccountNamespace])if(ns!==ns.trim().toLowerCase() || ns.length>191 || /[\s+#/\0]/.test(ns))throw new SyntaxError('Invalid venue namespace');
  if(!event.accountNamespace || (event.kind==='venue.created' ? event.previousAccountNamespace!=='' : !event.previousAccountNamespace) ||
    (event.kind==='venue.deleted' && event.accountNamespace!==event.previousAccountNamespace))throw new SyntaxError('Invalid namespace transition');
  return event;
}

/** Ordered, idempotent snapshot consumer. No platform callback or inferred data. */
export class DeviceVenueLifecycle {
  constructor(private readonly uow:DeviceUnitOfWork) {if(!uow?.transaction)throw new Error('Device lifecycle requires SQL');}
  async apply(input:Record<string,unknown>):Promise<{eventId:string;revision:string;status:'applied'}> {
    const event=parse(input),hash=createHash('sha256').update(JSON.stringify(event)).digest('hex');
    const applied={eventId:event.eventId,revision:event.revision,status:'applied' as const};
    return this.uow.transaction(async tx=>{
      // Shared registry/dispatch writers take the read side before device locks.
      // Exclusive lifecycle admission also fences brand-new registrations during
      // the namespace scan, without a remote call or a cross-database transaction.
      await tx.query("SELECT pg_advisory_xact_lock(hashtextextended('device:venue-lifecycle',0))");
      const receipt=(await tx.query('SELECT payload_hash FROM device_venue_lifecycle_receipts WHERE event_id=$1',[event.eventId])).rows[0];
      if(receipt){if(receipt.payload_hash!==hash)throw new DeviceRegistryError('LIFECYCLE_EVENT_CONFLICT',409);return applied;}
      const current=(await tx.query('SELECT * FROM device_venue_lifecycle_state WHERE venue_id=$1 FOR UPDATE',[event.venueId])).rows[0];
      if(BigInt(event.revision)!==(current ? BigInt(current.revision)+1n : 1n) ||
        (current && (current.deleted || event.kind==='venue.created' || event.previousAccountNamespace!==current.account_namespace))) {
        throw new DeviceRegistryError('LIFECYCLE_ORDER_CONFLICT',409);
      }
      const detach=event.kind==='venue.deleted' || (event.kind==='venue.updated' && event.previousAccountNamespace!==event.accountNamespace);
      if(detach){
        const ns=event.previousAccountNamespace;
        const gated=await tx.query(`SELECT 1 FROM device_job_dispatch d JOIN device_jobs j ON j.id=d.job_id
          JOIN device_screens s ON s.id=j.screen_id WHERE d.state IN ('in_flight','unknown')
          AND (j.account_namespace=$1 OR s.account_namespace=$1 OR (s.account_namespace='' AND s.previous_account_namespace=$1)) LIMIT 1`,[ns]);
        if(gated.rows.length)throw new DeviceRegistryError('LIFECYCLE_DISPATCH_BLOCKED',503);
        const screens=(await tx.query(`SELECT * FROM device_screens WHERE account_namespace=$1 OR
          (account_namespace='' AND previous_account_namespace=$1) ORDER BY id FOR UPDATE`,[ns])).rows;
        const now=new Date().toISOString();
        for(const row of screens){
          const before=record(row);
          const next=await writeDevice(tx,{...before,accountNamespace:'',screenNumber:0,previousAccountNamespace:'',previousScreenNumber:0,
            boundAt:'',unboundAt:now,playbackState:'IDLE',activeScheduleId:'',previewMode:false,playbackSessionId:'',bundleChecksum:'',playbackElapsedMs:0,
            revision:String(BigInt(before.revision)+1n)});
          await tx.query('UPDATE device_pair_credentials SET revoked=true WHERE screen_id=$1',[before.id]);
          await tx.query("UPDATE device_jobs SET status='cancelled' WHERE screen_id=$1 AND status='pending'",[before.id]);
          await history(tx,before,next,event.kind==='venue.deleted'?'venue-deleted':'venue-namespace-changed',now);
        }
        await tx.query("UPDATE device_jobs SET status='cancelled' WHERE account_namespace=$1 AND status='pending'",[ns]);
        await tx.query(`UPDATE device_job_dispatch d SET state='cancelled',last_error='venue-lifecycle'
          FROM device_jobs j WHERE j.id=d.job_id AND j.status='cancelled' AND d.state IN ('pending','claimed')
          AND (j.account_namespace=$1 OR j.screen_id=ANY($2::bigint[]))`,[ns,screens.map(row=>row.id)]);
      }
      await tx.query(`INSERT INTO device_venue_lifecycle_state(venue_id,revision,event_id,account_namespace,deleted)
        VALUES($1,$2,$3,$4,$5) ON CONFLICT(venue_id) DO UPDATE SET revision=EXCLUDED.revision,event_id=EXCLUDED.event_id,
        account_namespace=EXCLUDED.account_namespace,deleted=EXCLUDED.deleted`,[event.venueId,event.revision,event.eventId,event.accountNamespace,event.kind==='venue.deleted']);
      await tx.query('INSERT INTO device_venue_lifecycle_receipts(event_id,venue_id,revision,payload_hash) VALUES($1,$2,$3,$4)',
        [event.eventId,event.venueId,event.revision,hash]);
      return applied;
    });
  }
}

export function createDeviceVenueLifecycleHandler(service:DeviceVenueLifecycle,authorizeInternal:(req:IncomingMessage)=>boolean|Promise<boolean>):OwnerHttpHandler {
  if(typeof authorizeInternal!=='function')throw new Error('Explicit lifecycle authorization required');
  return async(req,res,url)=>{
    if(url.pathname!==DEVICE_PLATFORM_LIFECYCLE_PATH)return false;
    const reply=(status:number,data:unknown)=>{res.writeHead(status,{'content-type':'application/json','cache-control':'no-store'});res.end(JSON.stringify(data));};
    try {
      if(await authorizeInternal(req)!==true){reply(403,{message:'Internal credential required.'});return true;}
      if(req.method!=='POST'){res.setHeader('allow','POST');reply(405,{message:'POST required.'});return true;}
      reply(200,{data:await service.apply(await readInternalJson(req))});
    }catch(error){reply(error instanceof SyntaxError?400:error instanceof DeviceRegistryError?error.status:503,{message:'Device lifecycle not applied.'});}
    finally{if(!req.destroyed)req.resume();}
    return true;
  };
}
