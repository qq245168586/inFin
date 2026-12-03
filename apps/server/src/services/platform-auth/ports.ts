import type { QueryResult, QueryResultRow } from 'pg';
import type { BrowserClient } from '../../domain/browser-session.js';

/** Structural subset of data/postgres UoW; adapters do not own connections. */
export interface PlatformSqlTransaction {
  query<T extends QueryResultRow = QueryResultRow>(sql: string, values?: readonly unknown[]): Promise<QueryResult<T>>;
}
export interface PlatformUnitOfWork {
  transaction<T>(work: (tx: PlatformSqlTransaction) => Promise<T>): Promise<T>;
}
export interface PlatformVenueProfilePort {
  /** Exact venue ID if present, otherwise normalized namespace. No JSON fallback. */
  findVenue(input: { venueId: string; accountNamespace: string }, tx: PlatformSqlTransaction): Promise<{ name: string } | null>;
}
export type LegacyClientInput = string | { client?: unknown; clientType?: unknown; client_type?: unknown };
export interface LegacyTokenDto {
  access_token: string; refresh_token: string; token_type: string; expires_in: number;
}
export type LegacyLoginResult = null | { error: 'CLIENT_NOT_ALLOWED' | 'VENUE_NOT_BOUND' } |
  { user: Record<string, unknown>; token: LegacyTokenDto };
export type LegacyRefreshResult = null | { error: 'CLIENT_NOT_ALLOWED' } | LegacyTokenDto;
/** Browser context must come from the authenticated gateway selection. */
export type AccessTokenContext = { browserClient: BrowserClient } | { client: LegacyClientInput };
export interface ConsoleAuthPort {
  loginConsoleUser(username: string, password: string, client?: LegacyClientInput): Promise<LegacyLoginResult>;
  refreshConsoleUser(refreshToken: string, client?: LegacyClientInput): Promise<LegacyRefreshResult>;
  getUserByAccessToken(accessToken: string, context?: AccessTokenContext): Promise<Record<string, unknown> | null>;
}
