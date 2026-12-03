import path from 'node:path';
import type { OwnerContext, OwnerApplication } from '../service-runtime/context.js';
import { requiredConfiguration } from '../service-runtime/config.js';
import { TvDiagnosticFiles } from '../tv-diagnostic-files.js';
import type { TvDiagnosticQuery } from '../tv-diagnostic-files.js';
import { mqttConnectionCredentials } from '../../config/runtime-secrets.js';
import { createOpsHttpHandler } from './http.js';
import { checkedDirectory, OpsLogFiles } from './log-files.js';
import { OpsMqttEvents } from './mqtt-events.js';
import { createOpsReadPorts } from './rpc.js';
import { PostgresBackupInventory } from './backup-inventory.js';

/** Explicit roots and broker only. Readiness never calls another owner RPC. */
export async function createOpsOwner(ctx: OwnerContext): Promise<OwnerApplication> {
  if (ctx.config.name !== 'ops' || ctx.uow) throw new Error('Ops owner is an aggregate, not a database owner');
  const env = { ...ctx.config.env };
  const dataRoot = requiredConfiguration(env, 'INFINI_DATA_ROOT');
  const diagnosticRoot = requiredConfiguration(env, 'INFINI_DIAGNOSTIC_ROOT');
  if (env.MQTT_CLIENT_FALLBACK_DIRECT !== '0') throw new Error('Ops requires explicit disabled direct MQTT fallback');
  const backups = new PostgresBackupInventory(requiredConfiguration(env, 'INFINI_POSTGRES_BACKUP_ROOT'));
  if (!path.isAbsolute(dataRoot) || !path.isAbsolute(diagnosticRoot)) throw new Error('Ops paths must be absolute');
  const url = env.MQTT_URL || requiredConfiguration(env, 'MQTT_WSS_URL');
  mqttConnectionCredentials(url, env);
  const control = env.MQTT_TOPIC_CONTROL || 'infini/tv/control';
  const session = env.MQTT_TOPIC_SESSION || 'infini/tv/session';
  if ([control, session].some(value => /[\x00-\x20+#]/.test(value))) throw new Error('Invalid MQTT topic configuration');
  const http = env.MQTT_CLIENT_HTTP_URL || env.MQTT_GATEWAY_URL || '';
  if (http && !['http:', 'https:'].includes(new URL(http).protocol)) throw new Error('Invalid MQTT HTTP configuration');
  const reads = createOpsReadPorts(ctx, { url, accountNamespace: '', topic: `${control}/__unbound__`, sessionTopic: `${session}/__unbound__`,
    mqttClientHttpUrl: http, fallbackDirect: false }, backups);
  const logs = new OpsLogFiles(dataRoot, env.MQTT_LOG_RETENTION_DAYS === undefined ? 7 : Math.max(3, Number(env.MQTT_LOG_RETENTION_DAYS)));
  const events = new OpsMqttEvents(logs, env);
  const files = new TvDiagnosticFiles(diagnosticRoot);
  await checkedDirectory(diagnosticRoot);
  await backups.readiness();
  const diagnostics = { async query(input: TvDiagnosticQuery) { await checkedDirectory(diagnosticRoot); return files.query(input); } };
  const httpOwner = createOpsHttpHandler({ identity: ctx.identity, events, diagnostics, reads });
  let retentionFailure = false;
  let cleanup: Promise<void> | undefined;
  const sweep = () => cleanup ??= (async () => {
    try { await events.cleanup(); await files.cleanup(); retentionFailure = false; }
    catch { retentionFailure = true; }
  })().finally(() => { cleanup = undefined; });
  try { await events.start(); await sweep(); if (retentionFailure) throw new Error('Ops retention unavailable'); }
  catch (error) { httpOwner.close(); await events.close(); throw error; }
  const timer = setInterval(() => { void sweep(); }, 3600_000); timer.unref();
  let closed = false;
  return { handlers: [httpOwner.handler], async readiness() {
    if (closed || retentionFailure) throw new Error('Ops owner unavailable');
    await checkedDirectory(diagnosticRoot); await backups.readiness(); await events.readiness();
  }, async close() {
    if (closed) return; closed = true; clearInterval(timer); httpOwner.close();
    try { await events.close(); } finally { await cleanup; }
  } };
}
