import type { IncomingMessage, ServerResponse } from 'node:http';
import type { BrowserSessionPort, BrowserClient } from '../../domain/browser-session.js';
import { isBrowserClient } from '../../domain/browser-session.js';
import { handleBrowserAuthentication } from '../../interfaces/http/browser-session-auth.js';
import { sendJson } from '../../utils/http.js';

export type PublicActor = Record<string, unknown> & { id: number; username: string; role: string };
export interface IdentityPort extends BrowserSessionPort {
  resolveBearer(token: string, browserClient?: BrowserClient): Promise<PublicActor | null>;
}
export type AuthResult = { handled: true } | { handled: false; user: PublicActor | null };

/** All public owners authenticate through the same platform identity contract. */
export async function authenticateOwnerRequest(request: IncomingMessage, response: ServerResponse, url: URL,
  identity: IdentityPort, required: 'user' | 'superadmin' | 'optional' = 'user'): Promise<AuthResult> {
  if (await handleBrowserAuthentication(request, response, url, identity)) return { handled: true };
  const authorization = String(request.headers.authorization || '');
  const token = authorization.startsWith('Bearer ') ? authorization.slice(7).trim() : '';
  // Match the browser gate's EventSource selection. The cookie-derived internal
  // bearer still needs the same client context; a query never overrides a header.
  const selected = request.headers['x-infini-client'] ||
    (request.method === 'GET' && url.pathname === '/api/ops/mqtt/stream' ? url.searchParams.get('browserClient') : undefined);
  const user = token ? await identity.resolveBearer(token, isBrowserClient(selected) ? selected : undefined) : null;
  if (required !== 'optional' && !user) {
    const message = '登录已失效，请重新登录。';
    sendJson(response, 403, { code: 403, message, msg: message }); return { handled: true };
  }
  if (required === 'superadmin' && !isSuperAdminActor(user)) {
    const message = '当前账号没有管理权限。';
    sendJson(response, 403, { code: 403, message, msg: message }); return { handled: true };
  }
  return { handled: false, user };
}

/** Preserve existing privileged-name compatibility until a separate permission migration. */
export function isSuperAdminActor(user: PublicActor | null): boolean {
  return Boolean(user) && (String(user!.role).trim() === 'superadmin' ||
    ['13689547720', 'zhiyou'].includes(String(user!.username).trim()));
}
