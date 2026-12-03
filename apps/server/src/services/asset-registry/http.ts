import path from 'node:path';
import type { IncomingMessage, ServerResponse, RequestListener } from 'node:http';
import { sendJson } from '../../utils/http.js';
import { sendAppPackageFile } from '../app-package-path.js';
import { authenticateOwnerRequest, type IdentityPort } from '../service-runtime/identity.js';
import type { AssetRegistryApplication } from './application.js';
import type { AssetCoursePort, AssetDevicePort, ActionThumbnailPort } from './ports.js';
import type { TvDiagnosticFiles } from '../tv-diagnostic-files.js';
import { handleTvDiagnosticUpload } from '../../interfaces/http/tv-diagnostic-upload.js';
import { DiagnosticError, simulatorDiagnosticIdentity } from '../tv-diagnostic-schema.js';
import { assertRoot } from './files.js';
import { createAssetMediaDelivery, type AssetMediaDeliveryOptions } from './media-delivery.js';

const mimeByExtension: Record<string, string> = { '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.png': 'image/png',
  '.gif': 'image/gif', '.webp': 'image/webp', '.svg': 'image/svg+xml', '.mp4': 'video/mp4', '.mov': 'video/quicktime', '.webm': 'video/webm' };
const guessMimeType = (filename: string) => mimeByExtension[path.extname(filename).toLowerCase()] || 'application/octet-stream';

/** Domain HTTP owner. No database, identity, root or OSS defaults; caller composes dependencies. */
export interface AssetHttpPorts {
  course?: AssetCoursePort; device?: AssetDevicePort; thumbnails?: ActionThumbnailPort;
  /** Construct with an explicit root; never use the module's ambient singleton. */
  diagnostics?: TvDiagnosticFiles;
  mediaDelivery?: AssetMediaDeliveryOptions;
}
export function assetRegistryHandler(app: AssetRegistryApplication, identity: IdentityPort, ports: AssetHttpPorts = {}) {
  if (ports.diagnostics) assertRoot(ports.diagnostics.root);
  const sendLocalMedia = createAssetMediaDelivery(ports.mediaDelivery);
  return async (request: IncomingMessage, response: ServerResponse, url: URL): Promise<boolean> => {
      const apkUpload = request.method === 'POST' && url.pathname === '/api/app-packages/upload';
      const scan = request.method === 'POST' && url.pathname === '/api/app-packages/scan';
      const mediaUpload = request.method === 'POST' && ['/api/upload/video', '/api/upload/image'].includes(url.pathname);
      const diagnostic = request.method === 'POST' && ['/api/tv/diagnostics', '/api/websimulator/diagnostics'].includes(url.pathname);
      const read = ['GET', 'HEAD'].includes(request.method || '');
      const thumbnail = read ? /^\/api\/actions\/(\d+)\/thumbnail$/.exec(url.pathname) : null;
      const recognized = diagnostic || Boolean(thumbnail) || apkUpload || scan || mediaUpload || (read && (url.pathname === '/api/app-packages'
        || url.pathname.startsWith('/api/app-packages/files/') || url.pathname.startsWith('/api/media/')));
      if (!recognized) return false;
    try {
      if (diagnostic && url.pathname === '/api/tv/diagnostics') {
        if (!ports.device || !ports.diagnostics) throw new Error('Diagnostic dependencies unavailable');
        const device = await ports.device.authenticateDiagnosticUpload(request.headers);
        if (!device || !/^[A-Za-z0-9_-]{1,80}$/.test(device.deviceId) || !/^[A-Za-z0-9_-]{1,80}$/.test(device.accountNamespace)
          || !/^[A-Za-z0-9._-]{1,40}$/.test(device.appVersion) || !Number.isInteger(device.screenNumber)
          || device.screenNumber < 1 || device.screenNumber > 5 || (device.source && device.source !== 'tv')) {
          throw new DiagnosticError(403, 'DEVICE_IDENTITY_MISMATCH', 'Device binding or credential is invalid.');
        }
        await handleTvDiagnosticUpload(request, response, () => device, ports.diagnostics); return true;
      }
      const auth = await authenticateOwnerRequest(request, response, url, identity, apkUpload || scan ? 'superadmin' : mediaUpload || thumbnail || diagnostic ? 'user' : 'optional');
      if (auth.handled) { request.resume(); return true; }
      const actor = 'user' in auth ? auth.user : null;
      if ((apkUpload || mediaUpload) && Number(request.headers['content-length']) > app.maxUploadBytes) {
        request.resume(); sendJson(response, 413, { message: 'Asset upload too large' }); return true;
      }
      if (diagnostic) {
        if (!ports.diagnostics) throw new Error('Diagnostic storage unavailable');
        await handleTvDiagnosticUpload(request, response, () => simulatorDiagnosticIdentity(actor!), ports.diagnostics); return true;
      }
      if (thumbnail) {
        if (!ports.course || !ports.thumbnails) throw new Error('Thumbnail dependencies unavailable');
        const coursePackageId = Number(url.searchParams.get('coursePackageId') || request.headers['x-course-package-id']) || 0;
        const action = await ports.course.getActionForThumbnail({ actionId: Number(thumbnail[1]), actor: actor!,
          ...(coursePackageId > 0 ? { coursePackageId } : {}) });
        if (!action?.media?.url) { sendJson(response, 404, { message: '\u52a8\u4f5c\u89c6\u9891\u4e0d\u5b58\u5728\u3002' }); return true; }
        const file = await ports.thumbnails.getOrCreate(action);
        if (!file || !sendLocalMedia(request, response, file.root, encodeURIComponent(file.filename), { filename: file.filename, type: 'image/jpeg' }, false)) {
          sendJson(response, 404, { message: '\u52a8\u4f5c\u7f29\u7565\u56fe\u4e0d\u53ef\u7528\u3002' });
        }
        return true;
      }
      if (apkUpload) {
        const platform = (url.searchParams.get('platform') || '').trim().toLowerCase();
        const version = (url.searchParams.get('version') || '').trim();
        if (!['tv', 'coach'].includes(platform) || !version) {
          sendJson(response, 400, { message: !['tv', 'coach'].includes(platform) ? '\u5b89\u88c5\u5305\u5e73\u53f0\u65e0\u6548\u3002' : '\u5b89\u88c5\u5305\u7248\u672c\u53f7\u4e0d\u80fd\u4e3a\u7a7a\u3002' }); return true;
        }
        const data = await app.uploadAppPackage(request, { platform, version, originalName: url.searchParams.get('filename') || 'app-release.apk',
          label: url.searchParams.get('label') || '', notes: url.searchParams.get('notes') || '' });
        sendJson(response, 201, { data }); return true;
      }
      if (mediaUpload) {
        const originalName = url.searchParams.get('filename') || 'asset.bin';
        const data = await app.uploadMedia(request, { originalName, mimeType: request.headers['content-type'] || guessMimeType(originalName),
          kind: url.pathname.endsWith('/video') ? 'video' : 'image' });
        sendJson(response, 201, { data }); return true;
      }
      if (scan || url.pathname === '/api/app-packages') {
        const packages = scan ? await app.rescanAppPackages() : await app.listAppPackages(url.searchParams.get('platform') || '');
        sendJson(response, 200, { data: { generatedAt: new Date().toISOString(), storageDirectory: app.getAppPackageRoot(), packages } }); return true;
      }
      if (url.pathname.startsWith('/api/app-packages/files/')) {
        if (!sendAppPackageFile(request, response, app.getAppPackageRoot(), url.pathname.slice('/api/app-packages/files/'.length))) sendJson(response, 404, { message: '\u5b89\u88c5\u5305\u4e0d\u5b58\u5728\u3002' });
        return true;
      }
      const encoded = url.pathname.slice('/api/media/'.length);
      let filename: string;
      try { filename = decodeURIComponent(encoded); } catch { sendJson(response, 404, { message: '\u5a92\u4f53\u6587\u4ef6\u4e0d\u5b58\u5728\u3002' }); return true; }
      const media = await app.getMediaRecord(filename);
      if (!media || !sendLocalMedia(request, response, app.getMediaRoot(), encoded, { ...media, type: media.type || guessMimeType(filename) })) sendJson(response, 404, { message: '\u5a92\u4f53\u6587\u4ef6\u4e0d\u5b58\u5728\u3002' });
    } catch (error) {
      request.resume();
      if (!response.headersSent && error instanceof DiagnosticError) sendJson(response, error.status, { code: error.code, message: error.message });
      else if (!response.headersSent) sendJson(response, 503, { code: 'ASSET_REGISTRY_UNAVAILABLE', message: 'Asset dependency unavailable' });
      else response.destroy();
    }
    return true;
  };
}

/** Convenience for isolated tests; the production host uses the boolean async handler directly. */
export function assetRegistryRequestListener(app: AssetRegistryApplication, identity: IdentityPort, ports: AssetHttpPorts = {}): RequestListener {
  const handler = assetRegistryHandler(app, identity, ports);
  return (req, res) => { void handler(req, res, new URL(req.url || '/', 'http://localhost')).then(handled => {
    if (!handled) sendJson(res, 404, { message: 'Not found' });
  }).catch(() => { if (!res.headersSent) sendJson(res, 503, { message: 'Asset service unavailable' }); else res.destroy(); }); };
}
