import type { OwnerApplication, OwnerContext } from '../service-runtime/context.js';
import { requiredConfiguration } from '../service-runtime/config.js';
import { PLATFORM_RPC } from '../service-runtime/contracts.js';
import { requireInternalCredential, ServiceDependencyError, validateInternalToken } from '../service-runtime/internal.js';
import { isSuperAdminActor, type IdentityPort, type PublicActor } from '../service-runtime/identity.js';
import { createOpsDatabaseStatusHandler } from '../ops-api/database-status.js';
import { DeviceCredentialProtection, namespace, text } from './model.js';
import { PostgresDeviceRegistry } from './service.js';
import { createDeviceHttpHandler } from './http.js';
import { createDeviceInternalHandler } from './http-internal.js';
import { DeviceJobDispatch } from './dispatch.js';
import { createDeviceDispatchHandler } from './http-dispatch.js';
import { DeviceVenueLifecycle, createDeviceVenueLifecycleHandler } from './venue-lifecycle.js';
import type { DevicePackage, DevicePorts, DeviceSession, DeviceVenue } from './ports.js';

export const DEVICE_DEPENDENCY_RPC = Object.freeze({
  venue: PLATFORM_RPC.venue, currentSession:'/internal/coach/current', package:'/internal/asset/package',
});

function venueDto(value: unknown): DeviceVenue | null {
  if(value === null) return null;
  const v = value as Partial<DeviceVenue>;
  if(!v || typeof v.id !== 'string' || !v.id || typeof v.name !== 'string' || !namespace(v.accountNamespace)) throw new ServiceDependencyError();
  if(v.enabled !== undefined && typeof v.enabled !== 'boolean') throw new ServiceDependencyError();
  // Platform's existing read DTO has no enabled field: returned records exist;
  // withdrawn venues must be returned as null by that authoritative endpoint.
  return {id:v.id,name:v.name,accountNamespace:namespace(v.accountNamespace),enabled:v.enabled !== false};
}

/** Read-only dependencies, independently contract-testable before delivery exists. */
export function createDeviceRemotePorts(ctx: Pick<OwnerContext,'rpc'>): Omit<DevicePorts,'permissions'> {
  const platform = ctx.rpc('platform'), coach = ctx.rpc('coach'), asset = ctx.rpc('asset');
  return {
    venues:{
      async byId(id) { return venueDto(await platform.call(DEVICE_DEPENDENCY_RPC.venue,{venueId:id})); },
      async byNamespace(ns) { return venueDto(await platform.call(DEVICE_DEPENDENCY_RPC.venue,{namespace:ns})); },
    },
    sessions:{async current(ns) {
      const value = await coach.call<DeviceSession | null>(DEVICE_DEPENDENCY_RPC.currentSession,{accountNamespace:ns});
      if(value === null) return null;
      if(!value || typeof value.id !== 'string' || !value.id || !Number.isSafeInteger(value.version) || value.version < 1 ||
          !['PREVIEW','SCHEDULED','RUNNING','PAUSED','ENDED','TERMINATED'].includes(value.state)) throw new ServiceDependencyError();
      return value;
    }},
    packages:{async byId(id) {
      const value = await asset.call<DevicePackage | null>(DEVICE_DEPENDENCY_RPC.package,{id});
      if(value === null) return null;
      if(!value || value.id !== id || !Number.isFinite(value.sizeBytes) || value.sizeBytes < 0 ||
          ['platform','version','label','filename','checksum','downloadPath'].some(key=>typeof value[key] !== 'string')) throw new ServiceDependencyError();
      return value;
    }},
  };
}

/** Runtime factory only: no schema creation, JSON fallback or pool ownership. */
export async function createDeviceOwner(ctx: OwnerContext): Promise<OwnerApplication> {
  if(ctx.config.name !== 'device' || !ctx.uow) throw new Error('Device owner requires its PostgreSQL unit of work');
  if(!ctx.identity?.login || !ctx.identity.resolve || !ctx.identity.resolveBearer || !ctx.identity.logout) throw new Error('Device owner requires explicit identity ports');
  const env = {...ctx.config.env}, token = ctx.config.internalToken;
  validateInternalToken(token);
  const keyHex = requiredConfiguration(env,'INFINI_DEVICE_CREDENTIAL_KEY_HEX');
  const keyId = requiredConfiguration(env,'INFINI_DEVICE_CREDENTIAL_KEY_ID');
  if(!/^[a-f0-9]{64}$/i.test(keyHex)) throw new Error('Invalid INFINI_DEVICE_CREDENTIAL_KEY_HEX');
  if(!/^[A-Za-z0-9._-]{1,128}$/.test(keyId) || /placeholder|change.?me|replace.?me/i.test(keyId)) throw new Error('Invalid INFINI_DEVICE_CREDENTIAL_KEY_ID');
  const protection = new DeviceCredentialProtection(Buffer.from(keyHex,'hex'),keyId);
  const remote = createDeviceRemotePorts(ctx);
  const uow = ctx.uow;
  const users = new WeakSet<object>();
  const presenceGrants = new WeakMap<object,string>();
  const trustedServicePrincipal = Object.freeze({kind:'device-internal-read'});
  const identity: IdentityPort = {
    login:(...args)=>ctx.identity.login(...args), resolve:(...args)=>ctx.identity.resolve(...args), logout:(...args)=>ctx.identity.logout(...args),
    async resolveBearer(...args) {
      const user = await ctx.identity.resolveBearer(...args);
      if(user) users.add(user);
      return user;
    },
  };
  const venues = remote.venues;
  const ports: DevicePorts = {
    ...remote,
    permissions:{async authorize(actor,action,scope) {
      if(actor === trustedServicePrincipal) return action === 'lookup';
      if(!actor || typeof actor !== 'object') return false;
      const deviceId = presenceGrants.get(actor);
      if(deviceId) return action === 'legacy-presence' && scope.deviceId === deviceId;
      if(!users.has(actor) || ['import','legacy-presence'].includes(action)) return false;
      const user = actor as PublicActor;
      if(isSuperAdminActor(user)) return true;
      if(user.role !== 'venue' || !text(user.venueId) || action === 'list-devices') return false;
      const own = await venues.byId(text(user.venueId));
      if(!own || !own.enabled || namespace(user.accountNamespace) !== own.accountNamespace) return false;
      if(scope.venueId && scope.venueId !== own.id) return false;
      const scopes = [scope.accountNamespace,scope.targetAccountNamespace,
        !scope.accountNamespace ? scope.previousAccountNamespace : ''].filter(Boolean);
      return scopes.every(ns=>namespace(ns) === own.accountNamespace);
    }},
  };
  const registry = new PostgresDeviceRegistry(uow,ports,protection);
  const deliveryWaitMs=env.INFINI_DEVICE_DELIVERY_TIMEOUT_MS===undefined ? 4000 : Number(env.INFINI_DEVICE_DELIVERY_TIMEOUT_MS);
  const dispatch=new DeviceJobDispatch(uow,ports,env.MQTT_TOPIC_CONTROL || 'infini/tv/control',deliveryWaitMs);
  const authorizeInternal = (req: Parameters<typeof requireInternalCredential>[0]) => requireInternalCredential(req,token);
  const internal = createDeviceInternalHandler(registry,authorizeInternal,trustedServicePrincipal);
  // Explicit method facade keeps authenticated console writes on the normal
  // registry path; only the two installed-client report routes use legacy policy.
  const httpRegistry = {
    bindTvScreen:(actor,payload,ns,source,operationId)=>actor && typeof actor === 'object' && presenceGrants.has(actor)
      ? registry.reportLegacyTvPresence(actor,payload,false) : registry.bindTvScreen(actor,payload,ns,source,operationId),
    heartbeatTvScreen:(actor,payload)=>registry.reportLegacyTvPresence(actor,payload,true),
    bindTvScreenByPairing:registry.bindTvScreenByPairing.bind(registry),reassignTvScreen:registry.reassignTvScreen.bind(registry),
    unbindTvScreen:registry.unbindTvScreen.bind(registry),listTvScreens:registry.listTvScreens.bind(registry),
    listTvDevices:registry.listTvDevices.bind(registry),authenticateTvDiagnosticUpload:registry.authenticateTvDiagnosticUpload.bind(registry),
    requestDeviceTask:registry.requestDeviceTask.bind(registry),findVenueById:registry.findVenueById.bind(registry),
    findTvScreen:registry.findTvScreen.bind(registry),listOperationJobs:registry.listOperationJobs.bind(registry),
  } satisfies import('./http.js').DeviceHttpRegistry;
  const publicHandler = createDeviceHttpHandler({registry:httpRegistry,identity,delivery:dispatch,dependencyTimeoutMs:Math.max(5000,deliveryWaitMs+1000),
    serviceAuthorization:{async authorize(){return null;}},
    deviceIdentity:{async authenticate(_req,payload) {
      const deviceId = text(payload.deviceId);
      if(!deviceId || deviceId.length > 191) return null;
      const principal = Object.freeze({kind:'legacy-public-presence'});
      presenceGrants.set(principal,deviceId);
      return principal;
    }},
  });
  const readiness = async () => {
    const health = await uow.healthCheck();
    if(!health.ok) throw new Error('Device PostgreSQL unavailable');
    await uow.transaction(async tx => {
      await tx.query('SELECT id,device_id,binding_revision FROM device_screens LIMIT 0');
      await tx.query('SELECT screen_id,pair_digest,revoked FROM device_pair_credentials LIMIT 0');
      await tx.query('SELECT screen_id,revision FROM device_binding_history LIMIT 0');
      await tx.query('SELECT id,operation_id,status FROM device_jobs LIMIT 0');
      await tx.query('SELECT job_id,state,claim_token,expires_at_ms,receipt FROM device_job_dispatch LIMIT 0');
      await tx.query('SELECT venue_id,revision,event_id,deleted FROM device_venue_lifecycle_state LIMIT 0');
      await tx.query('SELECT event_id,revision,payload_hash FROM device_venue_lifecycle_receipts LIMIT 0');
    });
  };
  await readiness();
  return {handlers:[internal,createDeviceDispatchHandler(dispatch,authorizeInternal),
    createDeviceVenueLifecycleHandler(new DeviceVenueLifecycle(uow),authorizeInternal),createOpsDatabaseStatusHandler(ctx),
    async(req,res,url)=>url.pathname.startsWith('/internal/')?false:publicHandler(req,res,url)],readiness};
}
