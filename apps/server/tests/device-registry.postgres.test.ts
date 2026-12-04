import { randomBytes, randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { Client, Pool } from 'pg';
import { createServer, type Server } from 'node:http';
import { once } from 'node:events';
import { connectAsync, type MqttClient } from 'mqtt';
import { afterEach, describe, expect, test } from 'vitest';
import { PgUnitOfWork } from '../src/data/postgres/index.js';
import { adaptPgPool } from '../src/data/postgres/driver.js';
import { DeviceCredentialProtection, PostgresDeviceRegistry, PostgresDeviceImporter, type DevicePorts, type DeviceSession } from '../src/services/device-registry/index.js';
import { createDeviceHttpHandler, DEVICE_HTTP_ROUTES, type DeviceHttpConfig } from '../src/services/device-registry/http.js';
import { GATEWAY_ROUTES, resolveGatewayRoute } from '../src/services/compat-gateway/routes.js';
import type { IdentityPort } from '../src/services/service-runtime/identity.js';
import type { OwnerContext, OwnerApplication } from '../src/services/service-runtime/context.js';
import { InternalRpcClient } from '../src/services/service-runtime/internal.js';
import { createOwnerServer } from '../src/services/service-runtime/host.js';
import { createDeviceOwner, createDeviceRemotePorts, DEVICE_DEPENDENCY_RPC } from '../src/services/device-registry/owner.js';
import { DEVICE_RPC } from '../src/services/device-registry/http-internal.js';
import { DeviceJobDispatch } from '../src/services/device-registry/dispatch.js';
import { DEVICE_DISPATCH_RPC } from '../src/services/device-registry/http-dispatch.js';
import { CoachControlService } from '../src/services/coach-control/index.js';
import { CoachDeviceDispatcher, createRemoteDeviceDispatch } from '../src/services/coach-control/device-dispatch.js';
import { CoachSolePublisher } from '../src/services/coach-control/publisher.js';
import { connectedMqttTransport } from '../src/services/coach-control/mqtt-transport.js';
import { startTestBroker } from '../../../tools/migration/postgres-services-broker.mjs';
import { DeviceVenueLifecycle,DEVICE_PLATFORM_LIFECYCLE_PATH,type DeviceVenueLifecycleEvent } from '../src/services/device-registry/venue-lifecycle.js';
import { PostgresPlatformLifecycleOutbox } from '../src/services/platform-auth/postgres-venues.js';
import { PostgresPlatformLifecycleDispatcher } from '../src/services/platform-auth/lifecycle.js';

const httpServers: Server[] = [];
afterEach(async () => {
  await Promise.all(httpServers.splice(0).map(server => new Promise<void>(resolve => {
    server.close(() => resolve()); server.closeAllConnections();
  })));
});

async function httpFixture(f: Awaited<ReturnType<typeof setup>>, options: { delivery?: 'missing' | 'failed' | 'pending'; identityFailure?: boolean;
  identityDelay?: number; serviceFailure?: boolean; bodyLimit?: number; timeout?: boolean } = {}) {
  const admin = Object.freeze({ id:101,username:'admin-fixture',role:'superadmin',accountNamespace:'venue-one' });
  const coach = Object.freeze({ id:102,username:'coach-fixture',role:'venue',accountNamespace:'venue-one' });
  const service = Symbol('service-principal'), device = Symbol('device-principal');
  const existingPermission = f.ports.permissions.authorize;
  f.ports.permissions.authorize = async (actor,action,scope) => {
    if (actor === admin) return action !== 'import';
    if (actor === service) return ['lookup','list-screens','diagnostics','delivery-read'].includes(action);
    if (actor === device) return ['bind','heartbeat','diagnostics'].includes(action) && scope.deviceId === 'screen-A';
    if (actor === coach) return !['import','list-devices','delivery-read'].includes(action) &&
      (!scope.accountNamespace || scope.accountNamespace === 'venue-one') &&
      (!scope.previousAccountNamespace || scope.previousAccountNamespace === 'venue-one') &&
      (!scope.targetAccountNamespace || scope.targetAccountNamespace === 'venue-one') && (!scope.venueId || scope.venueId === 'v1');
    return existingPermission(actor,action,scope);
  };
  const identity: IdentityPort = {
    async login() { return null; }, async logout() {},
    async resolve(client, token) {
      await Promise.resolve();
      if (options.identityFailure) throw new Error('identity unavailable');
      return client === 'coach-web' && token === 'coach-cookie' ? {data:{access_token:'browser-id'},accessToken:'browser-coach'} : {error:'SESSION_EXPIRED'};
    },
    async resolveBearer(token,client) {
      if(options.identityDelay) await new Promise(resolve=>setTimeout(resolve,options.identityDelay));
      if (options.identityFailure) throw new Error('identity unavailable');
      return token === 'admin-token' ? admin : token === 'coach-token' || (token === 'browser-coach' && client === 'coach-web') ? coach : null;
    },
  };
  const config: DeviceHttpConfig = { registry:f.registry,identity,dependencyTimeoutMs:options.timeout ? 30 : 500,maxBodyBytes:options.bodyLimit,
    deviceIdentity:{async authenticate(req,payload) {
      return req.headers.authorization === 'Basic fixture-device' && payload.deviceId === 'screen-A' ? device : null;
    }},
    serviceAuthorization:{async authorize(req,operation) {
      if(options.serviceFailure) throw new Error('service authorization offline');
      return req.headers.authorization === 'Bearer internal-service-fixture' ||
        (req.headers.authorization === 'Bearer lookup-service-fixture' && operation === 'lookup') ? {actor:service} : null;
    }},
  };
  if (options.delivery !== 'missing') config.delivery = {async confirm(_actor,id,signal) {
    if (options.timeout) return new Promise((_resolve,reject)=>signal.addEventListener('abort',()=>reject(new Error('aborted')),{once:true}));
    if (options.delivery === 'failed') throw new Error('publisher unavailable');
    if (options.delivery === 'pending') return {acknowledged:true,result:{status:'pending'}};
    const jobs = await f.registry.listOperationJobs(service,id);
    if (!jobs.length || jobs.some(job=>job.status !== 'pending')) throw new Error('No pending operation to acknowledge');
    // Local contract fixture only: no Broker is contacted or production delivery claimed.
    await f.admin.query("UPDATE device_jobs SET status='sent' WHERE operation_id=$1",[id]);
    return {acknowledged:true,result:{topic:`fixture/${jobs[0].accountNamespace}`,payload:jobs[0].payload,publishedAt:new Date(f.now()).toISOString()}};
  }};
  const handler = createDeviceHttpHandler(config), seen = new Set<string>();
  const server = createServer((req,res) => {
    const url = new URL(req.url!,`http://${req.headers.host}`), route = resolveGatewayRoute(req.method!,url.pathname);
    if(route?.owner === 'device') seen.add(`${route.method} ${route.path}`);
    void handler(req,res,url).then(handled=>{if(!handled){res.writeHead(404);res.end('not handled');}}).catch(()=>{res.writeHead(500);res.end('unexpected handler rejection');});
  });
  httpServers.push(server); server.listen(0,'127.0.0.1'); await once(server,'listening');
  const base = `http://127.0.0.1:${(server.address() as {port:number}).port}`;
  const request = async (path:string, payload?:unknown, auth='coach-token', extra:Record<string,string>={}) => {
    const res = await fetch(base+path,{method:payload===undefined?'GET':'POST',headers:{...(auth?{authorization:`Bearer ${auth}`} : {}),
      ...(payload===undefined?{}:{'content-type':'application/json'}),...extra},body:payload===undefined?undefined:JSON.stringify(payload)});
    const raw = await res.text(); let json: any;
    try {json=JSON.parse(raw);} catch {json=raw;}
    return {status:res.status,body:json,headers:res.headers};
  };
  return {base,request,seen,config,service,admin,coach};
}

async function database(work: (f: Awaited<ReturnType<typeof setup>>) => Promise<void>) {
  const f = await setup();
  try { await work(f); } finally { await f.close(); }
}
async function setup() {
  const env = process.env;
  if (!env.INFINI_POSTGRES_HOST || !env.INFINI_POSTGRES_PORT || !env.INFINI_POSTGRES_USER ||
      env.INFINI_POSTGRES_PASSWORD === undefined || env.INFINI_POSTGRES_TEST_ALLOW_CREATE !== '1') throw new Error('Explicit isolated PostgreSQL test configuration required; never skipped');
  const config = { host: env.INFINI_POSTGRES_HOST, port: Number(env.INFINI_POSTGRES_PORT), user: env.INFINI_POSTGRES_USER,
    password: env.INFINI_POSTGRES_PASSWORD, connectionTimeoutMillis: 5000, options: '' };
  const control = new Client({ ...config, database: env.INFINI_POSTGRES_DATABASE || 'postgres' });
  await control.connect();
  const name = `infini_rehearsal_device_${randomBytes(8).toString('hex')}`, role = `${name}_runtime`;
  let created = false, roleCreated = false;
  let admin: Client | undefined;
  const units: PgUnitOfWork[] = [];
  const close = async () => {
    try { await Promise.all(units.map(unit => unit.close())); }
    finally {
      try { await admin?.end(); }
      finally {
        try { if (created) await control.query(`DROP DATABASE "${name}"`); }
        finally { try { if (roleCreated) await control.query(`DROP ROLE "${role}"`); } finally { await control.end(); } }
      }
    }
  };
  try {
    const version = Number((await control.query('SHOW server_version_num')).rows[0].server_version_num);
    expect(version).toBeGreaterThanOrEqual(170000); expect(version).toBeLessThan(180000);
    await control.query(`CREATE DATABASE "${name}"`); created = true;
    const password = randomBytes(32).toString('hex');
    await control.query(`CREATE ROLE "${role}" LOGIN PASSWORD '${password}' NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT`); roleCreated = true;
    admin = new Client({ ...config, database: name }); await admin.connect();
    await admin.query(await readFile(new URL('../src/services/device-registry/schema.sql', import.meta.url), 'utf8'));
    await admin.query(`GRANT CONNECT ON DATABASE "${name}" TO "${role}"`);
    await admin.query(`GRANT USAGE ON SCHEMA public TO "${role}"`);
    await admin.query(`GRANT SELECT,INSERT,UPDATE ON device_screens,device_pair_credentials,device_binding_history,device_jobs,device_job_dispatch,
      device_venue_lifecycle_state,device_venue_lifecycle_receipts TO "${role}"`);
    await admin.query(`GRANT USAGE,SELECT ON ALL SEQUENCES IN SCHEMA public TO "${role}"`);
    const protection = new DeviceCredentialProtection(randomBytes(32));
    // Dispatch leases use the database clock; a calendar fixture eventually expires every new job.
    let now = Number((await admin.query('SELECT floor(extract(epoch FROM clock_timestamp()) * 1000)::bigint AS now')).rows[0].now);
    const state = { session: null as DeviceSession | null, deny: false, failSession: false, failVenue: false, packagePlatform: 'tv' };
    const venues = [{ id: 'v1', name: 'Venue One', accountNamespace: 'venue-one', enabled: true },
      { id: 'v2', name: 'Venue Two', accountNamespace: 'venue-two', enabled: true }];
    const ports: DevicePorts = {
      permissions: { async authorize(actor, action) { return !state.deny && ((actor === 'owner' && action !== 'import') || (actor === 'device' && ['bind','heartbeat','diagnostics'].includes(action)) || (actor === 'migration' && action === 'import')); } },
      venues: { async byNamespace(ns) { if (state.failVenue) throw new Error('venue failed'); return venues.find(v => v.accountNamespace === ns) || null; },
        async byId(id) { return venues.find(v => v.id === id) || null; } },
      sessions: { async current() { if (state.failSession) throw new Error('session failed'); return state.session; } },
      packages: { async byId(id) { return id === 11 ? { id, platform: state.packagePlatform, version: '1.2', label: 'TV 1.2', filename: 'test.apk',
        checksum: 'fixture-checksum', sizeBytes: 123, downloadPath: '/api/app-packages/files/test.apk' } : null; } },
    };
    const make = (maintenance = false) => {
      const pool = new Pool({ ...config, database: name, user: maintenance ? config.user : role,
        password: maintenance ? config.password : password, max: 16 });
      const uow = new PgUnitOfWork(adaptPgPool(pool, 16), { acquireTimeoutMs: 5000, operationTimeoutMs: 5000, transactionTimeoutMs: 15000 });
      units.push(uow);
      return { pool, uow, registry: new PostgresDeviceRegistry(uow, ports, protection, () => now),
        importer: new PostgresDeviceImporter(uow, ports.permissions, protection) };
    };
    const current = make();
    const enroll = (deviceId = 'screen-A', screenNumber = 2, ns = 'venue-one', token = 'fixture-pair-A') =>
      current.registry.bindTvScreen('owner', { deviceId, screenNumber, pairToken: token, appVersion: '1.0' }, ns);
    return { ...current, admin, close, make, ports, state, protection, enroll, now: () => now, advance: (ms: number) => { now += ms; } };
  } catch (error) { await close(); throw error; }
}
const headers = (token = 'fixture-pair-A', ns = 'venue-one', screen = '2') => ({
  'x-infini-device-id': 'screen-A', 'x-infini-namespace': ns, 'x-infini-screen-number': screen,
  'x-infini-app-version': '1.0', 'x-infini-pair-token': token,
});

async function deviceOwnerFixture(f: Awaited<ReturnType<typeof setup>>, runtimeHost = false) {
  const token = randomBytes(32).toString('hex'), key = randomBytes(32).toString('hex');
  const actors = {
    admin:{id:1,username:'fixture-admin',role:'superadmin'},
    coach:{id:2,username:'fixture-coach',role:'venue',venueId:'v1',accountNamespace:'venue-one'},
    other:{id:3,username:'fixture-other',role:'venue',venueId:'v2',accountNamespace:'venue-two'},
  };
  const calls: {path:string;input:any}[] = [];
  const state = {session:null as DeviceSession|null,sessionByNamespace:{} as Record<string,DeviceSession|null>,missingSession:false,malformedSession:false};
  const upstream = createServer(async(req,res)=>{
    if(req.method !== 'POST' || req.headers['x-infini-service-token'] !== token) {res.writeHead(403);res.end();return;}
    const chunks: Buffer[] = []; for await(const chunk of req) chunks.push(Buffer.from(chunk));
    const input = JSON.parse(Buffer.concat(chunks).toString('utf8')); calls.push({path:req.url!,input});
    let data:unknown;
    if(req.url === DEVICE_DEPENDENCY_RPC.venue) data = input.venueId ? await f.ports.venues.byId(input.venueId) : await f.ports.venues.byNamespace(input.namespace);
    else if(req.url === DEVICE_DEPENDENCY_RPC.package) data = await f.ports.packages.byId(input.id);
    else if(req.url === DEVICE_DEPENDENCY_RPC.currentSession && !state.missingSession) data = state.malformedSession ? {} : state.sessionByNamespace[input.accountNamespace] ?? state.session;
    else {res.writeHead(404);res.end();return;}
    res.writeHead(200,{'content-type':'application/json'});res.end(JSON.stringify({data}));
  });
  httpServers.push(upstream);upstream.listen(0,'127.0.0.1');await once(upstream,'listening');
  const rpc = new InternalRpcClient({origin:`http://127.0.0.1:${(upstream.address() as {port:number}).port}`,token,timeoutMs:300});
  const ctx:OwnerContext = {uow:f.uow,config:{name:'device',host:'127.0.0.1',port:0,publicOrigin:'http://127.0.0.1',internalToken:token,
    env:{INFINI_DEVICE_CREDENTIAL_KEY_HEX:key,INFINI_DEVICE_CREDENTIAL_KEY_ID:'test-key-1',INFINI_DEVICE_DELIVERY_TIMEOUT_MS:'80'}},rpc:()=>rpc,
    identity:{async login(){return null;},async logout(){},async resolve(){return {error:'SESSION_EXPIRED'};},
      async resolveBearer(value){return actors[value] || null;}}};
  let app:OwnerApplication = await createDeviceOwner(ctx);
  const server = runtimeHost ? createOwnerServer({name:'device',publicOrigin:ctx.config.publicOrigin,internalToken:token,
    readiness:()=>app.readiness(),handlers:[async(req,res,url)=>{
      for(const handler of app.handlers) if(await handler(req,res,url)) return true;
      return false;
    }]}) : createServer((req,res)=>{
    void (async()=>{
      for(const handler of app.handlers) if(await handler(req,res,new URL(req.url!,'http://127.0.0.1'))) return;
      res.writeHead(404);res.end();
    })().catch(()=>{res.writeHead(503);res.end();});
  });
  httpServers.push(server);server.listen(0,'127.0.0.1');await once(server,'listening');
  const origin = `http://127.0.0.1:${(server.address() as {port:number}).port}`;
  const request = async(path:string,input?:unknown,extra:Record<string,string>={},method=input===undefined?'GET':'POST')=>{
    const result = await fetch(origin+path,{method,headers:{'content-type':'application/json',...extra},body:input===undefined?undefined:JSON.stringify(input)});
    return {status:result.status,body:await result.json().catch(()=>null),headers:result.headers};
  };
  return {ctx,request,state,calls,origin,internal:{'x-infini-service-token':token},admin:{authorization:'Bearer admin'},
    coach:{authorization:'Bearer coach'},other:{authorization:'Bearer other'},
    restart:async()=>{app=await createDeviceOwner(ctx);}};
}

describe('device owner factory / real PostgreSQL HTTP',()=>{
  test('database status handler independently requires service auth and reports only this real PG database',async()=>database(async f=>{
    const h=await deviceOwnerFixture(f), path='/internal/device/ops/database-status';
    for(const auth of [{},{'x-infini-service-token':'invalid-token'},h.admin,h.coach,
      {cookie:'infini-session-admin-web=forged','x-infini-identity':'superadmin'}]) {
      expect((await h.request(path,{},auth)).status).toBe(403);
    }
    const wrongMethod=await h.request(path,undefined,h.internal);
    expect(wrongMethod.status).toBe(405);expect(wrongMethod.headers.get('allow')).toBe('POST');
    const size=Number((await f.admin.query('SELECT pg_database_size(current_database())::text AS bytes')).rows[0].bytes);
    const result=await h.request(path,{},h.internal);
    expect(size).toBeGreaterThan(0);
    expect(result).toMatchObject({status:200,body:{data:{owner:'device',backend:'postgresql',databaseSizeBytes:size}}});
    expect(result.headers.get('cache-control')).toBe('no-store');
    expect((await h.request('/internal/platform/ops/database-status',{},h.internal)).status).toBe(404);
    expect(h.calls).toEqual([]);
  }));

  test('database status through runtime host rejects selectors and keeps public credentials separate',async()=>database(async f=>{
    const h=await deviceOwnerFixture(f,true), path='/internal/device/ops/database-status';
    expect((await h.request(path,{database:'postgres'},h.internal)).status).toBe(400);
    expect((await h.request(path,{owner:'platform'},h.internal)).status).toBe(400);
    expect((await h.request(path,[],h.internal)).status).toBe(400);
    expect((await h.request(path,{},h.admin)).status).toBe(403);
    expect((await h.request(path,{},h.internal)).body.data).toMatchObject({owner:'device',backend:'postgresql'});
    expect((await h.request('/api/admin/tv-devices',undefined,h.internal)).status).toBe(403);
    expect(h.calls).toEqual([]);
  }));

  test('explicit keys, identity, database and schema readiness; no schema fallback',async()=>database(async f=>{
    const h=await deviceOwnerFixture(f);
    for(const name of ['INFINI_DEVICE_CREDENTIAL_KEY_HEX','INFINI_DEVICE_CREDENTIAL_KEY_ID']) {
      const env={...h.ctx.config.env};delete env[name];
      await expect(createDeviceOwner({...h.ctx,config:{...h.ctx.config,env}})).rejects.toThrow(name);
    }
    await expect(createDeviceOwner({...h.ctx,uow:undefined})).rejects.toThrow('PostgreSQL');
    await expect(createDeviceOwner({...h.ctx,identity:undefined})).rejects.toThrow('identity');
    await expect(createDeviceOwner({...h.ctx,config:{...h.ctx.config,env:{...h.ctx.config.env,INFINI_DEVICE_CREDENTIAL_KEY_HEX:'abc'}}})).rejects.toThrow('KEY_HEX');
    await expect(createDeviceOwner({...h.ctx,config:{...h.ctx.config,env:{...h.ctx.config.env,INFINI_DEVICE_CREDENTIAL_KEY_ID:'placeholder'}}})).rejects.toThrow('KEY_ID');
    await f.admin.query('ALTER TABLE device_jobs DROP COLUMN operation_id');
    await expect(createDeviceOwner(h.ctx)).rejects.toMatchObject({code:'42703'});
  }));

  test('installed Android bound bind/heartbeat accepts empty pairToken without Basic or diagnostic headers',async()=>database(async f=>{
    const h=await deviceOwnerFixture(f);
    const body={deviceId:'ANDROID-A',accountNamespace:'venue-one',screenNumber:2,pairToken:'',platform:'tv-android',appVersion:'1.0',playbackState:'IDLE'};
    const client={'x-infini-client':'tv-android','x-infini-app-version':'1.0'};
    expect(await h.request('/api/tv/screens/bind',body,client)).toMatchObject({status:200,body:{ok:true,data:{screenNumber:2,orientation:'HORIZONTAL'}}});
    h.state.session={id:'session-1',version:2,state:'RUNNING'};
    expect(await h.request('/api/tv/screens/heartbeat',body,client)).toMatchObject({status:200,body:{ok:true,data:{sessionOutdated:true,session:{id:'session-1'}}}});
    await h.restart();
    expect((await h.request('/api/tv/screens/heartbeat',{...body,playbackSessionId:'session-1',sessionVersion:2},client)).body.data.sessionOutdated).toBe(false);
    expect(h.calls).toContainEqual({path:DEVICE_DEPENDENCY_RPC.currentSession,input:{accountNamespace:'venue-one'}});
    expect((await h.request('/api/tv/screens/reassign',body,client)).status).toBe(400);
    expect((await h.request('/api/tv/screens/reassign',body)).status).toBe(403);
    expect((await h.request('/api/admin/tv-devices',undefined,h.internal)).status).toBe(403);
  }));

  test('Flutter heartbeat enrolls unbound presence; persisted credentials are not rotated by bound telemetry',async()=>database(async f=>{
    const h=await deviceOwnerFixture(f);
    const body={deviceId:'FLUTTER-A',accountNamespace:'',screenNumber:0,pairToken:'FLUTTER-PAIR',platform:'tv-flutter',appVersion:'1.0'};
    // Flutter ApiIdentity.toHeaders deliberately omits X-Infini-Client.
    expect(await h.request('/api/tv/screens/heartbeat',body,{'x-infini-app-version':'1.0','x-infini-device-id':'FLUTTER-A','x-infini-pair-token':'FLUTTER-PAIR'})).toMatchObject({status:200,body:{data:{screenNumber:0,accountNamespace:''}}});
    expect((await h.request('/api/admin/tv-devices/bind',{deviceId:'FLUTTER-A',venueId:'v1',screenNumber:4},h.admin)).status).toBe(200);
    expect(await h.request('/api/tv/screens/bind',{...body,accountNamespace:'venue-one',screenNumber:4})).toMatchObject({status:200,body:{data:{screenNumber:4,orientation:'HORIZONTAL'}}});
    const diagnostic={'x-infini-device-id':'FLUTTER-A','x-infini-namespace':'venue-one','x-infini-screen-number':'4','x-infini-app-version':'1.0','x-infini-pair-token':'FLUTTER-PAIR'};
    expect((await h.request(DEVICE_RPC.diagnosticAuth,{headers:diagnostic},h.internal)).body.data.deviceId).toBe('FLUTTER-A');
    expect((await h.request(DEVICE_RPC.diagnosticAuth,{headers:{...diagnostic,'x-infini-pair-token':'wrong'}},h.internal)).body).toEqual({data:null});
    await h.request('/api/tv/screens/heartbeat',{...body,accountNamespace:'venue-one',screenNumber:4,pairToken:'untrusted-report'});
    expect((await h.request(DEVICE_RPC.diagnosticAuth,{headers:diagnostic},h.internal)).body.data.deviceId).toBe('FLUTTER-A');
    expect((await h.request('/api/admin/tv-devices/unbind',{deviceId:'FLUTTER-A'},h.admin)).status).toBe(200);
    expect(await h.request('/api/tv/screens/heartbeat',{...body,accountNamespace:'venue-one',screenNumber:4})).toMatchObject({status:200,body:{data:{accountNamespace:'',screenNumber:0}}});
    expect((await h.request('/api/tv/screens/bind',{...body,accountNamespace:'venue-one',screenNumber:4})).body.data.accountNamespace).toBe('');
    expect((await h.request(DEVICE_RPC.diagnosticAuth,{headers:diagnostic},h.internal)).body).toEqual({data:null});
    expect((await f.admin.query('SELECT revoked FROM device_pair_credentials')).rows[0].revoked).toBe(true);
  }));

  test('internal POST namespace resolution is read-only, service authorized and needs no diagnostic credentials',async()=>database(async f=>{
    const h=await deviceOwnerFixture(f);
    await h.request('/api/tv/screens/bind',{deviceId:'TV-ONE',accountNamespace:'venue-one',screenNumber:2});
    const resolve=(input:unknown)=>h.request(DEVICE_RPC.resolveNamespace,input,h.internal);
    expect((await resolve({deviceId:'tv-one'})).body).toEqual({data:'venue-one'});
    expect((await resolve({accountNamespace:'venue-one',screenNumber:2})).body).toEqual({data:'venue-one'});
    expect((await resolve({accountNamespace:'requested',deviceId:'missing'})).body).toEqual({data:'requested'});
    expect((await resolve({accountNamespace:'requested',deviceId:'TV-ONE'})).body).toEqual({data:'requested'});
    expect((await resolve({deviceId:'missing'})).body).toEqual({data:''});
    expect((await h.request(DEVICE_RPC.resolveNamespace,{deviceId:'TV-ONE'})).status).toBe(403);
    expect((await h.request(DEVICE_RPC.resolveNamespace,{deviceId:'TV-ONE'},h.admin)).status).toBe(403);
    expect((await h.request(DEVICE_RPC.resolveNamespace,undefined,h.internal)).status).toBe(405);
    expect((await h.request('/internal/device/missing',{},h.internal)).status).toBe(404);
    expect((await h.request(DEVICE_RPC.lookup,{deviceId:'TV-ONE'},h.internal)).body.data).toMatchObject({deviceId:'TV-ONE',screenNumber:2});
    expect((await h.request(DEVICE_RPC.screens,{accountNamespace:'venue-one'},h.internal)).body.data.screens).toHaveLength(5);
    expect((await h.request(DEVICE_RPC.lookup+'?deviceId=TV-ONE',undefined,h.internal)).status).toBe(200);
    expect((await h.request('/api/tv/screens/unbind',{deviceId:'TV-ONE'},h.internal)).status).toBe(403);
    expect((await f.admin.query('SELECT count(*) FROM device_binding_history')).rows[0].count).toBe('1');
  }));

  test('verified venue scope is enforced; absent publisher cannot masquerade as published control',async()=>database(async f=>{
    const h=await deviceOwnerFixture(f);
    await h.request('/api/tv/screens/bind',{deviceId:'TV-ONE',accountNamespace:'venue-one',screenNumber:2});
    const own=await h.request('/api/tv/screens?accountNamespace=venue-one',undefined,h.coach);
    expect(own.status).toBe(200);expect(own.body.screens[1].deviceId).toBe('TV-ONE');
    const other=await h.request('/api/tv/screens?accountNamespace=venue-one',undefined,h.other);
    expect(other.status).toBe(200);expect(other.body.screens.every(s=>s.deviceId!=='TV-ONE')).toBe(true);
    expect((await h.request('/api/admin/tv-devices',undefined,h.coach)).status).toBe(403);
    expect((await h.request('/api/tv/screens/clear-cache',{deviceId:'TV-ONE'},h.coach)).status).toBe(502);
    expect((await h.request('/api/tv/screens/clear-cache',{deviceId:'TV-ONE'},h.other)).status).toBe(404);
    expect((await f.admin.query('SELECT count(*) FROM device_jobs')).rows[0].count).toBe('1');
  }));

  test('missing/malformed remote session is 503 and rolls back heartbeat telemetry, never empty success',async()=>database(async f=>{
    const h=await deviceOwnerFixture(f);
    const body={deviceId:'TV-ONE',accountNamespace:'venue-one',screenNumber:2,appVersion:'original'};
    await h.request('/api/tv/screens/bind',body);
    h.state.missingSession=true;
    expect((await h.request('/api/tv/screens/heartbeat',{...body,appVersion:'must-rollback'})).status).toBe(503);
    h.state.missingSession=false;h.state.malformedSession=true;
    expect((await h.request('/api/tv/screens/heartbeat',{...body,appVersion:'must-rollback'})).status).toBe(503);
    expect((await f.admin.query('SELECT app_version FROM device_screens')).rows[0].app_version).toBe('original');
  }));

  test('remote venue/package ports use fixed authenticated RPC and validate missing records',async()=>database(async f=>{
    const h=await deviceOwnerFixture(f), ports=createDeviceRemotePorts(h.ctx);
    expect(await ports.venues.byId('v1')).toMatchObject({accountNamespace:'venue-one',enabled:true});
    expect(await ports.venues.byNamespace('venue-two')).toMatchObject({id:'v2'});
    expect(await ports.venues.byId('missing')).toBeNull();
    expect(await ports.packages.byId(11)).toMatchObject({id:11,platform:'tv',downloadPath:'/api/app-packages/files/test.apk'});
    expect(await ports.packages.byId(12)).toBeNull();
    expect(h.calls).toContainEqual({path:DEVICE_DEPENDENCY_RPC.package,input:{id:11}});
  }));

  test('public device task waits for claim/admit/settle RPC receipt; caller retry does not enqueue a second task',async()=>database(async f=>{
    const h=await deviceOwnerFixture(f,true);
    h.ctx.config.env.INFINI_DEVICE_DELIVERY_TIMEOUT_MS='1500';await h.restart();
    await h.request('/api/tv/screens/bind',{deviceId:'TV-ONE',accountNamespace:'venue-one',screenNumber:2});
    expect((await h.request(DEVICE_DISPATCH_RPC.claim,{publisherId:'sole-http'},h.admin)).status).toBe(403);
    expect((await h.request(DEVICE_DISPATCH_RPC.claim,{publisherId:'sole-http'},{'x-infini-service-token':'spoof'})).status).toBe(403);
    expect((await h.request(DEVICE_DISPATCH_RPC.claim,{},h.internal)).status).toBe(400);
    expect((await h.request(DEVICE_DISPATCH_RPC.claim,undefined,h.internal)).status).toBe(405);
    let completed=false;
    const pending=h.request('/api/tv/screens/clear-cache',{deviceId:'TV-ONE'},h.coach).then(value=>{completed=true;return value;});
    let claim:any;
    for(let i=0;i<50&&!claim;i++) {
      claim=(await h.request(DEVICE_DISPATCH_RPC.claim,{publisherId:'sole-http'},h.internal)).body.data;
      if(!claim)await new Promise(resolve=>setTimeout(resolve,10));
    }
    expect(claim).toMatchObject({deviceId:'TV-ONE',commandType:'clear_cache'});expect(completed).toBe(false);
    const identity={publisherId:'sole-http',jobId:claim.jobId,claimToken:claim.claimToken};
    const admission=(await h.request(DEVICE_DISPATCH_RPC.admit,identity,h.internal)).body.data;
    expect(admission).toMatchObject({qos:0,retain:false,topic:'infini/tv/control/venue-one'});
    expect(completed).toBe(false);
    expect((await h.request(DEVICE_DISPATCH_RPC.admit,identity,h.internal)).body).toEqual({data:null});
    // Contract-only publisher fixture. Real Broker acceptance belongs to the
    // sole-publisher integration suite; an admission alone never resolves HTTP.
    const receipt={topic:admission.topic,payload:JSON.parse(admission.payload),publishedAt:new Date().toISOString()};
    expect((await h.request(DEVICE_DISPATCH_RPC.settle,{...identity,outcome:'published',receipt:{...receipt,topic:'forged'}},h.internal)).status).toBe(400);
    expect((await h.request(DEVICE_DISPATCH_RPC.settle,{...identity,outcome:'published',receipt},h.internal)).body).toEqual({data:{settled:true}});
    expect(await pending).toMatchObject({status:200,body:{ok:true,data:receipt}});
    expect(await h.request('/api/tv/screens/clear-cache',{deviceId:'TV-ONE'},h.coach)).toMatchObject({status:200,body:{ok:true,data:receipt}});
    expect((await f.admin.query('SELECT count(*) FROM device_jobs')).rows[0].count).toBe('1');
    expect((await h.request(DEVICE_DISPATCH_RPC.claim,{publisherId:'sole-http'},h.internal)).body).toEqual({data:null});
  }));
});

describe('device dispatch / real PostgreSQL state machine',()=>{
  const relay=(f:Awaited<ReturnType<typeof setup>>)=>new DeviceJobDispatch(f.uow,f.ports,'infini/tv/control',50);
  const task=async(f:Awaited<ReturnType<typeof setup>>,action:'clear-cache'|'install-package'='clear-cache')=>{
    await f.enroll();
    return f.registry.requestDeviceTask('owner',action,{deviceId:'screen-A',packageId:11},'venue-one');
  };
  const permit=(claim:Awaited<ReturnType<DeviceJobDispatch['claim']>>)=>({publisherId:'sole-1',jobId:claim!.jobId,claimToken:claim!.claimToken});
  const receipt=(admission:Awaited<ReturnType<DeviceJobDispatch['admit']>>)=>({topic:admission!.topic,payload:JSON.parse(admission!.payload),publishedAt:new Date().toISOString()});

  test('concurrent claims/admissions send once; durable receipt is required and duplicate settlement is idempotent',async()=>database(async f=>{
    const job=await task(f),dispatch=relay(f);
    await expect(dispatch.confirm('owner',job.operationId,new AbortController().signal)).rejects.toThrow();
    const claims=await Promise.all(Array.from({length:8},()=>dispatch.claim({publisherId:'sole-1'})));
    expect(claims.filter(Boolean)).toHaveLength(1);
    const claim=claims.find(Boolean)!;
    expect(claim).toMatchObject({jobId:job.jobId,venueId:'v1',accountNamespace:'venue-one',commandType:'clear_cache'});
    const admissions=await Promise.all(Array.from({length:8},()=>dispatch.admit(permit(claim))));
    expect(admissions.filter(Boolean)).toHaveLength(1);
    const admitted=admissions.find(Boolean)!;
    expect(admitted).toMatchObject({topic:'infini/tv/control/venue-one',qos:0,retain:false});
    expect(JSON.parse(admitted.payload)).toEqual(job.command);
    await expect(dispatch.confirm('owner',job.operationId,new AbortController().signal)).rejects.toThrow();
    const ack=receipt(admitted);
    expect(await dispatch.settle({...permit(claim),outcome:'published',receipt:ack})).toEqual({settled:true});
    expect(await dispatch.settle({...permit(claim),outcome:'published',receipt:ack})).toEqual({settled:true});
    expect(await dispatch.confirm('owner',job.operationId,new AbortController().signal)).toEqual({acknowledged:true,result:ack});
    expect(await relay(f).claim({publisherId:'sole-2'})).toBeNull();
    await expect(dispatch.confirm(null,job.operationId,new AbortController().signal)).rejects.toMatchObject({status:403});
  }));

  test('unknown admission retains binding gate across restart and never automatically replays',async()=>database(async f=>{
    const job=await task(f),dispatch=relay(f),claim=await dispatch.claim({publisherId:'sole-1'});
    await dispatch.admit(permit(claim));
    await expect(f.registry.unbindTvScreen('owner',{deviceId:'screen-A'},'venue-one')).rejects.toMatchObject({code:'DEVICE_DISPATCH_IN_FLIGHT',status:409});
    await expect(f.registry.reassignTvScreen('owner',{deviceId:'screen-A',screenNumber:4},'venue-two')).rejects.toMatchObject({status:409});
    expect(await dispatch.settle({...permit(claim),outcome:'unknown'})).toEqual({settled:true});
    await f.admin.query('UPDATE device_job_dispatch SET claim_until_ms=0,expires_at_ms=0 WHERE job_id=$1',[job.jobId]);
    const restarted=new DeviceJobDispatch(f.make().uow,f.ports,'infini/tv/control',50);
    expect(await restarted.claim({publisherId:'sole-2'})).toBeNull();
    expect(await restarted.admit(permit(claim))).toBeNull();
    expect(await restarted.settle({...permit(claim),outcome:'not-sent'})).toEqual({settled:false});
    await expect(restarted.confirm('owner',job.operationId,new AbortController().signal)).rejects.toThrow();
    await expect(f.registry.unbindTvScreen('owner',{deviceId:'screen-A'},'venue-one')).rejects.toMatchObject({status:409});
    expect((await f.admin.query('SELECT revoked FROM device_pair_credentials')).rows[0].revoked).toBe(false);
  }));

  test('only a confirmed pre-admission failure can retry; stale lease/settlement cannot release another claim',async()=>database(async f=>{
    await task(f);const dispatch=relay(f),first=await dispatch.claim({publisherId:'sole-1'});
    await f.admin.query('UPDATE device_job_dispatch SET claim_until_ms=0 WHERE job_id=$1',[first!.jobId]);
    const second=await dispatch.claim({publisherId:'sole-2'});
    expect(second!.claimToken).not.toBe(first!.claimToken);
    expect(await dispatch.admit(permit(first))).toBeNull();
    expect(await dispatch.settle({...permit(first),outcome:'not-sent'})).toEqual({settled:false});
    const id={...permit(second),publisherId:'sole-2'};
    await dispatch.admit(id);
    expect(await dispatch.settle({...id,outcome:'not-sent'})).toEqual({settled:true});
    expect(await dispatch.claim({publisherId:'sole-2'})).toBeNull();
    await f.admin.query('UPDATE device_job_dispatch SET retry_at_ms=0');
    const third=await dispatch.claim({publisherId:'sole-2'});
    await dispatch.settle({...permit(third),publisherId:'sole-2',outcome:'not-sent'});
    expect((await f.admin.query('SELECT status FROM device_jobs')).rows[0].status).toBe('failed');
    expect(await dispatch.claim({publisherId:'sole-2'})).toBeNull();
  }));

  test('live session, binding revision, expiry, changed package and offline state retire stale tasks before admission',async()=>database(async f=>{
    await task(f);const dispatch=relay(f);
    f.state.session={id:'active',version:1,state:'RUNNING'};
    expect(await dispatch.claim({publisherId:'sole-1'})).toBeNull();
    expect((await f.admin.query('SELECT status FROM device_jobs')).rows[0].status).toBe('cancelled');
    f.state.session=null;
    const next=await f.registry.requestDeviceTask('owner','install-package',{deviceId:'screen-A',packageId:11},'venue-one');
    const claim=await dispatch.claim({publisherId:'sole-1'});
    f.state.packagePlatform='android';
    expect(await dispatch.admit(permit(claim))).toBeNull();
    expect((await f.admin.query('SELECT status FROM device_jobs WHERE id=$1',[next.jobId])).rows[0].status).toBe('cancelled');
    f.state.packagePlatform='tv';
    const stale=await f.registry.requestDeviceTask('owner','clear-cache',{deviceId:'screen-A'},'venue-one');
    const beforeChange=await dispatch.claim({publisherId:'sole-1'});
    await f.registry.reassignTvScreen('owner',{deviceId:'screen-A',screenNumber:4},'venue-two');
    expect(await dispatch.admit(permit(beforeChange))).toBeNull();
    expect((await f.admin.query('SELECT status FROM device_jobs WHERE id=$1',[stale.jobId])).rows[0].status).toBe('cancelled');
    await f.admin.query('UPDATE device_job_dispatch SET expires_at_ms=0');
    expect(await dispatch.claim({publisherId:'sole-1'})).toBeNull();
  }));

  test('HTTP retries coalesce identical task; no new payload/admission after lost acknowledgement',async()=>database(async f=>{
    const initial=await task(f),dispatch=relay(f);
    const duplicates=await Promise.all(Array.from({length:6},()=>f.registry.requestDeviceTask('owner','clear-cache',{deviceId:'screen-A'},'venue-one')));
    expect(new Set(duplicates.map(v=>v.jobId))).toEqual(new Set([initial.jobId]));
    expect(new Set(duplicates.map(v=>v.operationId))).toEqual(new Set([initial.operationId]));
    const claim=await dispatch.claim({publisherId:'sole-1'}),admitted=await dispatch.admit(permit(claim));
    const ack=receipt(admitted);await dispatch.settle({...permit(claim),outcome:'published',receipt:ack});
    const retry=await f.registry.requestDeviceTask('owner','clear-cache',{deviceId:'screen-A'},'venue-one');
    expect(retry.jobId).toBe(initial.jobId);
    expect(await dispatch.confirm('owner',retry.operationId,new AbortController().signal)).toEqual({acknowledged:true,result:ack});
    expect((await f.admin.query('SELECT count(*) FROM device_jobs')).rows[0].count).toBe('1');
  }));

  test('explicit dispatch migration does not enroll historical pending jobs',async()=>database(async f=>{
    await task(f);
    await f.admin.query('DROP TABLE device_job_dispatch');
    await f.admin.query(await readFile(new URL('../src/services/device-registry/migrations/003_dispatch.sql',import.meta.url),'utf8'));
    expect((await f.admin.query('SELECT count(*) FROM device_job_dispatch')).rows[0].count).toBe('0');
    expect((await f.admin.query('SELECT status FROM device_jobs')).rows[0].status).toBe('pending');
  }));

  test('coach current is never called under a device row lock; admission does not call back to coach',async()=>database(async f=>{
    await f.enroll();let reads=0;
    f.ports.sessions.current=async()=>{
      await f.pool.query("SELECT id FROM device_screens WHERE device_id='screen-A' FOR UPDATE NOWAIT");
      reads++;return null;
    };
    await f.registry.heartbeatTvScreen('owner',{deviceId:'screen-A',pairToken:'fixture-pair-A',accountNamespace:'venue-one',screenNumber:2});
    await f.registry.reportLegacyTvPresence('owner',{deviceId:'screen-A'},true);
    await f.registry.requestDeviceTask('owner','clear-cache',{deviceId:'screen-A'},'venue-one');
    const dispatch=relay(f),claim=await dispatch.claim({publisherId:'sole-1'});
    expect(reads).toBe(4);
    f.ports.sessions.current=async()=>{throw new Error('Must not call coach under its lock');};
    expect(await dispatch.admit(permit(claim))).not.toBeNull();
  }));

  test('late dispatch insertion/admission SQL failure rolls back without exposing send permission',async()=>database(async f=>{
    await f.enroll();
    await f.admin.query(`CREATE FUNCTION fail_dispatch() RETURNS trigger LANGUAGE plpgsql AS $$BEGIN RAISE EXCEPTION 'fixture failure'; END$$`);
    await f.admin.query('CREATE TRIGGER fail_insert BEFORE INSERT ON device_job_dispatch FOR EACH ROW EXECUTE FUNCTION fail_dispatch()');
    await expect(f.registry.requestDeviceTask('owner','clear-cache',{deviceId:'screen-A'},'venue-one')).rejects.toThrow();
    expect((await f.admin.query('SELECT count(*) FROM device_jobs')).rows[0].count).toBe('0');
    await f.admin.query('DROP TRIGGER fail_insert ON device_job_dispatch');
    await f.registry.requestDeviceTask('owner','clear-cache',{deviceId:'screen-A'},'venue-one');
    const dispatch=relay(f),claim=await dispatch.claim({publisherId:'sole-1'});
    await f.admin.query("CREATE TRIGGER fail_admit BEFORE UPDATE ON device_job_dispatch FOR EACH ROW WHEN (NEW.state='in_flight') EXECUTE FUNCTION fail_dispatch()");
    await expect(dispatch.admit(permit(claim))).rejects.toThrow();
    expect((await f.admin.query('SELECT state FROM device_job_dispatch')).rows[0].state).toBe('claimed');
    await f.admin.query('DROP TRIGGER fail_admit ON device_job_dispatch');
    expect(await dispatch.admit(permit(claim))).not.toBeNull();
  }));

  test('real Mosquitto plus separate coach/device PG: actual receipts, no duplicate retry, live-session gate and disconnect quarantine',async()=>database(async f=>{
    const coach=await setup();
    let broker:Awaited<ReturnType<typeof startTestBroker>>|undefined,publisher:MqttClient|undefined,subscriber:MqttClient|undefined;
    let sole:CoachSolePublisher|undefined,stopped=false;
    const frames:{topic:string;payload:any;qos:number;retain:boolean}[]=[];
    const waitFor=async(predicate:()=>boolean|Promise<boolean>)=>{
      const end=Date.now()+3000;while(!await predicate()){if(Date.now()>end)throw new Error('Broker observation timeout');await new Promise(resolve=>setTimeout(resolve,10));}
    };
    try {
      for(const file of ['outbox/001-outbox.sql','coach-control/001-coach-control.sql'])
        await coach.admin.query(await readFile(new URL(`../src/services/${file}`,import.meta.url),'utf8'));
      const role=(await coach.pool.query('SELECT current_user AS name')).rows[0].name;
      await coach.admin.query(`GRANT SELECT,INSERT,UPDATE,DELETE ON ALL TABLES IN SCHEMA public TO "${role}"`);
      const control=new CoachControlService(coach.uow,{
        venues:{get:id=>f.ports.venues.byId(id)},packages:{async get(id){return {id,name:'fixture-course'};}},
        references:{async reserve(){},async release(){}},courses:{async schedule(){return {scheduleId:'1',courseId:1,courseName:'fixture-course',coursePackageId:1,
          duration:20,estimatedDurationMs:120000,scheduledStartAtMs:Date.now()+1000,contentChecksum:'content',bundleChecksum:'bundle'};}},
      });
      const h=await deviceOwnerFixture(f,true);h.ctx.config.env.INFINI_DEVICE_DELIVERY_TIMEOUT_MS='1500';await h.restart();
      broker=await startTestBroker({env:process.env});
      const publishEnv=broker.environment('publisher'),observeEnv=broker.environment('ops');
      publisher=await connectAsync(broker.url,{username:publishEnv.MQTT_USERNAME,password:publishEnv.MQTT_PASSWORD,
        clean:true,reconnectPeriod:0,queueQoSZero:false,resubscribe:false},false);
      subscriber=await connectAsync(broker.url,{username:observeEnv.MQTT_USERNAME,password:observeEnv.MQTT_PASSWORD,clean:true,reconnectPeriod:0},false);
      publisher.on('error',()=>{});subscriber.on('error',()=>{});
      subscriber.on('message',(topic,body,packet)=>frames.push({topic,payload:JSON.parse(body.toString()),qos:packet.qos,retain:packet.retain}));
      await subscriber.subscribeAsync(['infini/tv/control/#','infini/tv/session/#'],{qos:1});
      const transport=connectedMqttTransport(publisher);
      sole=new CoachSolePublisher(coach.uow,control,transport,{owner:'sole-broker',deploymentMode:'sole-publisher-no-automatic-failover'});
      const dispatch=new CoachDeviceDispatcher(coach.uow,control,
        createRemoteDeviceDispatch(new InternalRpcClient({origin:h.origin,token:h.ctx.config.internalToken,timeoutMs:1000})),transport,
        {publisherId:'sole-broker',leaseMs:5000,sendTimeoutMs:1000,controlTopic:'infini/tv/control',isStopped:()=>stopped,stop:()=>{stopped=true;sole!.stop();}});
      await h.request('/api/tv/screens/bind',{deviceId:'TV-BROKER',accountNamespace:'venue-one',screenNumber:2});
      const send=async(path:string,payload:Record<string,unknown>)=>{
        const pending=h.request(path,payload,h.coach);
        for(let i=0;i<50;i++){const result=await dispatch.tick();if(result==='published')break;await new Promise(resolve=>setTimeout(resolve,10));}
        return pending;
      };
      const clear=await send('/api/tv/screens/clear-cache',{deviceId:'TV-BROKER'});
      expect(clear).toMatchObject({status:200,body:{ok:true,data:{topic:'infini/tv/control/venue-one',payload:{type:'clear_cache',deviceId:'TV-BROKER'}}}});
      await waitFor(()=>frames.some(frame=>frame.payload.type==='clear_cache'));
      expect(frames.find(frame=>frame.payload.type==='clear_cache')).toEqual({topic:clear.body.data.topic,payload:clear.body.data.payload,qos:0,retain:false});
      expect((await h.request('/api/tv/screens/clear-cache',{deviceId:'TV-BROKER'},h.coach)).body).toEqual(clear.body);
      expect(await dispatch.tick()).toBe('idle');
      const install=await send('/api/tv/screens/install-package',{deviceId:'TV-BROKER',packageId:11});
      expect(install.status).toBe(200);expect(install.body.data.package.id).toBe(11);
      await waitFor(()=>frames.some(frame=>frame.payload.type==='install_app_update'));
      expect(frames.filter(frame=>frame.payload.type==='clear_cache')).toHaveLength(1);
      expect(frames.find(frame=>frame.payload.type==='install_app_update')!.payload).toEqual(install.body.data.payload);

      await h.request('/api/tv/screens/bind',{deviceId:'TV-STALE',accountNamespace:'venue-one',screenNumber:4});
      await control.bind('v1',1);await control.preview('v1',{commandId:'live-preview',scheduleId:'1'});
      for(let i=0;i<8;i++){if(await sole.tick('v1')==='idle')break;}
      // Device's initial remote read fixture is null; the REAL coach lock/session
      // at final admission must still stop this task after a concurrent preview.
      const blocked=h.request('/api/tv/screens/clear-cache',{deviceId:'TV-STALE'},h.coach);
      await waitFor(async()=>(await f.admin.query("SELECT 1 FROM device_jobs j JOIN device_screens s ON s.id=j.screen_id WHERE s.device_id='TV-STALE'")).rows.length>0);
      expect(await dispatch.tick()).toBe('blocked');expect((await blocked).status).toBe(502);
      expect(frames.some(frame=>frame.payload.type==='clear_cache'&&frame.payload.deviceId==='TV-STALE')).toBe(false);
      expect((await f.admin.query("SELECT count(*) FROM device_job_dispatch WHERE state IN ('in_flight','unknown')")).rows[0].count).toBe('0');

      await h.request('/api/tv/screens/bind',{deviceId:'TV-OFFLINE',accountNamespace:'venue-two',screenNumber:2});
      await broker.close();await waitFor(()=>!publisher!.connected);
      const offline=h.request('/api/tv/screens/clear-cache',{deviceId:'TV-OFFLINE'},h.other);
      await waitFor(async()=>(await f.admin.query("SELECT 1 FROM device_jobs j JOIN device_screens s ON s.id=j.screen_id WHERE s.device_id='TV-OFFLINE'")).rows.length>0);
      // Retire the known live-session task so this tick reaches venue two.
      h.state.sessionByNamespace['venue-one']={id:'active',state:'RUNNING',version:1};
      await expect(dispatch.tick()).rejects.toThrow();
      expect((await offline).status).toBe(502);expect(stopped).toBe(true);
      expect((await f.admin.query("SELECT d.state FROM device_job_dispatch d JOIN device_jobs j ON j.id=d.job_id JOIN device_screens s ON s.id=j.screen_id WHERE s.device_id='TV-OFFLINE'")).rows[0].state).toBe('unknown');
      expect((await h.request('/api/tv/screens/clear-cache',{deviceId:'TV-OFFLINE'},h.other)).status).toBe(502);
      expect((await f.admin.query("SELECT count(*) FROM device_jobs j JOIN device_screens s ON s.id=j.screen_id WHERE s.device_id='TV-OFFLINE'")).rows[0].count).toBe('1');
    } finally {
      await sole?.close();await publisher?.endAsync(true);await subscriber?.endAsync(true);
      await broker?.close();await coach.close();
    }
  }),20000);
});

describe('device platform lifecycle / real PostgreSQL',()=>{
  const event=(changes:Partial<DeviceVenueLifecycleEvent>={}):DeviceVenueLifecycleEvent=>({eventId:randomUUID(),revision:'1',kind:'venue.created',
    venueId:'v1',name:'Venue One',accountNamespace:'venue-one',previousAccountNamespace:'',...changes});
  const apply=(f:Awaited<ReturnType<typeof setup>>,value:DeviceVenueLifecycleEvent)=>new DeviceVenueLifecycle(f.uow).apply({...value});

  test('real platform dispatcher retries lost device HTTP ACK before the next venue revision across separate databases',async()=>database(async f=>{
    const platform=await setup();let dispatcher:PostgresPlatformLifecycleDispatcher|undefined;
    try {
      await platform.admin.query(await readFile(new URL('../src/services/platform-auth/schema.sql',import.meta.url),'utf8'));
      const role=(await platform.pool.query('SELECT current_user AS name')).rows[0].name;
      await platform.admin.query(`GRANT SELECT,INSERT,UPDATE ON platform_domain_events,platform_venue_versions,platform_event_deliveries TO "${role}"`);
      await platform.admin.query(`GRANT USAGE,SELECT ON ALL SEQUENCES IN SCHEMA public TO "${role}"`);
      await f.enroll();await f.registry.requestDeviceTask('owner','clear-cache',{deviceId:'screen-A'},'venue-one');
      const h=await deviceOwnerFixture(f,true),rpc=new InternalRpcClient({origin:h.origin,token:h.ctx.config.internalToken,timeoutMs:1000});
      const outbox=new PostgresPlatformLifecycleOutbox();
      const record=(kind:'venue.updated'|'venue.deleted',ns:string,previous:string)=>platform.uow.transaction(tx=>outbox.record(tx,{
        kind,venueId:'v1',name:'Venue One',accountNamespace:ns,previousAccountNamespace:previous,
      }));
      const renamed=await record('venue.updated','venue-new','venue-one');
      const deleted=await record('venue.deleted','venue-new','venue-new');
      const deviceRevisions:string[]=[];let loseAck=true;
      dispatcher=new PostgresPlatformLifecycleDispatcher(platform.uow,{
        // Coach is an explicit contract stub here; the device recipient uses its actual HTTP owner.
        coach:{async call<T>(_path:string,body:unknown){const e=body as DeviceVenueLifecycleEvent;
          return {eventId:e.eventId,revision:e.revision,status:'applied'} as T;}},
        device:{async call<T>(path:string,body:unknown){deviceRevisions.push((body as DeviceVenueLifecycleEvent).revision);
          const ack=await rpc.call<T>(path,body);if(loseAck){loseAck=false;throw new Error('Lost ACK after receiver commit');}return ack;}},
      });
      expect(await dispatcher.dispatch()).toBe(2);
      expect((await dispatcher.read(renamed.eventId))?.status).toBe('pending');
      expect((await f.admin.query('SELECT account_namespace FROM device_screens')).rows[0].account_namespace).toBe('');
      expect((await f.admin.query('SELECT revoked FROM device_pair_credentials')).rows[0].revoked).toBe(true);
      expect((await f.admin.query('SELECT status FROM device_jobs')).rows[0].status).toBe('cancelled');
      // Only coach revision 2 is eligible while device revision 1 awaits retry/backoff.
      await platform.admin.query("UPDATE platform_event_deliveries SET next_attempt_at=clock_timestamp()+interval '1 hour' WHERE state='pending' AND attempts>0");
      await dispatcher.dispatch();expect(deviceRevisions).toEqual(['1']);
      await platform.admin.query("UPDATE platform_event_deliveries SET next_attempt_at=clock_timestamp() WHERE state='pending'");
      expect(await dispatcher.dispatch()).toBe(1);
      expect((await dispatcher.read(renamed.eventId))?.status).toBe('delivered');
      expect(deviceRevisions).toEqual(['1','1']);
      expect((await f.admin.query('SELECT count(*) FROM device_binding_history')).rows[0].count).toBe('2');
      expect(await dispatcher.dispatch()).toBe(1);
      expect((await dispatcher.read(deleted.eventId))?.status).toBe('delivered');
      expect(deviceRevisions).toEqual(['1','1','2']);
      expect((await f.admin.query('SELECT revision::text,deleted FROM device_venue_lifecycle_state')).rows[0]).toEqual({revision:'2',deleted:true});
      expect((await f.admin.query('SELECT count(*) FROM device_venue_lifecycle_receipts')).rows[0].count).toBe('2');
    }finally{await dispatcher?.close();await platform.close();}
  }));

  test('concurrent duplicate create/name-only events are durable idempotent and never mutate screen bindings',async()=>database(async f=>{
    await f.enroll();const created=event();
    const results=await Promise.all(Array.from({length:8},()=>apply(f,created)));
    expect(results.every(value=>value.status==='applied'&&value.eventId===created.eventId&&value.revision==='1')).toBe(true);
    await apply(f,event({revision:'2',kind:'venue.updated',previousAccountNamespace:'venue-one',name:'Renamed Display'}));
    expect((await f.admin.query('SELECT account_namespace,screen_number,binding_revision FROM device_screens')).rows[0]).toMatchObject({account_namespace:'venue-one',screen_number:2,binding_revision:'1'});
    expect((await f.admin.query('SELECT revoked FROM device_pair_credentials')).rows[0].revoked).toBe(false);
    expect((await f.admin.query('SELECT count(*) FROM device_binding_history')).rows[0].count).toBe('1');
    expect((await f.admin.query('SELECT count(*) FROM device_venue_lifecycle_receipts')).rows[0].count).toBe('2');
    await expect(apply(f,{...created,name:'Tampered'})).rejects.toMatchObject({status:409});
  }));

  test('namespace rename detaches only old namespace, revokes pair/jobs and preserves original IDs/history',async()=>database(async f=>{
    await f.enroll();await f.enroll('unrelated',4,'venue-two','other-token');
    await f.admin.query("UPDATE device_screens SET legacy_tv_screen_id='77',legacy_tv_screen_id_type='number' WHERE device_id='screen-A'");
    const before=(await f.admin.query("SELECT id FROM device_screens WHERE device_id='screen-A'")).rows[0];
    await f.registry.requestDeviceTask('owner','clear-cache',{deviceId:'screen-A'},'venue-one');
    const renamed=event({kind:'venue.updated',previousAccountNamespace:'venue-one',accountNamespace:'venue-new'});
    await apply(f,renamed);
    expect((await f.admin.query("SELECT * FROM device_screens WHERE device_id='screen-A'")).rows[0]).toMatchObject({id:before.id,account_namespace:'',screen_number:0,
      previous_account_namespace:'',legacy_tv_screen_id:'77',legacy_tv_screen_id_type:'number',binding_revision:'2'});
    expect((await f.admin.query("SELECT account_namespace FROM device_screens WHERE device_id='unrelated'")).rows[0].account_namespace).toBe('venue-two');
    expect((await f.admin.query("SELECT revoked FROM device_pair_credentials WHERE screen_id=$1",[before.id])).rows[0].revoked).toBe(true);
    expect((await f.admin.query('SELECT status FROM device_jobs')).rows.every(row=>row.status==='cancelled')).toBe(true);
    expect((await f.admin.query('SELECT state FROM device_job_dispatch')).rows.every(row=>row.state==='cancelled')).toBe(true);
    expect((await f.admin.query("SELECT action,from_namespace,from_screen,to_namespace FROM device_binding_history WHERE screen_id=$1 ORDER BY id DESC LIMIT 1",[before.id])).rows[0])
      .toMatchObject({action:'venue-namespace-changed',from_namespace:'venue-one',from_screen:2,to_namespace:''});
    // The remote venue fixture deliberately still returns the old namespace.
    await expect(f.registry.bindTvScreen('owner',{deviceId:'late',screenNumber:1,pairToken:'fresh'},'venue-one')).rejects.toMatchObject({status:404});
    await expect(f.registry.authenticateTvDiagnosticUpload('owner',headers())).rejects.toMatchObject({status:403});
    expect(await apply(f,renamed)).toMatchObject({status:'applied'});
    expect((await f.admin.query('SELECT count(*) FROM device_binding_history')).rows[0].count).toBe('3');
  }));

  test('delete bootstrap tombstone blocks gaps, old identities and resurrection but duplicate ACK survives restart',async()=>database(async f=>{
    await f.enroll();const removed=event({kind:'venue.deleted',previousAccountNamespace:'venue-one'});
    await apply(f,removed);
    expect((await f.admin.query('SELECT deleted FROM device_venue_lifecycle_state')).rows[0].deleted).toBe(true);
    await expect(apply(f,event({revision:'2'}))).rejects.toMatchObject({status:409});
    await expect(apply(f,event({revision:'2',kind:'venue.updated',previousAccountNamespace:'venue-one',accountNamespace:'venue-new'}))).rejects.toMatchObject({status:409});
    await expect(apply(f,event({venueId:'new-venue',revision:'3'}))).rejects.toMatchObject({status:409});
    expect(await new DeviceVenueLifecycle(f.make().uow).apply({...removed})).toMatchObject({eventId:removed.eventId,revision:'1',status:'applied'});
    await expect(f.registry.requestDeviceTask('owner','clear-cache',{deviceId:'screen-A'},'venue-one')).rejects.toMatchObject({status:404});
    await expect(f.registry.bindTvScreenByPairing('owner',{deviceId:'screen-A',screenNumber:2,pairToken:'fixture-pair-A'},'venue-two')).rejects.toMatchObject({status:403});
  }));

  test('in-flight and unknown gates force 503 without partial detach or lifecycle ACK',async()=>database(async f=>{
    await f.enroll();await f.registry.requestDeviceTask('owner','clear-cache',{deviceId:'screen-A'},'venue-one');
    const dispatch=new DeviceJobDispatch(f.uow,f.ports,'infini/tv/control',20),claim=await dispatch.claim({publisherId:'lifecycle-sole'});
    const id={publisherId:'lifecycle-sole',jobId:claim!.jobId,claimToken:claim!.claimToken};await dispatch.admit(id);
    const removed=event({kind:'venue.deleted',previousAccountNamespace:'venue-one'});
    await expect(apply(f,removed)).rejects.toMatchObject({status:503});
    await dispatch.settle({...id,outcome:'unknown'});
    await expect(apply(f,removed)).rejects.toMatchObject({status:503});
    expect((await f.admin.query('SELECT count(*) FROM device_venue_lifecycle_receipts')).rows[0].count).toBe('0');
    expect((await f.admin.query('SELECT account_namespace FROM device_screens')).rows[0].account_namespace).toBe('venue-one');
    expect((await f.admin.query('SELECT revoked FROM device_pair_credentials')).rows[0].revoked).toBe(false);
  }));

  test('late receipt failure rolls back detach, credential revocation and job cancellation',async()=>database(async f=>{
    await f.enroll();await f.registry.requestDeviceTask('owner','clear-cache',{deviceId:'screen-A'},'venue-one');
    await f.admin.query("CREATE FUNCTION fail_lifecycle() RETURNS trigger LANGUAGE plpgsql AS $$BEGIN RAISE EXCEPTION 'receipt failure'; END$$");
    await f.admin.query('CREATE TRIGGER fail_receipt BEFORE INSERT ON device_venue_lifecycle_receipts FOR EACH ROW EXECUTE FUNCTION fail_lifecycle()');
    const removed=event({kind:'venue.deleted',previousAccountNamespace:'venue-one'});
    await expect(apply(f,removed)).rejects.toThrow();
    expect((await f.admin.query('SELECT account_namespace FROM device_screens')).rows[0].account_namespace).toBe('venue-one');
    expect((await f.admin.query('SELECT revoked FROM device_pair_credentials')).rows[0].revoked).toBe(false);
    expect((await f.admin.query('SELECT status FROM device_jobs')).rows[0].status).toBe('pending');
    expect((await f.admin.query('SELECT count(*) FROM device_venue_lifecycle_state')).rows[0].count).toBe('0');
    await f.admin.query('DROP TRIGGER fail_receipt ON device_venue_lifecycle_receipts');
    expect(await apply(f,removed)).toMatchObject({status:'applied'});
  }));

  test('lifecycle namespace fence prevents a registration queued behind deletion from binding stale scope',async()=>database(async f=>{
    const blocker=await f.pool.connect();let pending:Promise<unknown>|undefined,registration:Promise<unknown>|undefined;
    try {
      await blocker.query('BEGIN');await blocker.query("SELECT pg_advisory_xact_lock_shared(hashtextextended('device:venue-lifecycle',0))");
      pending=apply(f,event({kind:'venue.deleted',previousAccountNamespace:'venue-one'}));
      const deadline=Date.now()+2000;
      while(!(await f.admin.query("SELECT 1 FROM pg_locks WHERE locktype='advisory' AND mode='ExclusiveLock' AND NOT granted AND database=(SELECT oid FROM pg_database WHERE datname=current_database())")).rows.length){
        if(Date.now()>deadline)throw new Error('Lifecycle did not request fence');await new Promise(resolve=>setTimeout(resolve,5));
      }
      registration=f.registry.bindTvScreen('owner',{deviceId:'late-device',pairToken:'fresh',screenNumber:2},'venue-one').catch(error=>error);
      await blocker.query('COMMIT');await pending;
      expect(await registration).toMatchObject({status:404});
      expect((await f.admin.query('SELECT count(*) FROM device_screens')).rows[0].count).toBe('0');
    }finally{await blocker.query('ROLLBACK');blocker.release();await Promise.allSettled([pending,registration].filter(Boolean));}
  }));

  test('owner lifecycle HTTP verifies service token before body, applies exact ACK and rejects malformed/order conflicts',async()=>database(async f=>{
    const h=await deviceOwnerFixture(f,true),created=event();
    expect((await h.request(DEVICE_PLATFORM_LIFECYCLE_PATH,{},h.admin)).status).toBe(403);
    expect((await h.request(DEVICE_PLATFORM_LIFECYCLE_PATH,created)).status).toBe(403);
    expect((await h.request(DEVICE_PLATFORM_LIFECYCLE_PATH,undefined,h.internal)).status).toBe(405);
    expect((await h.request(DEVICE_PLATFORM_LIFECYCLE_PATH,{...created,revision:1},h.internal)).status).toBe(400);
    expect((await h.request(DEVICE_PLATFORM_LIFECYCLE_PATH,{...created,revision:'9223372036854775808'},h.internal)).status).toBe(400);
    expect(await h.request(DEVICE_PLATFORM_LIFECYCLE_PATH,created,h.internal)).toMatchObject({status:200,body:{data:{eventId:created.eventId,revision:'1',status:'applied'}}});
    expect((await h.request(DEVICE_PLATFORM_LIFECYCLE_PATH,{...created,name:'conflict'},h.internal)).status).toBe(409);
    expect((await h.request(DEVICE_PLATFORM_LIFECYCLE_PATH,event({revision:'3',kind:'venue.updated',previousAccountNamespace:'venue-one'}),h.internal)).status).toBe(409);
    expect(h.calls).toEqual([]);
  }));
});

describe('device registry / real PostgreSQL 17', () => {
  test('runtime has no DDL/preservation access, no automatic enrollment, and requires explicit owner permission', async () => database(async f => {
    expect((await f.admin.query('SELECT * FROM device_screens')).rows).toEqual([]);
    expect(() => new PostgresDeviceRegistry(f.uow, {} as DevicePorts, f.protection)).toThrow();
    await expect(f.registry.bindTvScreen(null, { deviceId: 'screen-A', pairToken: 'fixture', screenNumber: 2 }, 'venue-one')).rejects.toMatchObject({ status: 403 });
    await expect(f.registry.listTvScreens(null, 'venue-one')).rejects.toMatchObject({ status: 403 });
    await expect(f.pool.query('SELECT * FROM device_import_preservation')).rejects.toMatchObject({ code: '42501' });
    await expect(f.pool.query('CREATE TABLE forbidden(id integer)')).rejects.toMatchObject({ code: '42501' });
    const identity = (await f.pool.query('SELECT rolsuper,rolcreatedb,rolcreaterole FROM pg_roles WHERE rolname=current_user')).rows[0];
    expect(identity).toEqual({ rolsuper: false, rolcreatedb: false, rolcreaterole: false });
  }));

  test('retains five physical screen slots, 2/4 horizontal, legacy DTO fields and private credentials', async () => database(async f => {
    const first = await f.enroll();
    expect(first).toMatchObject({ deviceId: 'screen-A', screenNumber: 2, orientation: 'HORIZONTAL', online: true, accountNamespace: 'venue-one', playbackState: 'IDLE', platform: 'tv-android' });
    expect(first).not.toHaveProperty('pairToken'); expect(first).not.toHaveProperty('id');
    const list = await f.registry.listTvScreens('owner', 'venue-one');
    expect(list.screens.map(s => s.orientation)).toEqual(['VERTICAL','HORIZONTAL','VERTICAL','HORIZONTAL','VERTICAL']);
    expect(list.screens).toHaveLength(5);
    expect(list.screens[0]).not.toHaveProperty('accountNamespace');
    expect(list.screens[1]).toEqual(first);
    expect((await f.registry.listTvDevices('owner', { venueId: 'v1' })).devices[0]).toMatchObject({ venueId: 'v1', venueName: 'Venue One', bindingState: 'BOUND' });
    const credentials = (await f.admin.query('SELECT * FROM device_pair_credentials')).rows;
    expect(JSON.stringify(credentials)).not.toContain('fixture-pair-A');
    expect(credentials[0].pair_digest).toMatch(/^[a-f0-9]{64}$/);
    await expect(f.registry.listTvDevices('owner', { venueId: 'unknown' })).rejects.toMatchObject({ status: 404 });
  }));

  test('concurrent different devices cannot occupy the same physical slot; losers roll back completely', async () => database(async f => {
    const results = await Promise.allSettled(Array.from({ length: 12 }, (_, i) => f.enroll(`device-${i}`, 2, 'venue-one', `pair-${i}`)));
    expect(results.filter(r => r.status === 'fulfilled')).toHaveLength(1);
    for (const result of results) if (result.status === 'rejected') expect(result.reason).toMatchObject({ code: 'DEVICE_OR_SLOT_CONFLICT', status: 409 });
    for (const table of ['device_screens','device_pair_credentials','device_binding_history']) {
      expect(Number((await f.admin.query(`SELECT count(*) FROM ${table}`)).rows[0].count)).toBe(1);
    }
    expect((await f.admin.query('SELECT * FROM device_jobs')).rows).toEqual([]);
    await f.enroll('another-venue', 2, 'venue-two', 'another-pair');
    expect(Number((await f.admin.query('SELECT count(*) FROM device_screens')).rows[0].count)).toBe(2);
  }));

  test('same-device enrollment is serialized and wrong credentials cannot replace its secret or binding', async () => database(async f => {
    await Promise.all(Array.from({ length: 8 }, () => f.enroll()));
    expect(Number((await f.admin.query('SELECT count(*) FROM device_screens')).rows[0].count)).toBe(1);
    await expect(f.enroll('screen-A', 4, 'venue-one', 'wrong')).rejects.toMatchObject({ status: 403 });
    expect((await f.registry.listTvScreens('owner', 'venue-one')).screens[1].deviceId).toBe('screen-A');
    expect(await f.registry.authenticateTvDiagnosticUpload('device', headers())).toEqual({ deviceId: 'screen-A', accountNamespace: 'venue-one', screenNumber: 2, appVersion: '1.0' });
    for (const invalid of [headers('wrong'), headers('', 'venue-one'), headers('fixture-pair-A', 'venue-two'), headers('fixture-pair-A','venue-one','4')]) {
      await expect(f.registry.authenticateTvDiagnosticUpload('device', invalid)).rejects.toMatchObject({ status: 403 });
    }
    await expect(f.registry.authenticateTvDiagnosticUpload(null, headers())).rejects.toMatchObject({ status: 403 });
  }));

  test('pair-bind requires an existing unbound device and exact token; reassign preserves device identity/history', async () => database(async f => {
    await f.enroll('screen-A', 0, '', 'fixture-pair-A');
    for (const token of ['', 'wrong']) await expect(f.registry.bindTvScreenByPairing('owner', { deviceId: 'screen-A', screenNumber: 2, pairToken: token }, 'venue-one')).rejects.toMatchObject({ status: 403 });
    await expect(f.registry.bindTvScreenByPairing('owner', { deviceId: 'unknown', screenNumber: 2, pairToken: 'fixture' }, 'venue-one')).rejects.toMatchObject({ status: 409 });
    await f.registry.bindTvScreenByPairing('owner', { deviceId: 'screen-A', screenNumber: 2, pairToken: 'fixture-pair-A' }, 'venue-one');
    const id = (await f.admin.query('SELECT id FROM device_screens')).rows[0].id;
    const moved = await f.registry.reassignTvScreen('owner', { deviceId: 'screen-A', screenNumber: 4 }, 'venue-two');
    expect(moved).toMatchObject({ screenNumber: 4, orientation: 'HORIZONTAL', accountNamespace: 'venue-two', previousAccountNamespace: 'venue-one', previousScreenNumber: 2 });
    expect((await f.admin.query('SELECT id FROM device_screens')).rows[0].id).toBe(id);
    expect((await f.admin.query('SELECT action FROM device_binding_history ORDER BY id')).rows.map(r => r.action)).toEqual(['bind','pair-bind','reassign']);
    expect((await f.admin.query("SELECT count(*) FROM device_jobs WHERE status='pending'")).rows[0].count).toBe('1');
  }));

  test('heartbeat persists telemetry, returns authoritative session correction, and cannot create or move a binding', async () => database(async f => {
    await f.enroll();
    f.state.session = { id: 'session-1', version: 3, state: 'PREVIEW', scheduleId: '22' };
    f.advance(1000);
    const response = await f.registry.heartbeatTvScreen('device', { deviceId: 'screen-A', pairToken: 'fixture-pair-A', accountNamespace: 'venue-one', screenNumber: 2,
      playbackState: 'IDLE', playbackSessionId: 'session-1', sessionVersion: 3, previewMode: false, cacheBytes: 123, cacheFileCount: 2 });
    expect(response).toMatchObject({ cacheBytes: 123, cacheFileCount: 2, serverNowMs: f.now(), sessionOutdated: true, session: f.state.session });
    expect((await f.registry.heartbeatTvScreen('device', { deviceId: 'screen-A', pairToken: 'fixture-pair-A', playbackState: 'PREVIEW', previewMode: true,
      playbackSessionId: 'session-1', sessionVersion: 3 })).sessionOutdated).toBe(false);
    await expect(f.registry.heartbeatTvScreen('device', { deviceId: 'screen-A', pairToken: 'fixture-pair-A', screenNumber: 4 })).rejects.toMatchObject({ status: 403 });
    await expect(f.registry.heartbeatTvScreen('device', { deviceId: 'unknown', pairToken: 'fixture' })).rejects.toMatchObject({ status: 404 });
    f.advance(35001);
    expect((await f.registry.listTvDevices('owner', { onlineOnly: true })).devices).toEqual([]);
  }));

  test('unbind revokes old diagnostic/heartbeat/pair credentials and requires explicit fresh enrollment', async () => database(async f => {
    await f.enroll();
    await f.registry.requestDeviceTask('owner', 'clear-cache', { deviceId: 'screen-A' }, 'venue-one');
    const removed = await f.registry.unbindTvScreen('owner', { deviceId: 'screen-A' }, 'venue-one');
    expect(removed).toMatchObject({ accountNamespace: '', screenNumber: 0, previousAccountNamespace: 'venue-one', previousScreenNumber: 2, playbackState: 'IDLE' });
    await expect(f.registry.authenticateTvDiagnosticUpload('device', headers())).rejects.toMatchObject({ status: 403 });
    await expect(f.registry.heartbeatTvScreen('device', { deviceId: 'screen-A', pairToken: 'fixture-pair-A' })).rejects.toMatchObject({ status: 403 });
    await expect(f.registry.bindTvScreenByPairing('owner', { deviceId: 'screen-A', pairToken: 'fixture-pair-A', screenNumber: 4 }, 'venue-one')).rejects.toMatchObject({ status: 403 });
    await expect(f.enroll('screen-A',0,'','fixture-pair-A')).rejects.toMatchObject({ status: 403 });
    expect((await f.registry.listTvScreens('owner', 'venue-one')).unboundDevices).toHaveLength(1);
    expect((await f.admin.query("SELECT command_type FROM device_jobs WHERE status='pending'")).rows).toEqual([{ command_type: 'unbind_screen' }]);
    await f.enroll('screen-A',0,'','fresh-fixture-pair');
    await f.registry.bindTvScreenByPairing('owner', { deviceId: 'screen-A', pairToken: 'fresh-fixture-pair', screenNumber: 4 }, 'venue-one');
    await expect(f.registry.authenticateTvDiagnosticUpload('device', headers('fixture-pair-A','venue-one','4'))).rejects.toMatchObject({ status: 403 });
    expect(await f.registry.authenticateTvDiagnosticUpload('device', headers('fresh-fixture-pair','venue-one','4'))).toHaveProperty('screenNumber',4);
  }));

  test('device task checks owner permission, authoritative session, online/idle and TV package; stores legacy command payload', async () => database(async f => {
    await f.enroll();
    await expect(f.registry.requestDeviceTask(null, 'clear-cache', { deviceId: 'screen-A' }, 'venue-one')).rejects.toMatchObject({ status: 403 });
    f.state.session = { id: 'active', version: 1, state: 'RUNNING' };
    await expect(f.registry.requestDeviceTask('owner','clear-cache',{ deviceId:'screen-A' },'venue-one')).rejects.toMatchObject({ code:'VENUE_SESSION_ACTIVE' });
    f.state.session = null; f.state.packagePlatform = 'coach';
    await expect(f.registry.requestDeviceTask('owner','install-package',{ deviceId:'screen-A', packageId:11 },'venue-one')).rejects.toMatchObject({ code:'PACKAGE_NOT_TV' });
    f.state.packagePlatform = 'tv';
    const install = await f.registry.requestDeviceTask('owner','install-package',{ deviceId:'screen-A', packageId:11 },'venue-one');
    expect(install.command).toMatchObject({ type:'install_app_update', deviceId:'screen-A', screenNumber:2, packageId:11, downloadUrl:'/api/app-packages/files/test.apk', checksum:'fixture-checksum' });
    const clear = await f.registry.requestDeviceTask('owner','clear-cache',{ deviceId:'screen-A' },'venue-one');
    expect(clear.command.type).toBe('clear_cache'); expect(clear.status).toBe('pending');
    expect(JSON.parse((await f.admin.query('SELECT payload FROM device_jobs WHERE id=$1',[install.jobId])).rows[0].payload)).toEqual(install.command);
    f.advance(35001);
    await expect(f.registry.requestDeviceTask('owner','clear-cache',{ deviceId:'screen-A' },'venue-one')).rejects.toMatchObject({ status:409 });
  }));

  test('transaction rollback restores binding, credentials, history and jobs after a late SQL failure', async () => database(async f => {
    await f.enroll();
    await f.registry.requestDeviceTask('owner','clear-cache',{deviceId:'screen-A'},'venue-one');
    const before = (await f.admin.query('SELECT * FROM device_screens')).rows;
    await f.admin.query("ALTER TABLE device_binding_history ADD CONSTRAINT test_failure CHECK(action <> 'unbind')");
    await expect(f.registry.unbindTvScreen('owner',{deviceId:'screen-A'},'venue-one')).rejects.toMatchObject({ code:'23514' });
    expect((await f.admin.query('SELECT * FROM device_screens')).rows).toEqual(before);
    expect((await f.admin.query('SELECT revoked FROM device_pair_credentials')).rows[0].revoked).toBe(false);
    expect((await f.admin.query('SELECT action FROM device_binding_history')).rows).toEqual([{ action:'bind' }]);
    expect((await f.admin.query('SELECT status FROM device_jobs')).rows).toEqual([{status:'pending'}]);
    expect(await f.registry.authenticateTvDiagnosticUpload('device',headers())).toHaveProperty('deviceId','screen-A');
  }));

  test('dependency failures are 503, not auth errors or fabricated session data; heartbeat remains unchanged', async () => database(async f => {
    await f.enroll();
    const before = (await f.admin.query('SELECT * FROM device_screens')).rows;
    f.state.failSession = true;
    await expect(f.registry.heartbeatTvScreen('device',{deviceId:'screen-A',pairToken:'fixture-pair-A',cacheBytes:999})).rejects.toMatchObject({ status:503 });
    expect((await f.admin.query('SELECT * FROM device_screens')).rows).toEqual(before);
    f.state.failSession = false; f.state.failVenue = true;
    await expect(f.registry.reassignTvScreen('owner',{deviceId:'screen-A',screenNumber:4},'venue-two')).rejects.toMatchObject({ status:503 });
  }));

  test('explicit import preserves original numeric IDs/tvScreenID, credentials, binding history and restart data', async () => database(async f => {
    const maintenance = f.make(true);
    const source = { id: 731, tvScreenID:'legacy-tv-007', deviceId:'screen-A', accountNamespace:'venue-one', screenNumber:2,
      previousAccountNamespace:'venue-two', previousScreenNumber:4, pairToken:'fixture-pair-A', pairUpdatedAt:'2026-12-01T01:00:00.000Z',
      lastSeenAt:new Date(f.now()).toISOString(), boundAt:'2026-12-01T01:00:00.000Z', appVersion:'1.0', playbackState:'IDLE', unknownField:'preserved-private-value' };
    const legacyHistory = [{deviceId:'screen-A',action:'legacy-bind',fromNamespace:'venue-two',fromScreen:4,toNamespace:'venue-one',toScreen:2,
      occurredAt:'2026-12-01T01:00:00.000Z',revision:'0'}];
    await expect(maintenance.importer.importSnapshot('owner',[source])).rejects.toMatchObject({status:403});
    expect(await maintenance.importer.importSnapshot('migration',[source],legacyHistory)).toEqual({screens:1,bindingHistory:1});
    const row = (await f.admin.query('SELECT * FROM device_screens')).rows[0];
    expect(row).toMatchObject({id:'731',legacy_tv_screen_id:'legacy-tv-007',legacy_tv_screen_id_type:'string'});
    expect(JSON.stringify((await f.admin.query('SELECT * FROM device_import_preservation')).rows)).not.toContain('preserved-private-value');
    expect(await maintenance.importer.readPreservedSnapshot('migration','screen-A')).toEqual(source);
    expect((await f.admin.query('SELECT action FROM device_binding_history ORDER BY id')).rows).toEqual([{action:'import'},{action:'legacy-bind'}]);
    await f.uow.close();
    const restarted = f.make();
    expect(await restarted.registry.authenticateTvDiagnosticUpload('device',headers())).toHaveProperty('deviceId','screen-A');
    expect((await restarted.registry.listTvScreens('owner','venue-one')).screens[1]).toMatchObject({boundAt:source.boundAt,previousScreenNumber:4});
    await restarted.registry.bindTvScreen('owner',{deviceId:'after-import',screenNumber:4,pairToken:'new-fixture'},'venue-one');
    expect(Number((await f.admin.query("SELECT id FROM device_screens WHERE device_id='after-import'")).rows[0].id)).toBeGreaterThan(731);
    expect((await f.admin.query('SELECT * FROM device_jobs')).rows).toHaveLength(0);
  }));

  test('invalid import rolls back every table; collision does not overwrite existing credentials', async () => database(async f => {
    const importer = f.make(true).importer;
    const source = {id:44,deviceId:'screen-A',accountNamespace:'venue-one',screenNumber:2,pairToken:'fixture-pair-A'};
    await expect(importer.importSnapshot('migration',[source,{...source,id:45,deviceId:'screen-B'}])).rejects.toMatchObject({code:'23505'});
    for(const table of ['device_screens','device_pair_credentials','device_import_preservation','device_binding_history']) expect((await f.admin.query(`SELECT * FROM ${table}`)).rows).toEqual([]);
    await importer.importSnapshot('migration',[source]);
    await expect(importer.importSnapshot('migration',[{...source,pairToken:'wrong'}])).rejects.toMatchObject({code:'IMPORT_COLLISION'});
    expect(await f.registry.authenticateTvDiagnosticUpload('device',headers())).toHaveProperty('deviceId','screen-A');
  }));

  test('permission is rechecked with locked source and destination scope; revocation denies every write', async () => database(async f => {
    await f.enroll();
    const seen: unknown[] = [];
    f.ports.permissions.authorize = async (_actor, _action, scope) => {
      seen.push(scope);
      return scope.accountNamespace !== 'venue-one';
    };
    await expect(f.registry.reassignTvScreen('owner',{deviceId:'screen-A',screenNumber:4},'venue-two')).rejects.toMatchObject({status:403});
    expect(seen.at(-1)).toMatchObject({accountNamespace:'venue-one',screenNumber:2,targetAccountNamespace:'venue-two',targetScreenNumber:4});
    expect((await f.admin.query('SELECT account_namespace,screen_number FROM device_screens')).rows).toEqual([{account_namespace:'venue-one',screen_number:2}]);
    f.ports.permissions.authorize = async () => false;
    await expect(f.registry.unbindTvScreen('owner',{deviceId:'screen-A'},'venue-one')).rejects.toMatchObject({status:403});
    await expect(f.registry.heartbeatTvScreen('device',{deviceId:'screen-A',pairToken:'fixture-pair-A'})).rejects.toMatchObject({status:403});
  }));

  test('concurrent heartbeat/unbind cannot resurrect assignment or credential; pending tasks survive pool restart', async () => database(async f => {
    await f.enroll();
    const task = await f.registry.requestDeviceTask('owner','clear-cache',{deviceId:'screen-A'},'venue-one');
    await f.uow.close();
    const restarted = f.make();
    expect((await f.admin.query('SELECT status FROM device_jobs WHERE id=$1',[task.jobId])).rows).toEqual([{status:'pending'}]);
    const results = await Promise.allSettled([
      restarted.registry.heartbeatTvScreen('device',{deviceId:'screen-A',pairToken:'fixture-pair-A',accountNamespace:'venue-one',screenNumber:2}),
      restarted.registry.unbindTvScreen('owner',{deviceId:'screen-A'},'venue-one'),
    ]);
    expect(results[1].status).toBe('fulfilled');
    expect((await f.admin.query('SELECT account_namespace,screen_number FROM device_screens')).rows).toEqual([{account_namespace:'',screen_number:0}]);
    expect((await f.admin.query('SELECT revoked FROM device_pair_credentials')).rows[0].revoked).toBe(true);
    expect((await f.admin.query('SELECT status FROM device_jobs WHERE id=$1',[task.jobId])).rows).toEqual([{status:'cancelled'}]);
  }));

  test('admin assignment persists original source and topic fanout without publishing or accepting client package URLs', async () => database(async f => {
    await f.enroll();
    await f.registry.reassignTvScreen('owner',{deviceId:'screen-A',screenNumber:4},'venue-two','admin-web');
    const pending = (await f.admin.query("SELECT account_namespace,payload FROM device_jobs WHERE status='pending' ORDER BY account_namespace")).rows;
    expect(pending.map(row=>row.account_namespace)).toEqual(['__unbound__','venue-one','venue-two']);
    expect(pending.every(row=>JSON.parse(row.payload).source === 'admin-web')).toBe(true);
    const task = await f.registry.requestDeviceTask('owner','install-package',{deviceId:'screen-A',packageId:11,downloadUrl:'http://attacker.invalid',checksum:'forged'},'venue-two');
    expect(task.command).toMatchObject({downloadUrl:'/api/app-packages/files/test.apk',checksum:'fixture-checksum'});
  }));
});

describe('device owner HTTP / real PostgreSQL contracts', () => {
  test('all twelve gateway device routes retain envelopes, aliases and physical screen meaning', async () => database(async f => {
    const h = await httpFixture(f);
    const adminScreens = await h.request('/api/admin/venues/v1/screens',undefined,'admin-token');
    expect(adminScreens.status).toBe(200); expect(adminScreens.body.data.screens).toHaveLength(5);
    expect((await h.request('/api/admin/tv-devices',undefined,'admin-token')).body.data.devices).toEqual([]);
    const deviceHeaders = {authorization:'Basic fixture-device','x-infini-client':'tv-android'};
    const registered = await h.request('/api/tv/screens/bind',{deviceId:'screen-A',screenNumber:2,accountNamespace:'',pairToken:'fixture-pair-A'},'',deviceHeaders);
    expect(registered.status).toBe(200); expect(registered.body).toMatchObject({ok:true,data:{deviceId:'screen-A',screenNumber:0,accountNamespace:''}});
    expect((await h.request('/api/tv/screens/heartbeat',{deviceId:'screen-A',screenNumber:0,pairToken:'fixture-pair-A'},'',deviceHeaders)).body.data).toMatchObject({sessionOutdated:false,session:null});
    const paired = await h.request('/api/tv/screens/pair-bind',{deviceId:'screen-A',screenNumber:2,pairToken:'fixture-pair-A'});
    expect(paired.status).toBe(200); expect(paired.body).toMatchObject({ok:true,data:{orientation:'HORIZONTAL',screenNumber:2}});
    const rebound = await h.request('/api/tv/screens/bind',{deviceId:'screen-A',screenNumber:2,pairToken:'fixture-pair-A'},'',deviceHeaders);
    expect(rebound.status).toBe(200); expect(rebound.body.data.accountNamespace).toBe('venue-one');
    const screens = await h.request('/api/tv/screens?accountNamespace=venue-two&venueId=v2');
    expect(screens.status).toBe(200); expect(screens.body.screens[1].deviceId).toBe('screen-A'); expect(screens.body).not.toHaveProperty('data');
    expect((await h.request('/api/tv/screens?venueId=v1',undefined,'admin-token')).body.screens[1].deviceId).toBe('screen-A');
    expect((await h.request('/api/tv/screens?accountNamespace=venue-one',undefined,'admin-token')).body.screens[1].deviceId).toBe('screen-A');
    const moved = await h.request('/api/tv/screens/reassign',{deviceId:'screen-A',screenNumber:4});
    expect(moved.status).toBe(200); expect(moved.body.data).toMatchObject({screenNumber:4,orientation:'HORIZONTAL'});
    const clear = await h.request('/api/tv/screens/clear-cache',{screenNumber:4});
    expect(clear.status).toBe(200); expect(clear.body).toMatchObject({ok:true,data:{topic:'fixture/venue-one',payload:{type:'clear_cache'}}});
    expect(clear.body.data).not.toHaveProperty('jobId'); expect(clear.body.data).not.toHaveProperty('status');
    const install = await h.request('/api/tv/screens/install-package',{deviceId:'screen-A',packageId:11});
    expect(install.status).toBe(200); expect(install.body.data).toMatchObject({payload:{type:'install_app_update'},package:{id:11,platform:'tv'}});
    const unbound = await h.request('/api/admin/tv-devices/unbind',{deviceId:'screen-A'},'admin-token');
    expect(unbound.status).toBe(200); expect(unbound.body.data.screenNumber).toBe(0); expect(unbound.body).not.toHaveProperty('ok');
    await h.request('/api/tv/screens/bind',{deviceId:'screen-A',screenNumber:2,pairToken:'fresh-fixture-pair'},'',deviceHeaders);
    const adminBound = await h.request('/api/admin/tv-devices/bind',{deviceId:'screen-A',venueId:'v1',screenNumber:2},'admin-token');
    expect(adminBound.status).toBe(200); expect(adminBound.body.data.screenNumber).toBe(2); expect(adminBound.body).not.toHaveProperty('ok');
    expect((await h.request('/api/admin/tv-devices?venueId=v1&online=1',undefined,'admin-token')).body.data.devices).toHaveLength(1);
    const removed = await h.request('/api/tv/screens/unbind',{screenNumber:2});
    expect(removed.status).toBe(200); expect(removed.body).toMatchObject({ok:true,data:{screenNumber:0,accountNamespace:''}});
    const expected = GATEWAY_ROUTES.filter(r=>r.owner==='device').map(r=>`${r.method} ${r.path}`).sort();
    expect([...DEVICE_HTTP_ROUTES].sort()).toEqual(expected); expect([...h.seen].sort()).toEqual(expected);
  }));

  test('legacy unauthenticated/admin errors and explicit device authentication fail closed without identity-header spoofing', async () => database(async f => {
    const h = await httpFixture(f);
    const denied = await h.request('/api/tv/screens',undefined,'',{'x-internal-identity':'admin'});
    expect(denied.status).toBe(403); expect(denied.body).toEqual({code:403,message:'登录已失效，请重新登录。',msg:'登录已失效，请重新登录。'});
    expect((await h.request('/api/admin/tv-devices')).status).toBe(403);
    expect((await h.request('/api/tv/screens/bind',{deviceId:'screen-A',screenNumber:2,pairToken:'fixture-pair-A'},'')).status).toBe(403);
    expect((await f.admin.query('SELECT * FROM device_screens')).rows).toEqual([]);
    await f.enroll();
    const wrong = await h.request('/api/tv/screens/heartbeat',{deviceId:'screen-A',screenNumber:2,pairToken:'wrong'},'',{authorization:'Basic fixture-device'});
    expect(wrong.status).toBe(403);
    expect((await h.request('/api/tv/screens?venueId=v2')).body.screens[1].deviceId).toBe('screen-A');
    expect((await h.request('/api/admin/venues/missing/screens',undefined,'admin-token')).status).toBe(404);
    expect((await h.request('/api/not-device',undefined,'')).body).toBe('not handled');
  }));

  test('asynchronous browser auth keeps CSRF, client cookie isolation, session change and expiry behavior', async () => database(async f => {
    const h = await httpFixture(f);
    const browser = {'x-infini-client':'coach-web',cookie:'infini-session-coach-web=coach-cookie',origin:h.base,'x-infini-session':'browser-id'};
    expect((await h.request('/api/tv/screens',undefined,'',browser)).status).toBe(200);
    expect((await h.request('/api/tv/screens',undefined,'',{...browser,origin:'https://other.invalid'})).body.code).toBe('CSRF_REJECTED');
    expect((await h.request('/api/tv/screens',undefined,'',{...browser,'x-infini-session':'old-session'})).status).toBe(409);
    const expired = await h.request('/api/tv/screens',undefined,'',{...browser,cookie:'infini-session-admin-web=coach-cookie'});
    expect(expired.status).toBe(401); expect(expired.body.code).toBe('SESSION_EXPIRED');
  }));

  test('internal reads/diagnostic verification require a service-token operation grant, never browser/bearer user identity', async () => database(async f => {
    await f.enroll(); const h = await httpFixture(f);
    for(const route of ['/internal/device/screens?accountNamespace=venue-one','/internal/device/lookup?deviceId=screen-A',
      '/internal/device/operations/00000000-0000-0000-0000-000000000000/jobs']) {
      expect((await h.request(route,undefined,'admin-token')).status).toBe(403);
      expect((await h.request(route,undefined,'',{'x-service-identity':'trusted'})).status).toBe(403);
    }
    const found = await h.request('/internal/device/lookup?deviceId=screen-A',undefined,'lookup-service-fixture');
    expect(found.status).toBe(200); expect(found.body.data.deviceId).toBe('screen-A'); expect(found.body.data).not.toHaveProperty('pairToken');
    expect((await h.request('/internal/device/screens?accountNamespace=venue-one',undefined,'lookup-service-fixture')).status).toBe(403);
    expect((await h.request('/internal/device/screens?accountNamespace=venue-one',undefined,'internal-service-fixture')).body.screens).toHaveLength(5);
    expect((await h.request('/internal/device/diagnostics/authenticate',{headers:headers()},'admin-token')).status).toBe(403);
    const diagnostic = await h.request('/internal/device/diagnostics/authenticate',{headers:headers()},'internal-service-fixture');
    expect(diagnostic.status).toBe(200); expect(diagnostic.body.data).toMatchObject({deviceId:'screen-A',screenNumber:2});
    expect((await h.request('/internal/device/diagnostics/authenticate',{headers:headers('wrong')},'internal-service-fixture')).status).toBe(403);
    expect((await h.request('/api/admin/tv-devices',undefined,'internal-service-fixture')).status).toBe(403);
    await h.request('/api/tv/screens/clear-cache',{deviceId:'screen-A'});
    const id = (await f.admin.query('SELECT operation_id FROM device_jobs LIMIT 1')).rows[0].operation_id;
    expect((await h.request(`/internal/device/operations/${id}/jobs`,undefined,'internal-service-fixture')).body.data[0]).toMatchObject({operationId:id,status:'sent',commandType:'clear_cache'});
  }));

  test.each(['missing','failed','pending'] as const)('delivery %s cannot fabricate HTTP publish success; admin persistence remains best effort', async mode => database(async f => {
    await f.enroll(); const h = await httpFixture(f,{delivery:mode});
    const response = await h.request('/api/tv/screens/clear-cache',{deviceId:'screen-A'});
    expect(response.status).toBe(mode === 'missing' ? 503 : 502); expect(response.body).not.toHaveProperty('data');
    const jobs = (await f.admin.query('SELECT * FROM device_jobs')).rows;
    expect(jobs).toHaveLength(mode === 'missing' ? 0 : 1);
    const admin = await h.request('/api/admin/tv-devices/unbind',{deviceId:'screen-A'},'admin-token');
    expect(admin.status).toBe(200); expect(admin.body.data.accountNamespace).toBe('');
  }));

  test('delivery timeout and identity/SQL outages are not reported as auth expiry or empty success', async () => database(async f => {
    await f.enroll(); const timeout = await httpFixture(f,{timeout:true});
    expect((await timeout.request('/api/tv/screens/clear-cache',{deviceId:'screen-A'})).status).toBe(502);
    const brokenIdentity = await httpFixture(f,{identityFailure:true});
    expect((await brokenIdentity.request('/api/tv/screens')).status).toBe(503);
    const healthy = await httpFixture(f);
    await f.admin.query('ALTER TABLE device_screens RENAME TO device_screens_unavailable');
    const response = await healthy.request('/api/tv/screens');
    expect(response.status).toBe(503); expect(response.body).not.toHaveProperty('data');
  }));

  test('validation retains legacy bad-request/conflict/not-found envelopes and explicit operation migration is repeatable', async () => database(async f => {
    const h = await httpFixture(f); await f.enroll();
    expect(await h.request('/api/tv/screens/reassign',{deviceId:'screen-A',screenNumber:7})).toMatchObject({status:400,body:{message:'屏幕序号无效。'}});
    expect((await h.request('/api/tv/screens/unbind',{deviceId:'missing'})).status).toBe(404);
    expect(await h.request('/api/tv/screens/install-package',{deviceId:'screen-A',packageId:0})).toMatchObject({status:400,body:{message:'请提供有效的安装包版本。'}});
    f.advance(35001);
    expect(await h.request('/api/tv/screens/clear-cache',{deviceId:'screen-A'})).toMatchObject({status:409,body:{message:'屏幕当前离线，暂时无法执行清缓存。'}});
    const invalid = await fetch(h.base+'/api/tv/screens/unbind',{method:'POST',headers:{authorization:'Bearer coach-token','content-type':'application/json'},body:'{'});
    expect(invalid.status).toBe(400); await invalid.text();
    f.advance(-35001);
    const queued = await f.registry.requestDeviceTask('owner','clear-cache',{deviceId:'screen-A'},'venue-one');
    await f.admin.query('ALTER TABLE device_jobs DROP COLUMN operation_id');
    const migration = await readFile(new URL('../src/services/device-registry/migrations/002_operation_id.sql',import.meta.url),'utf8');
    await f.admin.query(migration); await f.admin.query(migration);
    expect((await f.admin.query('SELECT operation_id,status FROM device_jobs WHERE id=$1',[queued.jobId])).rows).toEqual([{operation_id:queued.jobId,status:'pending'}]);
  }));

  test('late identity results cannot write after a timeout; service authorization failures remain 503', async () => database(async f => {
    const h = await httpFixture(f,{identityDelay:80,timeout:true});
    const denied = await h.request('/api/tv/screens',undefined,'invalid-token');
    expect(denied.status).toBe(503);
    await new Promise(resolve=>setTimeout(resolve,100));
    expect((await h.request('/unrelated',undefined,'')).body).toBe('not handled');
    const service = await httpFixture(f,{serviceFailure:true});
    expect((await service.request('/internal/device/lookup?deviceId=screen-A',undefined,'internal-service-fixture')).status).toBe(503);
  }));

  test('bounded JSON body rejects over-limit writes before registry mutation and required identity ports cannot be omitted', async () => database(async f => {
    const h = await httpFixture(f,{bodyLimit:32});
    expect(()=>createDeviceHttpHandler({...h.config,deviceIdentity:undefined} as unknown as DeviceHttpConfig)).toThrow();
    expect(()=>createDeviceHttpHandler({...h.config,serviceAuthorization:undefined} as unknown as DeviceHttpConfig)).toThrow();
    const result = await h.request('/api/tv/screens/bind',{deviceId:'screen-A',screenNumber:2,pairToken:'fixture-pair-A'},'',{authorization:'Basic fixture-device'});
    expect(result.status).toBe(413);
    expect((await f.admin.query('SELECT * FROM device_screens')).rows).toEqual([]);
  }));
});
