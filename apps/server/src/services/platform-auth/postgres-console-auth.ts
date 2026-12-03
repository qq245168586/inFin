import { randomBytes } from 'node:crypto';
import type { AccessTokenContext, ConsoleAuthPort, LegacyClientInput, LegacyLoginResult, LegacyRefreshResult, LegacyTokenDto, PlatformSqlTransaction, PlatformUnitOfWork, PlatformVenueProfilePort } from './ports.js';
import type { ProtectedFieldCodec } from './protected-fields.js';
import { ACCESS_MS, ABSOLUTE_MS, allowed, bearerClientAllowed, grants, matches, normalizeClient, passwordDigest, publicSqlUserInfo, rows, safeId, trim } from './shared.js';

export class PostgresConsoleAuthAdapter implements ConsoleAuthPort {
  constructor(private readonly uow: PlatformUnitOfWork, private readonly venues: PlatformVenueProfilePort,
    private readonly protection: ProtectedFieldCodec, private readonly now: () => number = Date.now) {}

  private async profile(tx: PlatformSqlTransaction, user: any, clients: string[], legacy: boolean) {
    const info = await publicSqlUserInfo(tx, this.venues, user, clients);
    // Preserve the old non-admin DTO only on the legacy path, never browser identities.
    if (legacy && info.role !== 'superadmin') {
      const [credential] = await rows(tx, 'SELECT password_plain_envelope FROM user_credentials WHERE user_id = $1', [user.id]);
      info.password = credential?.password_plain_envelope
        ? trim(this.protection.open({ entity: 'users', id: safeId(user.id), field: 'passwordPlain' }, credential.password_plain_envelope)) : '';
    }
    return info;
  }

  private async issue(tx: PlatformSqlTransaction, userId: number | string, client: string): Promise<LegacyTokenDto> {
    const now = this.now();
    await tx.query("DELETE FROM auth_sessions WHERE kind = 'bearer' AND user_id = $1 AND client = $2", [userId, client]);
    const [session] = await rows(tx, `INSERT INTO auth_sessions
      (kind, client, user_id, access_token, refresh_token, token_type, created_at_ms, expires_at_ms, refresh_expires_at_ms)
      VALUES ('bearer', $1, $2, $3, $4, 'Bearer', $5, $6, $7) RETURNING access_token, refresh_token, token_type`,
    [client, userId, randomBytes(24).toString('base64url'), randomBytes(24).toString('base64url'), now, now + ACCESS_MS, now + ABSOLUTE_MS]);
    return { access_token: session.access_token, refresh_token: session.refresh_token, token_type: session.token_type, expires_in: ACCESS_MS / 1000 };
  }

  async loginConsoleUser(username: string, password: string, clientName: LegacyClientInput = 'editor-web'): Promise<LegacyLoginResult> {
    if (!trim(username) || !trim(password)) return null;
    const client = normalizeClient(clientName);
    return this.uow.transaction(async tx => {
      const [user] = await rows(tx, 'SELECT * FROM users WHERE username = $1 FOR UPDATE', [trim(username)]);
      if (!user) return null;
      const [credential] = await rows(tx, 'SELECT password_digest FROM user_credentials WHERE user_id = $1', [user.id]);
      if (!credential || !matches(credential.password_digest, passwordDigest(password))) return null;
      const clients = await grants(tx, user.id);
      if (!clients.includes(client)) return { error: 'CLIENT_NOT_ALLOWED' };
      if (trim(user.role) === 'venue' && !trim(user.venue_id)) return { error: 'VENUE_NOT_BOUND' };
      await tx.query('UPDATE users SET last_login_time = $1 WHERE id = $2', [new Date(this.now()).toISOString(), user.id]);
      const token = await this.issue(tx, user.id, client);
      return { user: await this.profile(tx, user, clients, true), token };
    });
  }

  async refreshConsoleUser(refreshToken: string, clientName: LegacyClientInput = 'editor-web'): Promise<LegacyRefreshResult> {
    const token = trim(refreshToken); const client = normalizeClient(clientName);
    // Browser refresh_token is empty: it must never enter legacy token rotation.
    if (!token) return null;
    return this.uow.transaction(async tx => {
      const hints = await rows(tx, "SELECT user_id FROM auth_sessions WHERE kind = 'bearer' AND refresh_token = $1", [token]);
      if (hints.length !== 1) return null;
      const [user] = await rows(tx, 'SELECT * FROM users WHERE id = $1 FOR UPDATE', [hints[0].user_id]);
      const sessions = await rows(tx, "SELECT * FROM auth_sessions WHERE kind = 'bearer' AND refresh_token = $1 FOR UPDATE", [token]);
      if (sessions.length !== 1 || Number(sessions[0].refresh_expires_at_ms) <= this.now()) return null;
      if (!user || !bearerClientAllowed(sessions[0].client, await grants(tx, user.id), { client })) return { error: 'CLIENT_NOT_ALLOWED' };
      // Consume the unbound credential under the same user lock before issuing a bound one.
      await tx.query("DELETE FROM auth_sessions WHERE id = $1 AND kind = 'bearer'", [sessions[0].id]);
      return this.issue(tx, user.id, client);
    });
  }

  async getUserByAccessToken(accessToken: string, context?: AccessTokenContext): Promise<Record<string, unknown> | null> {
    const token = trim(accessToken);
    if (!token) return null;
    return this.uow.transaction(async tx => {
      const [hint] = await rows(tx, 'SELECT user_id FROM auth_sessions WHERE access_token = $1', [token]);
      if (!hint) return null;
      const [user] = await rows(tx, 'SELECT * FROM users WHERE id = $1 FOR SHARE', [hint.user_id]);
      const [session] = await rows(tx, 'SELECT * FROM auth_sessions WHERE access_token = $1 FOR SHARE', [token]);
      const now = this.now();
      if (!user || !session || Number(session.expires_at_ms) <= now || Number(session.refresh_expires_at_ms) <= now) return null;
      const clients = await grants(tx, user.id);
      if (session.kind === 'browser') {
        if (!context || !('browserClient' in context) || context.browserClient !== session.browser_client || !allowed(user, clients, context.browserClient)) return null;
        return this.profile(tx, user, clients, false);
      }
      if (session.kind !== 'bearer' || (context && 'browserClient' in context)) return null;
      if (!bearerClientAllowed(session.client, clients, context)) return null;
      return this.profile(tx, user, clients, true);
    });
  }
}
