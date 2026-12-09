import type { OwnerApplication, OwnerContext } from '../service-runtime/context.js';
import { requireInternalCredential, validateInternalToken, ServiceDependencyError } from '../service-runtime/internal.js';
import { AesGcmProtectedFields } from './protected-fields.js';
import { PostgresBrowserSessionAdapter } from './postgres-browser-session.js';
import { PostgresConsoleAuthAdapter } from './postgres-console-auth.js';
import { PostgresAccountRepository } from './postgres-accounts.js';
import { PostgresVenueRepository, PostgresVenueProfileAdapter, PostgresPlatformLifecycleOutbox } from './postgres-venues.js';
import { createPlatformHttpHandler } from './http.js';
import { createRemoteCoachVenueProfile, createRemoteCoursePackageCatalog } from './dependency-rpc.js';
import { createOpsDatabaseStatusHandler } from '../ops-api/database-status.js';
import { PostgresPlatformLifecycleDispatcher } from './lifecycle.js';

/** Owns no pool/listener: the process host owns context.uow and its lifetime. */
export async function createPlatformOwner(context: OwnerContext): Promise<OwnerApplication> {
  if (context.config.name !== 'platform') throw new Error('Platform factory requires platform owner configuration');
  if (!context.uow) throw new Error('Platform factory requires an explicit PostgreSQL unit of work');
  const env = { ...context.config.env };
  const lifecycleEnabled = env.INFINI_PLATFORM_LIFECYCLE_ENABLED;
  if (lifecycleEnabled !== undefined && lifecycleEnabled !== '0' && lifecycleEnabled !== '1') {
    throw new Error('INFINI_PLATFORM_LIFECYCLE_ENABLED must be 0 or 1 when configured');
  }
  const keyHex = env.INFINI_PRESERVATION_KEY_HEX;
  const keyId = env.INFINI_PRESERVATION_KEY_ID;
  if (typeof keyHex !== 'string' || !/^[a-f0-9]{64}$/i.test(keyHex)) throw new Error('INFINI_PRESERVATION_KEY_HEX must be exactly 64 hex characters');
  if (typeof keyId !== 'string' || !keyId.trim() || keyId !== keyId.trim() || keyId.length > 128 ||
      /[\x00-\x1f\x7f]|placeholder|change.?me|replace.?me|REDACTED_CONFIGURE_LOCALLY/i.test(keyId)) throw new Error('Explicit valid INFINI_PRESERVATION_KEY_ID required');
  const token = context.config.internalToken;
  validateInternalToken(token);
  const key = Buffer.from(keyHex, 'hex');
  const protection = new AesGcmProtectedFields(key, keyId); key.fill(0);
  const uow = context.uow;
  const profile = new PostgresVenueProfileAdapter();
  const browser = new PostgresBrowserSessionAdapter(uow, profile);
  const consoleAuth = new PostgresConsoleAuthAdapter(uow, profile, protection);
  const catalog = createRemoteCoursePackageCatalog(context.rpc('course'));
  const coachRpc = context.rpc('coach');
  const coach = createRemoteCoachVenueProfile(coachRpc);
  const lifecycle = new PostgresPlatformLifecycleDispatcher(uow, { coach: coachRpc, device: context.rpc('device') });
  const accounts = new PostgresAccountRepository(uow, profile, protection, catalog);
  const venues = new PostgresVenueRepository(uow, coach, new PostgresPlatformLifecycleOutbox());
  // Never use context.identity here: platform cannot resolve identity through itself.
  const handler = createPlatformHttpHandler({ uow, browser, console: consoleAuth, accounts, venues, lifecycle,
    env, authorizeInternal: request => requireInternalCredential(request, token) });
  return {
    handlers: [createOpsDatabaseStatusHandler(context), handler],
    close: () => lifecycle.close(),
    async readiness() {
      try {
        // Local-only checks avoid cyclic readiness dependencies between owners.
        await uow.transaction(async tx => {
          await tx.query('SELECT id, username, role, venue_id, user_type, create_time FROM users LIMIT 0');
          await tx.query('SELECT user_id, password_digest, password_plain_envelope FROM user_credentials LIMIT 0');
          await tx.query('SELECT user_id, client, ordinal FROM user_client_grants LIMIT 0');
          await tx.query('SELECT user_id, course_package_id, ordinal FROM user_package_grants LIMIT 0');
          await tx.query('SELECT user_id, venue_id, role FROM user_venue_grants LIMIT 0');
          await tx.query('SELECT id, kind, client, browser_client, browser_id, browser_token_hash, access_token, refresh_token, expires_at_ms, refresh_expires_at_ms FROM auth_sessions LIMIT 0');
          await tx.query('SELECT id, name, account_namespace, theme_config, create_time, update_time FROM venues LIMIT 0');
          await tx.query('SELECT id,event_key,revision,kind,aggregate_id,payload,delivered_at FROM platform_domain_events LIMIT 0');
          await tx.query('SELECT event_id,recipient,state,lease_token,lease_until,attempts,next_attempt_at FROM platform_event_deliveries LIMIT 0');
          await tx.query('SELECT venue_id,revision FROM platform_venue_versions LIMIT 0');
          await tx.query('SELECT account_namespace,venue_id FROM platform_namespace_owners LIMIT 0');
          const incomplete = await tx.query(`SELECT 1 FROM platform_domain_events e WHERE
            (SELECT count(*) FROM platform_event_deliveries d WHERE d.event_id=e.id) <> 2 LIMIT 1`);
          if (incomplete.rowCount) throw new Error('Incomplete platform lifecycle migration');
        });
        if (lifecycleEnabled !== '0') lifecycle.start();
      } catch { throw new ServiceDependencyError(); }
    }
  };
}
