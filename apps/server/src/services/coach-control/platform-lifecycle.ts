import { createHash, randomUUID } from "node:crypto";
import type { IncomingMessage } from "node:http";
import { readInternalJson, type OwnerHttpHandler } from "../service-runtime/host.js";
import { enqueue } from "../outbox/index.js";
import { PostgresOutboxTransaction } from "../outbox/postgres.js";
import type { CoachUnitOfWork } from "./types.js";
import { active, transition } from "./model.js";
import { readSession, saveSession } from "./storage.js";
import { queueReferenceRelease } from "./references.js";

export const COACH_PLATFORM_LIFECYCLE_PATH="/internal/coach/platform-lifecycle";
export interface CoachPlatformEvent {
  eventId:string;revision:string;kind:"venue.created"|"venue.updated"|"venue.deleted";
  venueId:string;name:string;accountNamespace:string;previousAccountNamespace:string;
}
class LifecycleIssue extends Error {
  constructor(readonly status:409|503,readonly code:string){super(code);}
}
const conflict=():never=>{throw new LifecycleIssue(409,"COACH_LIFECYCLE_CONFLICT");};
const pending=():never=>{throw new LifecycleIssue(503,"COACH_LIFECYCLE_PENDING");};
function eventFrom(input:unknown):CoachPlatformEvent {
  if(!input||typeof input!=="object"||Array.isArray(input))throw new SyntaxError("Invalid lifecycle event");
  const v=input as Record<string,unknown>;
  const keys=["eventId","revision","kind","venueId","name","accountNamespace","previousAccountNamespace"];
  if(Object.keys(v).length!==keys.length||!keys.every(key=>typeof v[key]==="string")
    ||!/^([a-f0-9]{8}-)([a-f0-9]{4}-){3}[a-f0-9]{12}$/i.test(String(v.eventId))
    ||!/^[1-9]\d{0,18}$/.test(String(v.revision))||BigInt(String(v.revision))>9223372036854775807n
    ||!["venue.created","venue.updated","venue.deleted"].includes(String(v.kind))
    ||!String(v.venueId).trim()||String(v.venueId)!==String(v.venueId).trim()||String(v.venueId).length>191||!String(v.name).trim()
    ||!v.accountNamespace||[v.accountNamespace,v.previousAccountNamespace].some(ns=>String(ns).length>191||String(ns)!==String(ns).trim().toLowerCase()||/[\s+#/\0]/.test(String(ns))))throw new SyntaxError("Invalid lifecycle event");
  if((v.kind==="venue.created"?v.previousAccountNamespace!=="":!v.previousAccountNamespace)
    ||(v.kind==="venue.deleted"&&v.accountNamespace!==v.previousAccountNamespace))throw new SyntaxError("Invalid namespace transition");
  return {eventId:String(v.eventId).toLowerCase(),revision:String(v.revision),kind:v.kind as CoachPlatformEvent["kind"],
    venueId:String(v.venueId),name:String(v.name),accountNamespace:String(v.accountNamespace),previousAccountNamespace:String(v.previousAccountNamespace)};
}

/** Inbox acknowledgement means this transaction committed, including cancellation
 * and durable course-release intent. It never means Broker/device delivery. */
export class CoachPlatformLifecycle {
  constructor(private readonly uow:CoachUnitOfWork,private readonly controlTopic="infini/tv/control"){}
  async apply(input:unknown):Promise<{eventId:string;revision:string;status:"applied"}> {
    const event=eventFrom(input),hash=createHash("sha256").update(JSON.stringify(event)).digest("hex");
    const ack={eventId:event.eventId,revision:event.revision,status:"applied" as const};
    await this.uow.transaction(async tx=>{
      const inserted=await tx.query(`INSERT INTO coach_venues(venue_id,venue_name,account_namespace) VALUES($1,$2,$3)
        ON CONFLICT(venue_id) DO NOTHING`,[event.venueId,event.name,event.accountNamespace]);
      const venue=(await tx.query("SELECT * FROM coach_venues WHERE venue_id=$1 FOR UPDATE",[event.venueId])).rows[0];
      const receipt=(await tx.query("SELECT venue_id,source_revision::text,payload_sha256 FROM coach_platform_receipts WHERE event_id=$1",[event.eventId])).rows[0];
      if(receipt){
        if(receipt.venue_id!==event.venueId||receipt.source_revision!==event.revision||receipt.payload_sha256!==hash)conflict();
        return;
      }
      const last=BigInt(venue.platform_revision);
      if(venue.deleted||BigInt(event.revision)!==last+1n||(event.kind==="venue.created"&&last>0n))conflict();
      if(last>0n&&event.previousAccountNamespace!==venue.account_namespace)conflict();
      const renamed=venue.account_namespace!==event.accountNamespace,deleted=event.kind==="venue.deleted";
      if(!inserted.rowCount&&renamed&&venue.account_namespace!==event.previousAccountNamespace)conflict();
      if(deleted&&renamed)conflict();
      const now=Date.now();
      if(renamed||deleted){
        // Same lock order as both publishers. A known/unknown admitted send cannot
        // be erased into an applied lifecycle event; wait for explicit settlement.
        await tx.query("SELECT aggregate_id FROM outbox_streams WHERE aggregate_id=$1 FOR UPDATE",[event.venueId]);
        const uncertain=await tx.query(`SELECT 1 FROM outbox_claims c WHERE c.aggregate_id=$1 AND c.outcome IN ('claimed','unknown')
          AND NOT EXISTS(SELECT 1 FROM outbox_claims newer WHERE newer.event_id=c.event_id AND newer.token>c.token) LIMIT 1`,[event.venueId]);
        if(uncertain.rowCount)pending();
        const session=await readSession(tx,event.venueId,venue.current_session_id);
        if(session&&active(session)){
          transition(session,"terminate",{commandId:`platform:${event.eventId}`},now);await saveSession(tx,session);
        }
        await tx.query("UPDATE outbox_events SET status='superseded',settled_at_ms=$2 WHERE aggregate_id=$1 AND status='pending'",[event.venueId,now]);
        await tx.query("UPDATE outbox_streams SET fence=fence+1,lease_event_id=NULL,lease_owner=NULL,lease_until_ms=NULL WHERE aggregate_id=$1",[event.venueId]);
        venue.current_session_id=null;
      }
      if(deleted){
        const bindings=(await tx.query("SELECT package_id,reservation_operation_id FROM coach_bindings WHERE venue_id=$1",[event.venueId])).rows;
        if(bindings.some(row=>!row.reservation_operation_id))pending();
        for(const row of bindings)await queueReferenceRelease(tx,{ownerId:event.venueId,packageId:Number(row.package_id),operationId:row.reservation_operation_id},"unbind_committed");
        await tx.query("DELETE FROM coach_bindings WHERE venue_id=$1",[event.venueId]);
        venue.active_package_id=null;
      }
      const updated=await tx.query(`UPDATE coach_venues SET venue_name=$2,account_namespace=$3,platform_revision=$4,
        deleted=$5,current_session_id=$6,active_package_id=$7,revision=revision+1 WHERE venue_id=$1 RETURNING revision`,
      [event.venueId,event.name,event.accountNamespace,event.revision,deleted,venue.current_session_id,venue.active_package_id]);
      if(!deleted&&(renamed||inserted.rowCount||event.kind==="venue.created")){
        const eventId=randomUUID(),revision=Number(updated.rows[0].revision);
        await enqueue(new PostgresOutboxTransaction(tx),{eventId,aggregateId:event.venueId,channel:"control",topic:`${this.controlTopic}/${event.accountNamespace}`,
          payload:JSON.stringify({type:"refresh_checksum",source:"platform-lifecycle",commandId:event.eventId,reason:"venue_changed",
            coursePackageId:Number(venue.active_package_id)||0,accountNamespace:event.accountNamespace,venueId:event.accountNamespace,requestedAt:now}),
          occurredAt:now,expiresAt:now+30000,schemaVersion:1});
        await tx.query("INSERT INTO coach_outbox_intents(event_id,venue_id,venue_revision,terminal) VALUES($1,$2,$3,false)",[eventId,event.venueId,revision]);
      }
      await tx.query("INSERT INTO coach_platform_receipts(event_id,venue_id,source_revision,payload_sha256) VALUES($1,$2,$3,$4)",[event.eventId,event.venueId,event.revision,hash]);
    });
    return ack;
  }
}

export function createCoachPlatformLifecycleHandler(receiver:Pick<CoachPlatformLifecycle,"apply">,
  authorizeInternal:(req:IncomingMessage)=>boolean|Promise<boolean>):OwnerHttpHandler {
  if(typeof authorizeInternal!=="function")throw new Error("Explicit platform lifecycle authorization required");
  return async(req,res,url)=>{
    if(url.pathname!==COACH_PLATFORM_LIFECYCLE_PATH)return false;
    const reply=(status:number,body:unknown)=>{res.writeHead(status,{"content-type":"application/json","cache-control":"no-store"});res.end(JSON.stringify(body));};
    if(!await authorizeInternal(req)){reply(403,{code:"FORBIDDEN"});return true;}
    if(req.method!=="POST"){res.setHeader("Allow","POST");reply(405,{code:"METHOD_NOT_ALLOWED"});return true;}
    try{reply(200,{data:await receiver.apply(await readInternalJson(req))});}
    catch(error){
      if(error instanceof LifecycleIssue)reply(error.status,{code:error.code});
      else if((error as {code?:string})?.code==="23505")reply(409,{code:"COACH_LIFECYCLE_CONFLICT"});
      else throw error;
    }
    return true;
  };
}
