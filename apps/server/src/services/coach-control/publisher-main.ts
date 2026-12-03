import { pathToFileURL } from "node:url";
import { Client, type QueryConfig } from "pg";
import { connectAsync, type MqttClient } from "mqtt";
import { createPgUnitOfWork, validatePgConfig } from "../../data/postgres/index.js";
import { loadOwnerProcessConfig, ownerRpc } from "../service-runtime/config.js";
import { CoachControlService } from "./index.js";
import { createCoachRemotePorts } from "./dependency-rpc.js";
import { connectedMqttTransport } from "./mqtt-transport.js";
import { CoachSolePublisher } from "./publisher.js";
import { loadCoachPublisherConfig } from "./publisher-config.js";
import { CoachDeviceDispatcher, createRemoteDeviceDispatch } from "./device-dispatch.js";
import { coachTopicOptions } from "./topics.js";

export { loadCoachPublisherConfig } from "./publisher-config.js";
const AUTHORITY_KEY=[1768842862,1129271875];

/** Separate process entrypoint. A PG session lock prevents accidental concurrent
 * local authorities, NOT Broker fencing or automatic failover across partitions. */
export async function startCoachPublisherProcess(env:NodeJS.ProcessEnv=process.env) {
  const config=loadCoachPublisherConfig(env),ownerConfig=loadOwnerProcessConfig(env);
  if(ownerConfig.name!=="coach")throw new Error("Publisher requires coach owner configuration");
  const uow=createPgUnitOfWork(config.pg);
  const authority=new Client({...validatePgConfig(config.pg).poolOptions,query_timeout:config.pg.operationTimeoutMs});
  let client:MqttClient|undefined,relay:CoachSolePublisher|undefined;
  let timer:ReturnType<typeof setTimeout>|undefined,work:Promise<void>=Promise.resolve();
  let stopping=false,closing:Promise<void>|undefined,cursor="";
  let failure:Error|undefined;
  let resolveCompletion:(value:{failed:boolean})=>void;
  const completion=new Promise<{failed:boolean}>(resolve=>{resolveCompletion=resolve;});
  const stopAdmission=(error?:unknown)=>{
    if(error&&!failure)failure=new Error("Publisher stopped; reconcile Broker authority before restart");
    stopping=true;clearTimeout(timer);relay?.stop();client?.end(true);
  };
  const close=()=>closing||=(async()=>{
    stopAdmission();await work.catch(()=>{});await relay?.close();
    try{await uow.close();}finally{await authority.end();resolveCompletion!({failed:Boolean(failure)});}
  })();
  const fail=(error:unknown)=>{stopAdmission(error);void close().catch(()=>{resolveCompletion!({failed:true});});};
  authority.on("error",fail);authority.on("end",()=>{if(!stopping)fail(new Error("Publisher authority connection ended"));});
  const query=(text:string,values:unknown[]=[])=>{
    const q:QueryConfig&{queryMode:"extended"}={text,values,queryMode:"extended"};return authority.query(q);
  };
  try{
    await authority.connect();
    const acquired=await query("SELECT pg_try_advisory_lock($1::int,$2::int) AS acquired",AUTHORITY_KEY);
    if(acquired.rows[0]?.acquired!==true)throw new Error("Another coach publishing authority holds this database");
    const backend=Number((await query("SELECT pg_backend_pid() AS pid")).rows[0].pid);
    await uow.transaction(async tx=>{
      await tx.query("SELECT venue_id,deleted,platform_revision FROM coach_venues LIMIT 0");
      await tx.query("SELECT event_id,source_revision FROM coach_platform_receipts LIMIT 0");
      await tx.query("SELECT event_id,venue_revision FROM coach_outbox_intents LIMIT 0");
      await tx.query("SELECT event_id,outcome FROM outbox_claims LIMIT 0");
      if((await tx.query("SELECT 1 FROM coach_bindings WHERE reservation_operation_id IS NULL LIMIT 1")).rowCount)
        throw new Error("Coach reference backfill required before publishing");
    });
    if(stopping)throw new Error("Publisher authority lost during startup");
    client=await connectAsync(config.mqtt.url,{username:config.mqtt.username,password:config.mqtt.password,
      clientId:config.mqtt.clientId,clean:true,reconnectPeriod:0,queueQoSZero:false,resubscribe:false,
      connectTimeout:config.mqtt.connectTimeout,protocolVersion:4,rejectUnauthorized:true,
      ...(config.mqtt.ca?{ca:config.mqtt.ca}:{}),keepalive:10},false);
    client.on("error",fail);client.on("close",()=>{if(!stopping)fail(new Error("Broker connection closed"));});
    client.on("offline",()=>{if(!stopping)fail(new Error("Broker offline"));});
    if(stopping)throw new Error("Publisher authority lost during connection");
    const ports=createCoachRemotePorts(ownerRpc(ownerConfig,"course"),ownerRpc(ownerConfig,"platform"),ownerRpc(ownerConfig,"device"));
    const topics=coachTopicOptions(env),control=new CoachControlService(uow,ports.reads,topics);
    const transport=connectedMqttTransport(client);
    relay=new CoachSolePublisher(uow,control,transport,config.publisher);
    const devices=config.deviceDispatch?new CoachDeviceDispatcher(uow,control,createRemoteDeviceDispatch(ownerRpc(ownerConfig,"device")),transport,
      {publisherId:config.publisher.owner,leaseMs:config.publisher.leaseMs!,sendTimeoutMs:config.publisher.sendTimeoutMs!,
        controlTopic:topics.controlTopic,
        isStopped:()=>stopping,stop:()=>stopAdmission(new Error("Device dispatch uncertainty"))}):undefined;
    const cycle=async()=>{
      if(stopping)return;
      if(Number((await query("SELECT pg_backend_pid() AS pid")).rows[0].pid)!==backend)throw new Error("Publisher SQL authority changed");
      const venues=await uow.transaction(async tx=>(await tx.query(
        "SELECT venue_id FROM coach_venues WHERE venue_id>$1 AND NOT deleted ORDER BY venue_id LIMIT $2",[cursor,config.batchSize])).rows.map(row=>String(row.venue_id)));
      cursor=venues.length===config.batchSize?venues.at(-1)!:"";
      let offset=0;
      await Promise.all(Array.from({length:Math.min(config.publisher.maxConcurrentVenues!,venues.length)},async()=>{
        while(!stopping){
          const venueId=venues[offset++];if(!venueId)return;
          for(let i=0;i<config.eventsPerVenue&&!stopping;i++){
            const result=await relay!.tick(venueId);
            if(["idle","blocked","lease-lost","pending"].includes(result))break;
          }
        }
      }));
      if(!stopping)await devices?.tick();
    };
    const schedule=()=>{if(!stopping)timer=setTimeout(()=>{
      work=cycle();void work.then(schedule,fail);
    },config.pollMs);};
    schedule();
    return {close,completion,async readiness(){if(stopping||failure||!client?.connected)throw new Error("Publisher not ready");
      if(Number((await query("SELECT pg_backend_pid() AS pid")).rows[0].pid)!==backend)throw new Error("Publisher authority lost");},
      get stopped(){return stopping;}};
  }catch(error){stopAdmission(error);await close();throw error;}
}

async function main(){
  const processHandle=await startCoachPublisherProcess();
  process.stdout.write(JSON.stringify({event:"coach-publisher-ready",automaticFailover:false})+"\n");
  const stop=()=>{void processHandle.close().catch(()=>{process.exitCode=1;});};
  process.once("SIGINT",stop);process.once("SIGTERM",stop);
  const result=await processHandle.completion;
  process.off("SIGINT",stop);process.off("SIGTERM",stop);process.exitCode=result.failed?1:0;
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
  main().catch(()=>{process.stderr.write("Coach publisher failed; verify explicit configuration and reconcile authority before restart.\n");process.exitCode=1;});
}
