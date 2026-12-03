import { randomBytes } from 'node:crypto';
import type { BrowserClient, BrowserSessionPort, BrowserSessionData, BrowserLoginResult, BrowserResolveResult } from '../../domain/browser-session.js';
import type { PlatformSqlTransaction, PlatformUnitOfWork, PlatformVenueProfilePort } from './ports.js';
import { ACCESS_MS, ABSOLUTE_MS, allowed, grants, hash, matches, passwordDigest, publicSqlUserInfo, rows } from './shared.js';

export class PostgresBrowserSessionAdapter implements BrowserSessionPort {
  constructor(private readonly uow: PlatformUnitOfWork, private readonly venues: PlatformVenueProfilePort,
    private readonly now: () => number = Date.now) {}

  private async profile(tx: PlatformSqlTransaction, user: any, clients: string[], session: any): Promise<BrowserSessionData> {
    const now = this.now();
    return {
      ...await publicSqlUserInfo(tx, this.venues, user, clients),
      access_token: session.browser_id, token_type: 'Session', refresh_token: 'cookie', issued_at: now,
      expires_at: Number(session.expires_at_ms), expires_in: Math.max(0, Math.floor((Number(session.expires_at_ms) - now) / 1000))
    };
  }

  async login(client: BrowserClient, username: string, password: string, previousToken = ''): Promise<BrowserLoginResult> {
    return this.uow.transaction(async tx => {
      const [user] = await rows(tx, 'SELECT * FROM users WHERE username = $1 FOR UPDATE', [String(username || '').trim()]);
      if (!user) return null;
      const [credential] = await rows(tx, 'SELECT password_digest FROM user_credentials WHERE user_id = $1', [user.id]);
      if (!credential || !matches(credential.password_digest, passwordDigest(password))) return null;
      const clients = await grants(tx, user.id);
      if (!allowed(user, clients, client)) return { denied: true };
      const token = randomBytes(32).toString('hex'); const now = this.now();
      await tx.query("DELETE FROM auth_sessions WHERE kind = 'browser' AND browser_client = $1 AND browser_token_hash = $2", [client, hash(previousToken)]);
      const [session] = await rows(tx, `INSERT INTO auth_sessions
        (kind, client, browser_client, browser_id, browser_token_hash, user_id, access_token, refresh_token, token_type, created_at_ms, expires_at_ms, refresh_expires_at_ms)
        VALUES ('browser', $1, $1, $2, $3, $4, $5, '', 'Bearer', $6, $7, $8) RETURNING *`,
      [client, randomBytes(16).toString('hex'), hash(token), user.id, randomBytes(32).toString('hex'), now, now + ACCESS_MS, now + ABSOLUTE_MS]);
      await tx.query('UPDATE users SET last_login_time = $1 WHERE id = $2', [new Date(now).toISOString(), user.id]);
      return { token, data: await this.profile(tx, user, clients, session) };
    });
  }

  async resolve(client: BrowserClient, token: string, refresh = false, inspect = false): Promise<BrowserResolveResult> {
    if (!token) return { error: 'SESSION_EXPIRED' };
    return this.uow.transaction(async tx => {
      // User-before-session locking matches login/rotation; recheck after acquiring the lock.
      const [hint] = await rows(tx, "SELECT user_id FROM auth_sessions WHERE kind = 'browser' AND browser_client = $1 AND browser_token_hash = $2", [client, hash(token)]);
      if (!hint) return { error: 'SESSION_EXPIRED' };
      const [user] = await rows(tx, 'SELECT * FROM users WHERE id = $1 FOR UPDATE', [hint.user_id]);
      const [session] = await rows(tx, "SELECT * FROM auth_sessions WHERE kind = 'browser' AND browser_client = $1 AND browser_token_hash = $2 FOR UPDATE", [client, hash(token)]);
      const now = this.now();
      if (!user || !session || Number(session.refresh_expires_at_ms) <= now) return { error: 'SESSION_EXPIRED' };
      const clients = await grants(tx, user.id);
      if (!allowed(user, clients, client)) return { error: 'SESSION_EXPIRED' };
      if (refresh) {
        const expiry = Math.min(now + ACCESS_MS, Number(session.refresh_expires_at_ms));
        if (Number(session.expires_at_ms) <= now || expiry - Number(session.expires_at_ms) > 60_000) {
          await tx.query('UPDATE auth_sessions SET expires_at_ms = $1 WHERE id = $2', [expiry, session.id]);
          session.expires_at_ms = expiry;
        }
      } else if (!inspect && Number(session.expires_at_ms) <= now) return { error: 'ACCESS_EXPIRED' };
      return { data: await this.profile(tx, user, clients, session), accessToken: session.access_token };
    });
  }

  async logout(client: BrowserClient, token: string): Promise<void> {
    await this.uow.transaction(async tx => {
      await tx.query("DELETE FROM auth_sessions WHERE kind = 'browser' AND browser_client = $1 AND browser_token_hash = $2", [client, hash(token)]);
    });
  }
}
