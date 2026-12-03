import type { InternalRpcClient } from "../service-runtime/internal.js";
import { ServiceDependencyError } from "../service-runtime/internal.js";
import type { DeviceDispatchClaim, DeviceDispatchAdmission, DeviceDispatchIdentity, DeviceDispatchSettlement } from "../device-registry/dispatch.js";
import type { CoachUnitOfWork } from "./types.js";
import type { CoachControlService } from "./index.js";
import type { SolePublisherTransport } from "./publisher.js";
import { active, materialize } from "./model.js";
import { lockVenue, readSession } from "./storage.js";

export interface DeviceDispatchPort {
  claim(input:{publisherId:string;leaseMs:number}):Promise<DeviceDispatchClaim|null>;
  admit(input:DeviceDispatchIdentity):Promise<DeviceDispatchAdmission|null>;
  settle(input:DeviceDispatchSettlement):Promise<{settled:boolean}>;
}
export const COACH_DEVICE_DISPATCH_RPC=Object.freeze({claim:"/internal/device/dispatch/claim",admit:"/internal/device/dispatch/admit",settle:"/internal/device/dispatch/settle"});
const object=(v:unknown):v is Record<string,unknown>=>Boolean(v)&&typeof v==="object"&&!Array.isArray(v);
const positive=(v:unknown)=>typeof v==="number"&&Number.isSafeInteger(v)&&v>0;
export function createRemoteDeviceDispatch(rpc:Pick<InternalRpcClient,"call">):DeviceDispatchPort {
  return {
    claim:async input=>{
      const value=await rpc.call<unknown>(COACH_DEVICE_DISPATCH_RPC.claim,input);if(value===null)return null;
      if(!object(value)||!["jobId","claimToken","deviceId","bindingRevision","venueId","accountNamespace"].every(key=>typeof value[key]==="string"&&value[key])
        ||![value.leaseUntilMs,value.expiresAtMs].every(positive)||!["clear_cache","install_app_update","assign_screen","unbind_screen"].includes(String(value.commandType)))throw new ServiceDependencyError();
      return value as unknown as DeviceDispatchClaim;
    },
    admit:async input=>{
      const value=await rpc.call<unknown>(COACH_DEVICE_DISPATCH_RPC.admit,input);if(value===null)return null;
      if(!object(value)||value.jobId!==input.jobId||value.claimToken!==input.claimToken||!positive(value.expiresAtMs)
        ||typeof value.topic!=="string"||!value.topic||typeof value.payload!=="string"||value.qos!==0||value.retain!==false)throw new ServiceDependencyError();
      return value as unknown as DeviceDispatchAdmission;
    },
    settle:async input=>{
      const value=await rpc.call<unknown>(COACH_DEVICE_DISPATCH_RPC.settle,input);
      if(!object(value)||typeof value.settled!=="boolean")throw new ServiceDependencyError();return {settled:value.settled};
    },
  };
}

/** Uses the SAME sole transport. Coach venue lock plus device's durable in-flight
 * binding gate cover admission; neither is a Broker fence or distributed commit. */
export class CoachDeviceDispatcher {
  constructor(private readonly uow:CoachUnitOfWork,private readonly control:Pick<CoachControlService,"ensureVenue"|"expire">,
    private readonly port:DeviceDispatchPort,private readonly transport:SolePublisherTransport,
    private readonly options:{publisherId:string;leaseMs:number;sendTimeoutMs:number;controlTopic:string;isStopped:()=>boolean;stop:()=>void}){}
  async tick():Promise<"idle"|"blocked"|"published"|"cancelled"> {
    if(this.options.isStopped())throw new Error("Publisher stopped");
    let claim:DeviceDispatchClaim|null=null,admitAttempted=false;
    try{
      claim=await this.port.claim({publisherId:this.options.publisherId,leaseMs:this.options.leaseMs});
      if(!claim)return "idle";
      const current=claim,identity={publisherId:this.options.publisherId,jobId:claim.jobId,claimToken:claim.claimToken};
      await this.control.ensureVenue(claim.venueId,claim.accountNamespace);await this.control.expire(claim.venueId);
      return await this.uow.transaction(async tx=>{
        const venue=await lockVenue(tx,current.venueId);
        if(venue.accountNamespace!==current.accountNamespace)throw new Error("Device scope changed");
        const session=await readSession(tx,venue.venueId,venue.currentSessionId);
        const now=()=>tx.query("SELECT floor(extract(epoch FROM clock_timestamp())*1000)::bigint AS now").then(result=>Number(result.rows[0].now));
        const at=await now();
        const blocked=Boolean(session&&(materialize(session,at)||(["clear_cache","install_app_update"].includes(current.commandType)&&active(session))))
          ||Boolean((await tx.query("SELECT 1 FROM outbox_events WHERE aggregate_id=$1 AND status='pending' LIMIT 1",[venue.venueId])).rowCount);
        if(blocked||at>=Math.min(current.leaseUntilMs,current.expiresAtMs)){
          // Nothing has entered the remote durable gate or transport.
          if(!(await this.port.settle({...identity,outcome:"not-sent"})).settled)throw new Error("Device claim settlement lost");
          return "blocked" as const;
        }
        if(this.options.isStopped())throw new Error("Publisher stopped");
        admitAttempted=true;
        const admitted=await this.port.admit(identity);if(!admitted)return "cancelled" as const;
        const payload=JSON.parse(admitted.payload);
        // assign/unbind may deliberately target __unbound__ or the previous namespace.
        // The device owner owns that routing; never rewrite it to the guard venue.
        if(!object(payload)||payload.type!==current.commandType||payload.deviceId!==current.deviceId
          ||!admitted.topic.startsWith(this.options.controlTopic+"/")||/[\s+#\0]/.test(admitted.topic)
          ||!admitted.topic.slice(this.options.controlTopic.length+1)||admitted.topic.slice(this.options.controlTopic.length+1).includes("/"))throw new Error("Device admission contract mismatch");
        const budget=Math.min(this.options.sendTimeoutMs,admitted.expiresAtMs-await now(),current.expiresAtMs-await now());
        if(budget<=0){
          if(!(await this.port.settle({...identity,outcome:"not-sent"})).settled)throw new Error("Expired admission settlement lost");
          return "cancelled" as const;
        }
        if(this.options.isStopped())throw new Error("Publisher stopped");
        await new Promise<void>((resolve,reject)=>{
          const timer=setTimeout(()=>{this.options.stop();reject(new Error("Device publish deadline exceeded"));},budget);
          try{this.transport.publishNow({topic:admitted.topic,payload:admitted.payload,qos:0,retain:false})
            .then(()=>{clearTimeout(timer);resolve();},error=>{clearTimeout(timer);reject(error);});}
          catch(error){clearTimeout(timer);reject(error);}
        });
        if(!(await this.port.settle({...identity,outcome:"published",receipt:{topic:admitted.topic,payload,publishedAt:new Date().toISOString()}})).settled)
          throw new Error("Device published receipt not confirmed");
        return "published" as const;
      });
    }catch(error){
      this.options.stop();
      if(claim&&admitAttempted){
        try{await this.port.settle({publisherId:this.options.publisherId,jobId:claim.jobId,claimToken:claim.claimToken,outcome:"unknown"});}catch{/* Durable device gate stays closed. */}
      }
      throw error;
    }
  }
}
