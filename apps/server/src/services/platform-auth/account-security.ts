import type { PlatformActor } from './account-ports.js';
import { PlatformAccountError } from './account-ports.js';
import type { PlatformSqlTransaction } from './ports.js';
import { allowed, bearerClientAllowed, grants, rows, trim } from './shared.js';

/** Serialize low-volume administrative writes, including last-admin and binding checks. */
export async function lockPlatformWrites(tx: PlatformSqlTransaction) {
  await tx.query('SELECT pg_advisory_xact_lock(1768842862, 1128485473)');
}
export async function requireActor(tx: PlatformSqlTransaction, actor: PlatformActor, now: number, admin = true) {
  if (!trim(actor?.accessToken)) throw new PlatformAccountError('UNAUTHENTICATED');
  const [hint] = await rows(tx, 'SELECT user_id FROM auth_sessions WHERE access_token = $1', [trim(actor.accessToken)]);
  if (!hint) throw new PlatformAccountError('UNAUTHENTICATED');
  const [user] = await rows(tx, 'SELECT * FROM users WHERE id = $1 FOR SHARE', [hint.user_id]);
  const [session] = await rows(tx, 'SELECT * FROM auth_sessions WHERE access_token = $1 FOR SHARE', [trim(actor.accessToken)]);
  if (!user || !session || Number(session.expires_at_ms) <= now || Number(session.refresh_expires_at_ms) <= now) throw new PlatformAccountError('UNAUTHENTICATED');
  const clients = await grants(tx, user.id); const context = actor.context;
  if (session.kind === 'browser') {
    if (!context || !('browserClient' in context) || context.browserClient !== session.browser_client || !allowed(user, clients, context.browserClient)) throw new PlatformAccountError('FORBIDDEN');
  } else if (session.kind !== 'bearer' || !bearerClientAllowed(session.client, clients, context)) throw new PlatformAccountError('FORBIDDEN');
  // Historical username aliases must not grant admin after an explicit demotion.
  if (admin && user.role !== 'superadmin') throw new PlatformAccountError('FORBIDDEN');
  return user;
}
export async function revokeUserSessions(tx: PlatformSqlTransaction, id: number | string) {
  await tx.query('DELETE FROM auth_sessions WHERE user_id = $1', [id]);
}
export async function protectLastAdmin(tx: PlatformSqlTransaction, user: any, nextRole?: string) {
  if (user.role !== 'superadmin' || nextRole === 'superadmin') return;
  const [{ count }] = await rows(tx, "SELECT COUNT(*) AS count FROM users WHERE role = 'superadmin'");
  if (Number(count) <= 1) throw new PlatformAccountError('LAST_ADMIN');
}
