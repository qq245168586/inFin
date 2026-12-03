import fs from 'node:fs/promises';
import { constants } from 'node:fs';
import path from 'node:path';
import type { OwnerContext, OwnerApplication } from '../service-runtime/context.js';
import { requiredConfiguration } from '../service-runtime/config.js';
import { requireInternalCredential, validateInternalToken } from '../service-runtime/internal.js';
import { TvDiagnosticFiles } from '../tv-diagnostic-files.js';
import type { DiagnosticIdentity } from '../tv-diagnostic-schema.js';
import { AssetRegistryRepository } from './repository.js';
import { AssetRegistryApplication } from './application.js';
import { assetRegistryHandler } from './http.js';
import { createAssetInternalHandler } from './http-internal.js';
import { AssetThumbnailFiles, verifyThumbnailCapabilities, type ThumbnailOptions } from './thumbnails.js';
import { checkedRoot } from './files.js';
import type { ThumbnailAction } from './ports.js';
import { configuredOss } from './oss.js';
import { createOpsAssetReadHandler } from '../ops-api/asset-read.js';
import { createOpsDatabaseStatusHandler } from '../ops-api/database-status.js';

export const ASSET_DEPENDENCY_RPC = Object.freeze({
  action: '/internal/course/action-for-thumbnail', diagnosticAuth: '/internal/device/diagnostics/authenticate'
});

export async function createAssetOwner(ctx: OwnerContext): Promise<OwnerApplication> {
  if (ctx.config.name !== 'asset' || !ctx.uow) throw new Error('Asset owner requires its PostgreSQL unit of work');
  const env = { ...ctx.config.env };
  const token = ctx.config.internalToken;
  validateInternalToken(token);
  const mediaRoot = requiredConfiguration(env, 'INFINI_ASSET_MEDIA_ROOT');
  const appPackageRoot = requiredConfiguration(env, 'INFINI_ASSET_PACKAGE_ROOT');
  const diagnosticRoot = requiredConfiguration(env, 'INFINI_DIAGNOSTIC_ROOT');
  const ffmpegPath = requiredConfiguration(env, 'INFINI_ASSET_FFMPEG_PATH');
  if (!path.isAbsolute(ffmpegPath)) throw new Error('INFINI_ASSET_FFMPEG_PATH must be absolute');
  const mode = requiredConfiguration(env, 'INFINI_ASSET_STORAGE');
  if (!['local', 'oss'].includes(mode)) throw new Error('INFINI_ASSET_STORAGE must be local or oss');
  const oss = mode === 'oss' ? configuredOss(env) : undefined;
  const maxUploadBytes = env.INFINI_ASSET_MAX_UPLOAD_BYTES === undefined ? undefined : Number(env.INFINI_ASSET_MAX_UPLOAD_BYTES);
  const course = ctx.rpc('course'), device = ctx.rpc('device');
  const repository = new AssetRegistryRepository(ctx.uow);
  const app = new AssetRegistryApplication(repository, { mediaRoot, appPackageRoot, maxUploadBytes, oss: oss?.upload });
  const diagnostics = new TvDiagnosticFiles(diagnosticRoot);
  const localInput = (env.INFINI_THUMBNAIL_LOCAL_INPUT ?? 'dev-fd') as ThumbnailOptions['localInput'];
  const thumbnails = new AssetThumbnailFiles({ mediaRoot, ffmpegPath, localInput,
    maxConcurrent: env.INFINI_THUMBNAIL_CONCURRENCY === undefined ? undefined : Number(env.INFINI_THUMBNAIL_CONCURRENCY),
    maxQueued: env.INFINI_THUMBNAIL_QUEUE_LIMIT === undefined ? undefined : Number(env.INFINI_THUMBNAIL_QUEUE_LIMIT),
    queueTimeoutMs: env.INFINI_THUMBNAIL_QUEUE_TIMEOUT_MS === undefined ? undefined : Number(env.INFINI_THUMBNAIL_QUEUE_TIMEOUT_MS),
    remoteSource: oss ? async action => {
    const url = new URL(action.media!.url);
    const prefix = oss.publicBase.pathname.replace(/\/+$/, '') + '/';
    if (url.origin !== oss.publicBase.origin || !url.pathname.startsWith(prefix) || url.username || url.password) return null;
    return url.href;
  } : undefined });
  const readiness = async () => {
    for (const root of [mediaRoot, appPackageRoot, diagnosticRoot]) {
      await checkedRoot(root); await fs.access(root, constants.R_OK | constants.W_OK);
    }
    await fs.access(ffmpegPath, constants.X_OK);
    const health = await ctx.uow!.healthCheck();
    if (!health.ok) throw new Error('Asset PostgreSQL unavailable');
    await ctx.uow!.transaction(async tx => {
      const state = await tx.query('SELECT revision FROM asset_registry_generation WHERE singleton=1');
      if (state.rows.length !== 1) throw new Error('Asset schema not initialized');
      await tx.query('SELECT id,url,source_order FROM media_assets LIMIT 0');
      await tx.query('SELECT id,visible FROM app_packages LIMIT 0');
    });
  };
  await verifyThumbnailCapabilities({ ffmpegPath, localInput });
  await readiness();
  const handler = assetRegistryHandler(app, ctx.identity, { diagnostics, thumbnails,
    mediaDelivery: { xAccelPrefix: env.INFINI_MEDIA_X_ACCEL_PREFIX ?? '' },
    device: { authenticateDiagnosticUpload: headers => device.call<DiagnosticIdentity | null>(ASSET_DEPENDENCY_RPC.diagnosticAuth, { headers }) },
    course: { getActionForThumbnail: input => course.call<ThumbnailAction | null>(ASSET_DEPENDENCY_RPC.action, input) } });
  const timer = setInterval(() => { void diagnostics.cleanup().catch(() => {}); }, 3600000);
  timer.unref();
  return { handlers: [createAssetInternalHandler(app, req => requireInternalCredential(req, token)),
    createOpsAssetReadHandler(app, req => requireInternalCredential(req, token)), createOpsDatabaseStatusHandler(ctx), handler], readiness,
    async close() { clearInterval(timer); await diagnostics.cleanup(); } };
}
