import type { IncomingMessage, ServerResponse } from 'node:http';
import type { BrowserSessionPort } from '../../domain/browser-session.js';
import { isBrowserClient } from '../../domain/browser-session.js';
import { handleBrowserAuthentication } from '../../interfaces/http/browser-session-auth.js';
import { sendJson, sendNoContent } from '../../utils/http.js';
import { configuredSecret, hasConfiguredCompatBasicAuth } from '../../config/runtime-secrets.js';
import { resolveGatewayRoute } from '../compat-gateway/routes.js';
import { authenticateOwnerRequest, type IdentityPort, type PublicActor } from '../service-runtime/identity.js';
import { PLATFORM_RPC } from '../service-runtime/contracts.js';
import type { ConsoleAuthPort, PlatformUnitOfWork } from './ports.js';
import type { PlatformActor } from './account-ports.js';
import { PlatformAccountError } from './account-ports.js';
import type { PostgresAccountRepository } from './postgres-accounts.js';
import type { PostgresVenueRepository } from './postgres-venues.js';
import { matches, rows, trim } from './shared.js';
import { PlatformLifecyclePending, type PostgresPlatformLifecycleDispatcher } from './lifecycle.js';

export type PlatformHttpHandler = (req: IncomingMessage, res: ServerResponse, url: URL) => Promise<boolean>;
type Accounts = Pick<PostgresAccountRepository, 'legacyAdminDtos' | 'listUsers' | 'listAdminConsoleUsers' | 'createConsoleUser' | 'createVenueUser' | 'listVenueUsers' | 'bindUserToVenue' | 'unbindUserFromVenue' | 'setUserCoursePackages' | 'updateUser'>;
type Venues = Pick<PostgresVenueRepository, 'listVenues' | 'getVenueById' | 'createVenue' | 'updateVenue' | 'deleteVenue'>;
export interface PlatformHttpDependencies {
  uow: PlatformUnitOfWork;
  browser: BrowserSessionPort;
  console: ConsoleAuthPort;
  accounts: Accounts;
  venues: Venues;
  lifecycle: Pick<PostgresPlatformLifecycleDispatcher, 'complete' | 'operationStatus'>;
  /** Composition root must inject the shared constant-time, explicit-secret guard. */
  authorizeInternal(req: IncomingMessage): boolean;
  /** Explicit configuration snapshot: no source credentials or implicit process-env fallback. */
  env: Record<string, string | undefined>;
}

const publicFields = ['id', 'username', 'nickname', 'avatar', 'gender', 'accountNamespace', 'environmentLabel', 'venueName', 'gymName', 'role', 'venueId', 'coursePackageIds', 'allowedClients'];
function publicIdentity(value: Record<string, unknown> | null): PublicActor | null {
  if (!value) return null;
  return Object.fromEntries(publicFields.filter(k => Object.hasOwn(value, k)).map(k => [k, value[k]])) as PublicActor;
}
export function createPlatformIdentityPort(deps: Pick<PlatformHttpDependencies, 'browser' | 'console'>): IdentityPort {
  return {
    login: (...args) => deps.browser.login(...args), resolve: (...args) => deps.browser.resolve(...args), logout: (...args) => deps.browser.logout(...args),
    async resolveBearer(token, browserClient) {
      return publicIdentity(await deps.console.getUserByAccessToken(token, browserClient ? { browserClient } : undefined));
    }
  };
}
class HttpInputError extends Error {
  constructor(public status: number, message: string) { super(message); }
}
async function body(req: IncomingMessage): Promise<Record<string, any>> {
  const chunks: Buffer[] = []; let size = 0;
  for await (const chunk of req.iterator({ destroyOnReturn: false })) {
    const buffer = Buffer.from(chunk); size += buffer.length;
    if (size > 65536) { req.resume(); throw new HttpInputError(413, 'Request body too large.'); }
    chunks.push(buffer);
  }
  let value: unknown;
  try { value = size ? JSON.parse(Buffer.concat(chunks).toString('utf8')) : {}; }
  catch { throw new HttpInputError(400, 'Invalid JSON.'); }
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new HttpInputError(400, 'Expected a JSON object.');
  return value as Record<string, any>;
}
function stringField(value: unknown, name: string, optional = false): string {
  if (optional && value === undefined) return '';
  if (typeof value !== 'string') throw new HttpInputError(400, `Invalid ${name}.`);
  return value;
}
function privateJson(res: ServerResponse, status: number, value: unknown) {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(JSON.stringify(value));
}
function denied(res: ServerResponse, message = '登录已失效，请重新登录。') { sendJson(res, 403, { code: 403, message, msg: message }); }
function compat(res: ServerResponse, data: unknown) { sendJson(res, 200, { code: 200, data, message: 'success', msg: 'success' }); }

export function createPlatformInternalHandler(deps: Pick<PlatformHttpDependencies, 'uow' | 'browser' | 'console' | 'authorizeInternal'>): PlatformHttpHandler {
  if (typeof deps.authorizeInternal !== 'function') throw new Error('Explicit internal authorization required');
  const identity = createPlatformIdentityPort(deps);
  return async (req, res, url) => {
    if (!url.pathname.startsWith('/internal/platform/')) return false;
    try {
      // Authenticate before parsing bodies, revealing routes or touching SQL.
      if (!deps.authorizeInternal(req)) { privateJson(res, 403, { code: 'FORBIDDEN', message: 'Internal credential required.' }); return true; }
      if (!(Object.values(PLATFORM_RPC) as string[]).includes(url.pathname)) return false;
      if (req.method !== 'POST') { res.setHeader('Allow', 'POST'); privateJson(res, 405, { code: 'METHOD_NOT_ALLOWED' }); return true; }
      const input = await body(req); let result: unknown;
      if (url.pathname === PLATFORM_RPC.identity) {
        if (input.browserClient !== undefined && !isBrowserClient(input.browserClient)) throw new HttpInputError(400, 'Invalid browserClient.');
        result = await identity.resolveBearer(stringField(input.token, 'token'), input.browserClient);
      } else if (url.pathname === PLATFORM_RPC.venue) {
        const venueId = stringField(input.venueId, 'venueId', true).trim();
        const namespace = stringField(input.namespace, 'namespace', true).trim().toLowerCase();
        if (!venueId && !namespace) throw new HttpInputError(400, 'venueId or namespace required.');
        result = await deps.uow.transaction(async tx => {
          const [venue] = venueId ? await rows(tx, 'SELECT id, name, account_namespace, theme_config, create_time, update_time FROM venues WHERE id = $1', [venueId])
            : await rows(tx, 'SELECT id, name, account_namespace, theme_config, create_time, update_time FROM venues WHERE account_namespace = $1', [namespace]);
          return venue ? { id: venue.id, name: venue.name, accountNamespace: venue.account_namespace, themeConfig: venue.theme_config, createTime: venue.create_time, updateTime: venue.update_time } : null;
        });
      } else {
        if (!isBrowserClient(input.client)) throw new HttpInputError(400, 'Invalid client.');
        if (url.pathname === PLATFORM_RPC.login) result = await deps.browser.login(input.client, stringField(input.username, 'username'), stringField(input.password, 'password'), stringField(input.previousToken, 'previousToken', true));
        else if (url.pathname === PLATFORM_RPC.resolve) {
          for (const field of ['refresh', 'inspect']) if (input[field] !== undefined && typeof input[field] !== 'boolean') throw new HttpInputError(400, `Invalid ${field}.`);
          result = await deps.browser.resolve(input.client, stringField(input.token, 'token'), input.refresh, input.inspect);
        } else { await deps.browser.logout(input.client, stringField(input.token, 'token')); result = null; }
      }
      privateJson(res, 200, { data: result });
    } catch (error) {
      privateJson(res, error instanceof HttpInputError ? error.status : 500,
        error instanceof HttpInputError ? { code: 'INVALID_REQUEST', message: error.message } : { code: 'INTERNAL_ERROR', message: 'Internal service failure.' });
    }
    return true;
  };
}

export function createPlatformHttpHandler(deps: PlatformHttpDependencies): PlatformHttpHandler {
  const identity = createPlatformIdentityPort(deps); const internal = createPlatformInternalHandler(deps);
  const env = { ...deps.env };
  const mqttPassword = configuredSecret(env.MQTT_AUTH_PASSWORD !== undefined ? 'MQTT_AUTH_PASSWORD' : 'MQTT_PASSWORD', env);
  return async (req, res, url) => {
    if (url.pathname.startsWith('/internal/platform/')) return internal(req, res, url);
    const operationId = url.pathname === '/api/admin/venues' ? url.searchParams.get('operationId') : null;
    const route = resolveGatewayRoute(req.method || '', url.pathname);
    if (route?.owner !== 'platform') return false;
    res.setHeader('Cache-Control', 'no-store');
    try {
      if (route?.path === '/api/mqtt/auth') {
        let input: Record<string, any>;
        try { input = await body(req); } catch (error) { if (error instanceof HttpInputError && error.status === 400) input = {}; else throw error; }
        const password = String(input.password || '').trim();
        const result = mqttPassword && password && matches(mqttPassword, password)
          ? { result: 'allow', is_superuser: false, client_attrs: { username: String(input.username || '').trim(), clientid: String(input.clientid || input.clientId || '').trim() } }
          : { result: 'deny', is_superuser: false };
        const json = JSON.stringify(result); res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Content-Length': Buffer.byteLength(json) }); res.end(json); return true;
      }
      const legacyLogin = ['/app/login', '/api/app/login'].includes(url.pathname);
      const legacyRefresh = ['/app/refresh', '/api/app/refresh'].includes(url.pathname);
      if (route?.path.startsWith('/api/browser-auth/') || legacyLogin || legacyRefresh) {
        if (await handleBrowserAuthentication(req, res, url, deps.browser)) return true;
        if (!hasConfiguredCompatBasicAuth(req.headers.authorization, env)) { denied(res, '客户端凭证无效。'); return true; }
        const input = req.method === 'POST' ? await body(req) : {};
        if (legacyLogin) {
          const result = await deps.console.loginConsoleUser(input.username, input.password, input);
          if (!result) denied(res, '用户名或密码错误。');
          else if ('error' in result) denied(res, result.error === 'VENUE_NOT_BOUND' ? '该账号尚未绑定场馆，请先在场馆管理中完成绑定。' : '当前账号不能登录这个端口。');
          else compat(res, result.token);
        } else {
          const result = await deps.console.refreshConsoleUser(input.refresh_token || input.refreshToken || url.searchParams.get('refresh_token') || '', input);
          if (!result) denied(res, 'refresh token 已失效。');
          else if ('error' in result) denied(res, '当前账号不能登录这个端口。');
          else compat(res, result);
        }
        return true;
      }
      const info = ['/user/info', '/api/user/info'].includes(url.pathname);
      const authenticated = await authenticateOwnerRequest(req, res, url, identity, info ? 'user' : 'superadmin');
      if (authenticated.handled === true) return true;
      const authorization = String(req.headers.authorization || '');
      const selected = req.headers['x-infini-client'];
      const actor: PlatformActor = { accessToken: authorization.slice(7).trim(), ...(isBrowserClient(selected) ? { context: { browserClient: selected } } : {}) };
      if (operationId !== null) {
        if (req.method !== 'GET') { res.setHeader('Allow', 'GET'); sendJson(res, 405, { code: 'METHOD_NOT_ALLOWED' }); return true; }
        if (!/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(operationId)) throw new HttpInputError(400, 'Invalid operationId.');
        const operation = await deps.lifecycle.operationStatus(actor, operationId);
        sendJson(res, operation ? 200 : 404, operation ? { data: operation } : { code: 'OPERATION_NOT_FOUND' }); return true;
      }
      if (info) { compat(res, authenticated.user); return true; }
      const segments = url.pathname.split('/').map(p => decodeURIComponent(p));
      if (segments.some(s => s.includes('/'))) throw new HttpInputError(400, 'Invalid path.');
      const id = segments[4]; const userId = () => {
        const value = Number(id); if (!Number.isSafeInteger(value) || value <= 0) throw new HttpInputError(400, '请提供有效的 userId。'); return value;
      };
      if (['/user/list', '/api/user/list'].includes(url.pathname)) { compat(res, await deps.accounts.legacyAdminDtos(actor, await deps.accounts.listUsers(actor))); return true; }
      if (['/user/insert', '/api/user/insert'].includes(url.pathname)) { compat(res, (await deps.accounts.legacyAdminDtos(actor, [await deps.accounts.createConsoleUser(actor, await body(req))]))[0]); return true; }
      let result: unknown; let status = 200;
      switch (`${req.method} ${route.path}`) {
        case 'GET /api/admin/venues': result = await deps.venues.listVenues(actor); break;
        case 'POST /api/admin/venues': {
          const created = await deps.venues.createVenue(actor, await body(req));
          await deps.lifecycle.complete(created.lifecycle.eventId);
          result = await deps.venues.getVenueById(actor, created.id); status = 201; break;
        }
        case 'PATCH /api/admin/venues/:value':
          result = await deps.venues.updateVenue(actor, id, await body(req));
          if (!result) { sendJson(res, 404, { message: '场馆不存在。' }); return true; }
          await deps.lifecycle.complete((result as any).lifecycle.eventId);
          result = await deps.venues.getVenueById(actor, id); break;
        case 'DELETE /api/admin/venues/:value': {
          const deleted = await deps.venues.deleteVenue(actor, id);
          if (!deleted.ok) sendJson(res, 400, { message: deleted.message || '删除场馆失败。' });
          else { await deps.lifecycle.complete(deleted.lifecycle!.eventId); sendNoContent(res); } return true;
        }
        case 'GET /api/admin/venues/:value/users': result = await deps.accounts.listVenueUsers(actor, id); break;
        case 'POST /api/admin/venues/:value/users': {
          const input = await body(req); validateUser(input); result = await deps.accounts.createVenueUser(actor, id, input); status = 201; break;
        }
        case 'GET /api/admin/users': {
          let users = await deps.accounts.listAdminConsoleUsers(actor, url.searchParams.get('q') || url.searchParams.get('query') || '');
          const role = trim(url.searchParams.get('role')).toLowerCase();
          if (['venue', 'editor'].includes(role)) users = users.filter(u => u.role === role);
          if (trim(url.searchParams.get('unbound')) === '1') users = users.filter(u => !trim(u.venueId)); result = users; break;
        }
        case 'POST /api/admin/users': {
          const input = await body(req); validateUser(input); const role = trim(input.role).toLowerCase() === 'editor' ? 'editor' : 'venue';
          result = await deps.accounts.createConsoleUser(actor, { username: trim(input.username), password: trim(input.password), nickname: trim(input.nickname), role, venueId: '',
            coursePackageIds: role === 'editor' ? input.coursePackageIds || [] : [], allowedClients: role === 'editor' ? ['editor-web'] : ['coach-web'] }); status = 201; break;
        }
        case 'POST /api/admin/venues/:value/bind-user': {
          const input = await body(req); const user = Number(input.userId); if (!Number.isSafeInteger(user) || user <= 0) throw new HttpInputError(400, '请提供有效的 userId。');
          result = await deps.accounts.bindUserToVenue(actor, user, id); break;
        }
        case 'POST /api/admin/users/:value/unbind': result = await deps.accounts.unbindUserFromVenue(actor, userId()); break;
        case 'PUT /api/admin/users/:value/course-packages': result = await deps.accounts.setUserCoursePackages(actor, userId(), (await body(req)).coursePackageIds || []); break;
        case 'PATCH /api/admin/users/:value':
          result = await deps.accounts.updateUser(actor, userId(), await body(req));
          if (!result) { sendJson(res, 404, { message: '账号不存在。' }); return true; } break;
        default: return false;
      }
      const legacyAccountRoute = route.path === '/api/admin/users' || route.path.startsWith('/api/admin/users/:value') ||
        ['/api/admin/venues/:value/users', '/api/admin/venues/:value/bind-user'].includes(route.path);
      if (legacyAccountRoute) {
        const decorated = await deps.accounts.legacyAdminDtos(actor, Array.isArray(result) ? result : [result as Record<string, any>]);
        result = Array.isArray(result) ? decorated : decorated[0];
      }
      sendJson(res, status, { data: result });
    } catch (error) {
      if (error instanceof PlatformLifecyclePending) {
        sendJson(res, 503, { code: error.code, message: error.message, localCommitted: true, operation: error.operation,
          statusUrl: `/api/admin/venues?operationId=${error.operation.eventId}` });
      } else if (error instanceof PlatformAccountError) {
        if (['UNAUTHENTICATED', 'FORBIDDEN'].includes(error.code)) denied(res, error.code === 'FORBIDDEN' ? '当前账号没有管理权限。' : undefined);
        else sendJson(res, 400, { message: error.message });
      } else if (error instanceof HttpInputError) sendJson(res, error.status, { message: error.message });
      else if (error instanceof SyntaxError || error instanceof URIError) sendJson(res, 400, { message: 'Invalid request.' });
      else sendJson(res, 500, { code: 'INTERNAL_ERROR', message: 'Internal service failure.' });
    }
    return true;
  };
}
function validateUser(input: Record<string, any>) {
  if (!String(input.username || '').trim()) throw new HttpInputError(400, '账号不能为空。');
  if (!String(input.password || '').trim()) throw new HttpInputError(400, '密码不能为空。');
}
