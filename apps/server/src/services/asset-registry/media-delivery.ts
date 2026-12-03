import fs from 'node:fs';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { sendEmpty } from '../../utils/http.js';
import { openAppPackageFile } from '../app-package-path.js';

export interface AssetMediaDeliveryOptions {
  xAccelPrefix?: string;
  log?: (details: Record<string, unknown>) => void;
}

function prefix(value: string) {
  if (!value) return '';
  if (!/^\/(?:[A-Za-z0-9_-]+\/)*[A-Za-z0-9_-]+\/?$/.test(value)) throw new Error('Invalid media X-Accel prefix');
  return value.replace(/\/$/, '') + '/';
}
const header = (req: IncomingMessage, name: string) => String(req.headers[name] || '').slice(0, 512);

/** Safe FD fallback plus the deployed Nginx internal-redirect contract. No ambient configuration. */
export function createAssetMediaDelivery(options: AssetMediaDeliveryOptions = {}) {
  const xAccelPrefix = prefix(options.xAccelPrefix ?? '');
  const activeDownloads = new Set<string>();
  const log = options.log ?? (details => console.info(`[media-delivery] ${JSON.stringify(details)}`));
  return (req: IncomingMessage, res: ServerResponse, root: string, encoded: string, media: Record<string, any>, cache = true) => {
    const file = openAppPackageFile(root, encoded);
    if (!file) return false;
    let transferred = false;
    const started = Date.now(), filename = decodeURIComponent(encoded);
    const record = (status: number, bytes: number, deliveryMode: string) => {
      try { log({ deviceId: header(req, 'x-infini-device-id') || '-', screenNumber: header(req, 'x-infini-screen-number') || '-',
        checksum: header(req, 'x-infini-media-checksum') || media.checksum || '-', appVersion: header(req, 'x-infini-app-version') || '-',
        intent: header(req, 'x-infini-media-intent') || '-', range: header(req, 'range') || '-', method: req.method || 'GET',
        filename, status, bytes, durationMs: Date.now() - started, deliveryMode }); } catch { /* Logging cannot change delivery. */ }
    };
    try {
      const total = file.stats.size;
      const checksum = String(media.checksum || '').replace(/[^a-zA-Z0-9_-]/g, '');
      const etag = checksum ? `"sha256-${checksum}"` : `"file-${total.toString(16)}-${Math.floor(file.stats.mtimeMs).toString(16)}"`;
      const modified = Math.floor(file.stats.mtimeMs / 1000) * 1000;
      const headers: Record<string, string> = cache ? { 'Cache-Control': 'public, max-age=31536000, immutable', ETag: etag,
        'Last-Modified': file.stats.mtime.toUTCString(), 'Accept-Ranges': 'bytes' } : { 'Accept-Ranges': 'bytes' };
      const conditional = req.headers['if-none-match'];
      const notModified = conditional ? conditional.split(',').some(value => value.trim() === '*' || value.trim().replace(/^W\//, '') === etag)
        : Date.parse(header(req, 'if-modified-since')) >= modified;
      if (cache && notModified) { sendEmpty(res, 304, headers); record(304, 0, 'cache-validation'); return true; }
      if (cache && xAccelPrefix) {
        // Nginx applies Range/If-Range and its device/resource limit after the internal redirect.
        sendEmpty(res, 200, { ...headers, 'Content-Type': media.type, 'Content-Length': total,
          'X-Accel-Redirect': `${xAccelPrefix}${encodeURIComponent(filename)}` });
        record(200, total, 'x-accel'); return true;
      }
      let start = 0, end = total - 1;
      const ifRange = header(req, 'if-range');
      const range = !ifRange || ifRange === etag || (!ifRange.startsWith('W/') && Date.parse(ifRange) >= modified) ? req.headers.range : undefined;
      if (range) {
        const match = /^bytes=(\d*)-(\d*)$/.exec(range);
        if (match && (match[1] || match[2])) {
          if (match[1]) { start = Number(match[1]); end = match[2] ? Math.min(Number(match[2]), total - 1) : end; }
          else { const suffix = Number(match[2]); start = Number.isSafeInteger(suffix) && suffix > 0 ? Math.max(0, total - suffix) : total; }
        } else start = total;
        if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start >= total || start > end) {
          sendEmpty(res, 416, { ...headers, 'Content-Range': `bytes */${total}` }); record(416, 0, 'node-stream'); return true;
        }
      }
      const outgoing = { ...headers, 'Content-Type': media.type, 'Content-Length': range ? end - start + 1 : total,
        ...(range ? { 'Content-Range': `bytes ${start}-${end}/${total}` } : {}) };
      const status = range ? 206 : 200;
      if (req.method === 'HEAD' || !total) { sendEmpty(res, status, outgoing); record(status, 0, 'node-stream'); return true; }
      const device = header(req, 'x-infini-device-id'), screen = header(req, 'x-infini-screen-number');
      const key = header(req, 'x-infini-media-intent') === 'cache' && device && !device.includes(':') && /^[1-5]$/.test(screen)
        ? `${device}:${screen}:${filename}` : null;
      if (key && activeDownloads.has(key)) { sendEmpty(res, 429, { 'Retry-After': '5' }); record(429, 0, 'download-limit'); return true; }
      if (key) activeDownloads.add(key);
      let released = false;
      const release = () => { if (!released && key) activeDownloads.delete(key); released = true; };
      res.once('close', release); res.once('finish', release);
      try {
        res.writeHead(status, { ...outgoing, 'Access-Control-Allow-Origin': '*',
          'Access-Control-Allow-Headers': 'Content-Type, Authorization', 'Access-Control-Allow-Methods': 'GET,HEAD,POST,PUT,DELETE,OPTIONS' });
        const stream = fs.createReadStream('', { fd: file.fd, autoClose: true, start, end });
        transferred = true;
        const abort = () => stream.destroy();
        res.once('close', abort);
        stream.once('close', () => { res.off('close', abort); release(); record(status, stream.bytesRead, 'node-stream'); });
        stream.once('error', () => res.destroy()); stream.pipe(res);
      } catch (error) { release(); throw error; }
      return true;
    } finally { if (!transferred) fs.closeSync(file.fd); }
  };
}
