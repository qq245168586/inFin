/** Public client identifiers are shared by the gateway and session adapters. */
export const BROWSER_CLIENTS = ["course-web", "admin-web", "coach-web", "ops-web"] as const;
export type BrowserClient = typeof BROWSER_CLIENTS[number];

export function isBrowserClient(value: unknown): value is BrowserClient {
  return BROWSER_CLIENTS.includes(value as BrowserClient);
}

type Awaitable<T> = T | Promise<T>;
export type BrowserSessionData = Record<string, unknown> & { access_token: string };
export type BrowserLoginResult = null | { denied: boolean } | { token: string; data: BrowserSessionData };
export type BrowserResolveResult = { error: "SESSION_EXPIRED" | "ACCESS_EXPIRED" } | { data: BrowserSessionData; accessToken: string };

/** Storage failures must reject, not masquerade as invalid credentials. */
export interface BrowserSessionPort {
  login(client: BrowserClient, username: string, password: string, previousToken?: string): Awaitable<BrowserLoginResult>;
  resolve(client: BrowserClient, token: string, refresh?: boolean, inspect?: boolean): Awaitable<BrowserResolveResult>;
  logout(client: BrowserClient, token: string): Awaitable<void>;
}
