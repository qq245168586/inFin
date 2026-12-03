import type { BrowserClient, BrowserLoginResult, BrowserResolveResult } from '../../domain/browser-session.js';
import type { IdentityPort, PublicActor } from './identity.js';
import { InternalRpcClient, ServiceDependencyError } from './internal.js';
import { PLATFORM_RPC } from './contracts.js';

/** Owner-local cookies/CSRF stay in HTTP adapters; platform owns persisted sessions. */
export class RemoteIdentityPort implements IdentityPort {
  constructor(private readonly rpc: Pick<InternalRpcClient, 'call'>) {}
  async login(client: BrowserClient, username: string, password: string, previousToken?: string): Promise<BrowserLoginResult> {
    const value = await this.rpc.call<unknown>(PLATFORM_RPC.login, { client, username, password, previousToken });
    if (value === null) return null;
    if (object(value) && value.denied === true) return { denied: true };
    if (!object(value) || typeof value.token !== 'string' || !value.token || !sessionData(value.data)) throw new ServiceDependencyError();
    return value as BrowserLoginResult;
  }
  async resolve(client: BrowserClient, token: string, refresh?: boolean, inspect?: boolean): Promise<BrowserResolveResult> {
    const value = await this.rpc.call<unknown>(PLATFORM_RPC.resolve, { client, token, refresh, inspect });
    if (object(value) && ['SESSION_EXPIRED', 'ACCESS_EXPIRED'].includes(value.error)) return value as BrowserResolveResult;
    // Public browser identity and internal Bearer credential are intentionally different.
    if (!object(value) || !sessionData(value.data) || typeof value.accessToken !== 'string' ||
      !value.accessToken) throw new ServiceDependencyError();
    return value as BrowserResolveResult;
  }
  async logout(client: BrowserClient, token: string): Promise<void> {
    await this.rpc.call(PLATFORM_RPC.logout, { client, token });
  }
  async resolveBearer(token: string, browserClient?: BrowserClient): Promise<PublicActor | null> {
    const value = await this.rpc.call<PublicActor | null>(PLATFORM_RPC.identity, { token, browserClient });
    if (value === null) return null;
    if (!object(value) || !Number.isSafeInteger(value.id) || value.id <= 0 || typeof value.username !== 'string' ||
      !value.username || typeof value.role !== 'string' || !value.role) throw new ServiceDependencyError();
    return value;
  }
}

const object = (value: unknown): value is Record<string, any> => Boolean(value) && typeof value === 'object' && !Array.isArray(value);
const sessionData = (value: unknown) => object(value) && typeof value.access_token === 'string' && Boolean(value.access_token);
