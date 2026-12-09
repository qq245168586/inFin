import { validatePgConfig, type PgConfig } from "../../data/postgres/index.js";
import type { CoachPublisherOptions } from "./publisher.js";

export interface CoachPublisherProcessConfig {
  pg: PgConfig;
  mqtt: {url:string;username:string;password:string;clientId:string;ca?:string;connectTimeout:number};
  publisher: CoachPublisherOptions;
  pollMs:number;batchSize:number;eventsPerVenue:number;
  deviceDispatch:boolean;
}
function required(env:NodeJS.ProcessEnv,key:string):string {
  const value=env[key];
  if(!value?.trim()||/REDACTED_CONFIGURE_LOCALLY|placeholder|change.?me|replace.?me/i.test(value))throw new Error(`Explicit ${key} required`);
  return value;
}
function positive(env:NodeJS.ProcessEnv,key:string,fallback:number,max=300000):number {
  const raw=env[key];const value=raw===undefined?fallback:Number(raw);
  if((raw!==undefined&&!/^\d+$/.test(raw))||!Number.isSafeInteger(value)||value<1||value>max)throw new Error(`Invalid ${key}`);
  return value;
}
/** Separate process, no anonymous MQTT, URL credentials, HTTP fallback or inherited PG defaults. */
export function loadCoachPublisherConfig(env:NodeJS.ProcessEnv):CoachPublisherProcessConfig {
  if(env.MQTT_ALLOW_ANONYMOUS==="1")throw new Error("Sole publisher forbids anonymous Broker credentials");
  if(required(env,"INFINI_COACH_PUBLISHER_MODE")!=="sole-publisher-no-automatic-failover")throw new Error("Explicit sole-publisher mode required");
  if(required(env,"INFINI_COACH_BROKER_AUTHORITY")!=="exclusive-rights-externally-verified")throw new Error("External Broker rights verification required");
  if(!["0","1"].includes(required(env,"INFINI_COACH_DEVICE_DISPATCH")))throw new Error("Explicit device dispatch mode required");
  const rawUrl=required(env,"MQTT_URL"),url=new URL(rawUrl);
  const websocket=url.protocol==="ws:"||url.protocol==="wss:";
  if(!["mqtt:","mqtts:","ws:","wss:"].includes(url.protocol)||url.username||url.password||url.search||url.hash||(!websocket&&url.pathname&&url.pathname!=="/"))throw new Error("Invalid sole publisher MQTT URL");
  if(websocket){
    // Require an explicit path and reject URL-parser repairs (dot segments, whitespace, backslashes).
    const path=rawUrl.match(/^wss?:\/\/[^/?#@\\\s]+(\/[^?#\\\s]*)$/i)?.[1];
    if(!url.hostname||!path||path!==url.pathname||/%(?![0-9a-f]{2})/i.test(path))throw new Error("Invalid sole publisher MQTT URL");
  }
  if((url.protocol==="mqtt:"||url.protocol==="ws:")&&!(env.INFINI_COACH_MQTT_ALLOW_INSECURE_LOOPBACK==="1"&&["127.0.0.1","[::1]"].includes(url.hostname)))throw new Error("Broker requires verified TLS or explicit numeric loopback test transport");
  const clientId=required(env,"INFINI_COACH_MQTT_CLIENT_ID");
  if(!/^[a-zA-Z0-9:_-]{1,128}$/.test(clientId))throw new Error("Invalid publisher client ID");
  const pg:PgConfig={host:required(env,"INFINI_DB_HOST"),port:positive(env,"INFINI_DB_PORT",0,65535),
    user:required(env,"INFINI_DB_USER"),password:required(env,"INFINI_DB_PASSWORD"),database:required(env,"INFINI_DB_NAME"),
    connectionLimit:positive(env,"INFINI_DB_POOL_SIZE",5,2_147_483_647),
    ...(env.INFINI_DB_TLS_CA?{tls:{ca:env.INFINI_DB_TLS_CA}}:{}),allowInsecureLoopback:env.INFINI_DB_ALLOW_INSECURE_LOOPBACK==="1",
    operationTimeoutMs:positive(env,"INFINI_COACH_DB_OPERATION_TIMEOUT_MS",5000),transactionTimeoutMs:positive(env,"INFINI_COACH_DB_TRANSACTION_TIMEOUT_MS",10000)};
  validatePgConfig(pg);
  const publisher:CoachPublisherOptions={owner:required(env,"INFINI_COACH_PUBLISHER_ID"),deploymentMode:"sole-publisher-no-automatic-failover",
    leaseMs:positive(env,"INFINI_COACH_PUBLISHER_LEASE_MS",5000),sendTimeoutMs:positive(env,"INFINI_COACH_PUBLISHER_SEND_TIMEOUT_MS",1000),
    maxConcurrentVenues:positive(env,"INFINI_COACH_PUBLISHER_CONCURRENCY",4,32)};
  if(!/^[A-Za-z0-9:_-]{1,128}$/.test(publisher.owner))throw new Error("Invalid publisher identity");
  if(publisher.sendTimeoutMs!>=publisher.leaseMs!||publisher.sendTimeoutMs!>=pg.transactionTimeoutMs!)throw new Error("Publisher send deadline must fit lease and transaction");
  return {pg,publisher,mqtt:{url:rawUrl,username:required(env,"MQTT_USERNAME"),password:required(env,"MQTT_PASSWORD"),clientId,
    ca:env.INFINI_COACH_MQTT_TLS_CA,connectTimeout:positive(env,"INFINI_COACH_MQTT_CONNECT_TIMEOUT_MS",5000)},
    pollMs:positive(env,"INFINI_COACH_PUBLISHER_POLL_MS",100,60000),batchSize:positive(env,"INFINI_COACH_PUBLISHER_BATCH_SIZE",100,1000),
    eventsPerVenue:positive(env,"INFINI_COACH_PUBLISHER_EVENTS_PER_VENUE",8,100),deviceDispatch:env.INFINI_COACH_DEVICE_DISPATCH==="1"};
}
