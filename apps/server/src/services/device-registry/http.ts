import type { IncomingMessage, ServerResponse } from 'node:http';
import { randomUUID } from 'node:crypto';
import { authenticateOwnerRequest, isSuperAdminActor, type IdentityPort, type PublicActor } from '../service-runtime/identity.js';
import { sendJson } from '../../utils/http.js';
import { namespace, text } from './model.js';
import { DeviceRegistryError, type DevicePayload } from './ports.js';
import type { PostgresDeviceRegistry } from './service.js';

export const DEVICE_HTTP_ROUTES = Object.freeze([
  'GET /api/admin/venues/:value/screens', 'GET /api/admin/tv-devices', 'POST /api/admin/tv-devices/unbind',
  'POST /api/admin/tv-devices/bind', 'GET /api/tv/screens', 'POST /api/tv/screens/bind',
  'POST /api/tv/screens/heartbeat', 'POST /api/tv/screens/pair-bind', 'POST /api/tv/screens/unbind',
  'POST /api/tv/screens/reassign', 'POST /api/tv/screens/clear-cache', 'POST /api/tv/screens/install-package',
]);
export type DeviceInternalOperation = 'screens' | 'lookup' | 'diagnostic-auth' | 'operation-jobs';
export interface DeviceServiceAuthorizationPort {
  /** Verify a service token AND operation grant. Never accept a public cookie/user as service identity. */
  authorize(request: IncomingMessage, operation: DeviceInternalOperation): Promise<{ actor: unknown } | null>;
}
export interface DeviceHttpIdentityPort {
  /** Explicit policy port. A legacy presence grant is NOT authenticated device
   * identity; its registry adapter must limit it to non-control presence writes. */
  authenticate(request: IncomingMessage, payload: Readonly<DevicePayload>, action: 'bind' | 'heartbeat'): Promise<unknown | null>;
}
export interface DeviceDeliveryPort {
  /** Wait for the publisher's successful transport callback and durable receipt,
   * never just queue insertion. Legacy QoS 0 has no Broker PUBACK or TV execution ACK. */
  confirm(actor: unknown, operationId: string, signal: AbortSignal): Promise<{ acknowledged: true; result: Record<string, unknown> }>;
}
export type DeviceHttpRegistry = Pick<PostgresDeviceRegistry, 'bindTvScreen' | 'bindTvScreenByPairing' | 'heartbeatTvScreen' |
  'reassignTvScreen' | 'unbindTvScreen' | 'listTvScreens' | 'listTvDevices' | 'authenticateTvDiagnosticUpload' |
  'requestDeviceTask' | 'findVenueById' | 'findTvScreen' | 'listOperationJobs'>;
export interface DeviceHttpConfig {
  registry: DeviceHttpRegistry;
  identity: IdentityPort;
  deviceIdentity: DeviceHttpIdentityPort;
  serviceAuthorization: DeviceServiceAuthorizationPort;
  delivery?: DeviceDeliveryPort;
  dependencyTimeoutMs?: number;
  maxBodyBytes?: number;
}

function reply(response: ServerResponse, status: number, body: unknown) { sendJson(response, status, body); }
function invalid(message: string): never { throw new DeviceRegistryError(message, 400); }
function screenIssue(body: DevicePayload, heartbeat = false) {
  const number = Number(body.screenNumber);
  if (!Number.isInteger(number) || number < (heartbeat ? 0 : 1) || number > 5) invalid('屏幕序号无效。');
  if (!text(body.deviceId)) invalid('设备 ID 不能为空。');
}
function targetIssue(body: DevicePayload, unbind = false) {
  if (text(body.deviceId)) return;
  const number = Number(body.screenNumber);
  if (!Number.isInteger(number) || number < 1 || number > 5) invalid(unbind ? '解绑屏幕时必须提供 deviceId 或 screenNumber。' : '请提供有效的设备 ID 或屏幕编号。');
}
async function body(request: IncomingMessage, limit: number): Promise<DevicePayload> {
  const buffers: Buffer[] = []; let length = 0;
  for await (const chunk of request.iterator({ destroyOnReturn: false })) {
    length += Buffer.byteLength(chunk);
    if (length > limit) { request.resume(); throw new DeviceRegistryError('请求体过大。', 413); }
    buffers.push(Buffer.from(chunk));
  }
  let result: unknown;
  try { result = JSON.parse(Buffer.concat(buffers).toString('utf8')); } catch { invalid('请求 JSON 无效。'); }
  if (!result || typeof result !== 'object' || Array.isArray(result)) invalid('请求 JSON 无效。');
  return result as DevicePayload;
}
const errors: Record<string, string> = {
  DEVICE_FORBIDDEN: '当前账号没有操作权限。', DEVICE_CREDENTIAL_REJECTED: '设备绑定或凭据无效。',
  DEVICE_IDENTITY_MISMATCH: '设备绑定或凭据无效。', DEVICE_BINDING_MISMATCH: '设备绑定信息不匹配。',
  DEVICE_OR_SLOT_CONFLICT: '当前屏幕编号已被其他设备占用。', VENUE_NOT_AVAILABLE: '场馆不存在。',
  PACKAGE_NOT_FOUND: '没有找到对应的安装包版本。', PACKAGE_NOT_TV: '当前只支持给 TV 端下发 TV 安装包。',
  INVALID_PACKAGE_ID: '请提供有效的安装包版本。', DEVICE_NOT_FOUND: '设备不存在。',
  DEVICE_NOT_PAIRABLE: '绑定失败，请确认设备 ID 与屏幕编号有效。', VENUE_SESSION_ACTIVE: '请先确保场馆课程已结束。',
  DEVICE_NOT_IDLE_ONLINE: '屏幕当前不满足在线待机条件。', DEVICE_REENROLL_REQUIRED: '设备需要重新配对。',
  DEVICE_DEPENDENCY_UNAVAILABLE: '设备服务依赖暂不可用。',
  DEVICE_DISPATCH_IN_FLIGHT: '设备指令正在发送或结果待核实，请稍后再试。',
};

/** No listener, fallback store, inline allow-all permission or MQTT client is created. */
export function createDeviceHttpHandler(config: DeviceHttpConfig) {
  if (!config?.registry || !config.identity?.resolveBearer || !config.identity.resolve || !config.identity.login || !config.identity.logout ||
      !config.deviceIdentity?.authenticate || !config.serviceAuthorization?.authorize) throw new Error('Explicit device HTTP registry and identity ports required');
  const timeout = config.dependencyTimeoutMs ?? 5000, limit = config.maxBodyBytes ?? 1024 * 1024;
  if (!Number.isSafeInteger(timeout) || timeout < 1 || timeout > 2_147_483_647 || !Number.isSafeInteger(limit) || limit < 1) throw new Error('Invalid device HTTP limits');
  const registry = config.registry;
  async function dependency<T>(work: (signal: AbortSignal) => T | Promise<T>, status = 503): Promise<T> {
    const controller = new AbortController(); let timer: ReturnType<typeof setTimeout> | undefined;
    try { return await Promise.race([Promise.resolve().then(() => work(controller.signal)), new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new Error('timeout')), timeout);
    })]); } catch { throw new DeviceRegistryError(status === 502 ? 'MQTT 发布失败。' : 'DEVICE_DEPENDENCY_UNAVAILABLE', status); }
    finally { clearTimeout(timer); controller.abort(); }
  }
  // Bound the pure identity calls, not authenticateOwnerRequest itself: the latter
  // may write a response and must never keep writing after an outer race timed out.
  const identity: IdentityPort = {
    login: (...args) => dependency(() => config.identity.login(...args)),
    resolve: (...args) => dependency(() => config.identity.resolve(...args)),
    logout: (...args) => dependency(() => config.identity.logout(...args)),
    resolveBearer: (...args) => dependency(() => config.identity.resolveBearer(...args)),
  };
  function requireDelivery() {
    if (!config.delivery?.confirm) throw new DeviceRegistryError('DEVICE_DEPENDENCY_UNAVAILABLE',503);
  }
  async function confirm(actor: unknown, operationId: string) {
    requireDelivery();
    const receipt = await dependency(signal => config.delivery!.confirm(actor,operationId,signal),502);
    if (!receipt || receipt.acknowledged !== true || !receipt.result || typeof receipt.result !== 'object' ||
        Array.isArray(receipt.result) || !Object.keys(receipt.result).length || receipt.result.status === 'pending') {
      throw new DeviceRegistryError('MQTT 发布失败。',502);
    }
    return receipt.result;
  }
  async function venue(actor: unknown, id: string) {
    const value = await registry.findVenueById(actor,id);
    if (!value || !value.enabled) throw new DeviceRegistryError('VENUE_NOT_AVAILABLE',404);
    return value;
  }
  function actorNamespace(user: PublicActor) {
    const value = namespace(user.accountNamespace || user.username);
    if (!value) throw new DeviceRegistryError('DEVICE_FORBIDDEN',403);
    return value;
  }
  return async (request: IncomingMessage, response: ServerResponse, url: URL): Promise<boolean> => {
    const path = url.pathname, method = request.method || 'GET';
    const adminVenue = method === 'GET' ? path.match(/^\/api\/admin\/venues\/([^/]+)\/screens$/) : null;
    const publicRoute = Boolean(adminVenue) || DEVICE_HTTP_ROUTES.includes(`${method} ${path}`);
    const operationJobs = method === 'GET' ? path.match(/^\/internal\/device\/operations\/([^/]+)\/jobs$/) : null;
    const internal: DeviceInternalOperation | null = operationJobs ? 'operation-jobs'
      : method === 'GET' && path === '/internal/device/screens' ? 'screens'
      : method === 'GET' && path === '/internal/device/lookup' ? 'lookup'
      : method === 'POST' && path === '/internal/device/diagnostics/authenticate' ? 'diagnostic-auth' : null;
    if (!publicRoute && !internal) return false;
    try {
      if (internal) {
        const principal = await dependency(() => config.serviceAuthorization.authorize(request,internal));
        if (!principal || principal.actor == null) { reply(response,403,{message:'Service authorization required.'}); return true; }
        const actor = principal.actor;
        if (internal === 'screens') reply(response,200,await registry.listTvScreens(actor,namespace(url.searchParams.get('accountNamespace'))));
        else if (internal === 'lookup') reply(response,200,{data:await registry.findTvScreen(actor,
          {deviceId:url.searchParams.get('deviceId'),screenNumber:url.searchParams.get('screenNumber')},namespace(url.searchParams.get('accountNamespace')))});
        else if (internal === 'operation-jobs') reply(response,200,{data:await registry.listOperationJobs(actor,decodeURIComponent(operationJobs![1]))});
        else {
          const payload = await body(request,limit);
          const headers = payload.headers;
          if (!headers || typeof headers !== 'object' || Array.isArray(headers)) invalid('Invalid diagnostic headers.');
          reply(response,200,{data:await registry.authenticateTvDiagnosticUpload(actor,headers as Record<string,string|string[]|undefined>)});
        }
        return true;
      }
      const deviceCall = path === '/api/tv/screens/bind' || path === '/api/tv/screens/heartbeat';
      const auth = await authenticateOwnerRequest(request,response,url,identity,
        deviceCall ? 'optional' : path.startsWith('/api/admin/') ? 'superadmin' : 'user');
      if (auth.handled === true) return true;
      if (deviceCall) {
        const payload = await body(request,limit), action = path.endsWith('/heartbeat') ? 'heartbeat' : 'bind';
        screenIssue(payload,action === 'heartbeat');
        const actor = await dependency(() => config.deviceIdentity.authenticate(request,Object.freeze({...payload}),action));
        if (actor == null) { reply(response,403,{message:'设备绑定或凭据无效。'}); return true; }
        const data = action === 'heartbeat' ? await registry.heartbeatTvScreen(actor,payload)
          : await registry.bindTvScreen(actor,payload,namespace(payload.accountNamespace));
        reply(response,200,{ok:true,data}); return true;
      }
      const user = auth.user!;
      if (adminVenue) {
        const current = await venue(user,decodeURIComponent(adminVenue[1]));
        reply(response,200,{data:await registry.listTvScreens(user,current.accountNamespace)}); return true;
      }
      if (method === 'GET' && path === '/api/admin/tv-devices') {
        reply(response,200,{data:await registry.listTvDevices(user,{venueId:url.searchParams.get('venueId') || '',onlineOnly:text(url.searchParams.get('online')) === '1'})}); return true;
      }
      if (method === 'GET') {
        let ns = actorNamespace(user);
        if (isSuperAdminActor(user)) {
          const id = text(url.searchParams.get('venueId'));
          ns = id ? (await venue(user,id)).accountNamespace : namespace(url.searchParams.get('accountNamespace')) || ns;
        }
        reply(response,200,await registry.listTvScreens(user,ns)); return true;
      }
      const payload = await body(request,limit), operationId = randomUUID();
      if (path === '/api/admin/tv-devices/bind') {
        if (!text(payload.deviceId)) invalid('缺少设备 ID。');
        const target = await venue(user,text(payload.venueId));
        if (!Number.isInteger(Number(payload.screenNumber)) || Number(payload.screenNumber) < 1 || Number(payload.screenNumber) > 5) invalid('请选择 1-5 的屏幕编号。');
        const existing = await registry.findTvScreen(user,payload);
        const data = existing ? await registry.reassignTvScreen(user,payload,target.accountNamespace,'admin-web',operationId)
          : await registry.bindTvScreen(user,payload,target.accountNamespace,'admin-web',operationId);
        if (config.delivery) { try { await confirm(user,operationId); } catch { /* Legacy admin notification is best effort after persistence. */ } }
        reply(response,200,{data}); return true;
      }
      if (path === '/api/admin/tv-devices/unbind') {
        if (!text(payload.deviceId)) invalid('缺少设备 ID。');
        const existing = await registry.findTvScreen(user,payload);
        if (!existing) { reply(response,404,{message:'设备不存在。'}); return true; }
        const ns = namespace(payload.accountNamespace || existing.accountNamespace);
        if (!ns) invalid('设备当前未绑定场馆。');
        const data = await registry.unbindTvScreen(user,payload,ns,'admin-web',operationId);
        if (config.delivery && data) { try { await confirm(user,operationId); } catch { /* Same persisted-state contract as legacy admin unbind. */ } }
        reply(response,200,{data}); return true;
      }
      const ns = actorNamespace(user);
      if (path.endsWith('/pair-bind') || path.endsWith('/reassign')) {
        screenIssue(payload); requireDelivery();
        const data = path.endsWith('/pair-bind') ? await registry.bindTvScreenByPairing(user,payload,ns,'coach-web',operationId)
          : await registry.reassignTvScreen(user,payload,ns,'coach-web',operationId);
        await confirm(user,operationId);
        reply(response,200,{ok:true,data}); return true;
      }
      if (path.endsWith('/unbind')) {
        targetIssue(payload,true); requireDelivery();
        const data = await registry.unbindTvScreen(user,payload,ns,'coach-web',operationId);
        if (!data) { reply(response,404,{message:'没有找到可解绑的屏幕。'}); return true; }
        await confirm(user,operationId); reply(response,200,{ok:true,data}); return true;
      }
      const install = path.endsWith('/install-package');
      targetIssue(payload);
      if (install && (!Number.isSafeInteger(Number(payload.packageId)) || Number(payload.packageId) < 1)) invalid('请提供有效的安装包版本。');
      const current = await registry.findTvScreen(user,payload,ns);
      if (!current) { reply(response,404,{message:install ? '没有找到可升级的屏幕设备。' : '没有找到可清缓存的屏幕设备。'}); return true; }
      if (!current.online) { reply(response,409,{message:install ? '屏幕当前离线，暂时无法执行更新。' : '屏幕当前离线，暂时无法执行清缓存。'}); return true; }
      if (current.playbackState !== 'IDLE') { reply(response,409,{message:install ? '请先确保屏幕处于待机状态，再执行更新。' : '请先确保屏幕处于待机状态，再执行清缓存。'}); return true; }
      requireDelivery();
      const queued = await registry.requestDeviceTask(user,install ? 'install-package' : 'clear-cache',payload,ns,'coach-web',operationId);
      const result = await confirm(user,queued.operationId);
      reply(response,200,{ok:true,data:install ? {...result,package:queued.package} : result});
    } catch (error) {
      if (!response.headersSent && !response.destroyed) {
        const known = error instanceof DeviceRegistryError;
        reply(response,known ? error.status : error instanceof URIError ? 400 : 503,
          {message:known ? errors[error.code] || error.message : error instanceof URIError ? 'Invalid route parameter.' : '设备服务依赖暂不可用。'});
      }
    } finally { if (!request.destroyed) request.resume(); }
    return true;
  };
}
