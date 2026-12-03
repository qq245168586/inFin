import { request } from 'node:https';
import { createHmac } from 'node:crypto';
import { pipeline } from 'node:stream/promises';
import type { OssUploadPort } from './application.js';
import { requiredConfiguration } from '../service-runtime/config.js';

/** Streaming OSS V1 PUT; configuration is a snapshot from the composition root, never ambient env. */
export function configuredOss(env: NodeJS.ProcessEnv): { upload: OssUploadPort; publicBase: URL } {
  const accessKeyId = requiredConfiguration(env, 'OSS_ACCESS_KEY_ID').trim();
  const accessKeySecret = requiredConfiguration(env, 'OSS_ACCESS_KEY_SECRET').trim();
  const bucket = requiredConfiguration(env, 'OSS_BUCKET').trim();
  if (!/^[a-z0-9][a-z0-9-]{1,61}[a-z0-9]$/.test(bucket)) throw new Error('Invalid OSS_BUCKET');
  const endpoint = new URL(requiredConfiguration(env, 'OSS_ENDPOINT'));
  const publicBase = new URL(requiredConfiguration(env, 'OSS_PUBLIC_BASE_URL'));
  for (const url of [endpoint, publicBase]) {
    if (url.protocol !== 'https:' || url.username || url.password || url.search || url.hash) throw new Error('Explicit HTTPS OSS origin required');
  }
  if (endpoint.pathname !== '/' || endpoint.port) throw new Error('Invalid OSS_ENDPOINT');
  const origin = `https://${bucket}.${endpoint.hostname}`;
  const prefix = (env.OSS_OBJECT_PREFIX || '').replace(/^\/+|\/+$/g, '');
  if (prefix.split('/').some(part => ['.', '..'].includes(part)) || /[\x00-\x1f\\]/.test(prefix)) throw new Error('Invalid OSS_OBJECT_PREFIX');
  return { publicBase, upload: { async put({ filename, mimeType, body }) {
    const key = [prefix, filename].filter(Boolean).join('/');
    const encoded = key.split('/').map(encodeURIComponent).join('/');
    const date = new Date().toUTCString();
    const contentType = mimeType || 'application/octet-stream';
    const signature = createHmac('sha1', accessKeySecret).update(`PUT\n\n${contentType}\n${date}\n/${bucket}/${key}`).digest('base64');
    let req: ReturnType<typeof request>;
    let timer: ReturnType<typeof setTimeout>;
    const response = new Promise<void>((resolve, reject) => {
      req = request(`${origin}/${encoded}`, { method: 'PUT', headers: {
        Authorization: `OSS ${accessKeyId}:${signature}`, Date: date, 'Content-Type': contentType
      } });
      req.once('error', () => reject(new Error('OSS upload unavailable')));
      req.once('response', res => {
        const successful = Boolean(res.statusCode && res.statusCode >= 200 && res.statusCode < 300);
        res.destroy();
        if (successful) resolve(); else reject(new Error('OSS upload rejected'));
      });
      timer = setTimeout(() => { req.destroy(); reject(new Error('OSS upload timeout')); }, 120000);
    });
    try { await Promise.all([response, pipeline(body, req!)]); }
    catch { req!.destroy(); body.destroy(); throw new Error('OSS upload unavailable'); }
    finally { clearTimeout(timer!); }
    return { filename: key, storage: 'oss' as const, url: `${publicBase.href.replace(/\/+$/, '')}/${encoded}` };
  } } };
}
