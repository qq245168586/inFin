import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { randomBytes } from 'node:crypto';
import { spawn } from 'node:child_process';
import { buildActionThumbnailKey } from '../media-thumbnails.js';
import { openAppPackageFile } from '../app-package-path.js';
import { checkedRoot, assertRoot } from './files.js';
import type { ActionThumbnailPort, ThumbnailAction } from './ports.js';

export interface ThumbnailOptions {
  mediaRoot: string; ffmpegPath?: string; timeoutMs?: number;
  maxConcurrent?: number; maxQueued?: number; queueTimeoutMs?: number;
  localInput?: 'dev-fd' | 'fd';
  /** Deployment-owned allowlist/OSS signer. Never pass an unvalidated request URL here. */
  remoteSource?: (action: ThumbnailAction) => Promise<string | null>;
}

/** Local input is an already-checked inherited FD. Remote IO belongs to ffmpeg, never a Node whole-video download. */
export class AssetThumbnailFiles implements ActionThumbnailPort {
  private readonly pending = new Map<string, Promise<{ root: string; filename: string } | null>>();
  private active = 0;
  private readonly waiting: Array<{ admit(): void }> = [];
  private readonly concurrency: number;
  private readonly queueLimit: number;
  private readonly queueTimeout: number;
  constructor(private readonly options: ThumbnailOptions) {
    assertRoot(options.mediaRoot);
    if (options.localInput !== undefined && !['dev-fd', 'fd'].includes(options.localInput)) throw new Error('Invalid thumbnail local input');
    this.concurrency = options.maxConcurrent ?? 2;
    this.queueLimit = options.maxQueued ?? 16;
    this.queueTimeout = options.queueTimeoutMs ?? 5000;
    for (const [value, min, max] of [[this.concurrency, 1, 8], [this.queueLimit, 0, 128], [this.queueTimeout, 1, 30000],
      [options.timeoutMs ?? 25000, 1, 120000]]) {
      if (!Number.isSafeInteger(value) || value < min || value > max) throw new Error('Invalid thumbnail limits');
    }
  }

  private async acquire() {
    if (this.active < this.concurrency) { this.active++; return; }
    if (this.waiting.length >= this.queueLimit) throw new Error('Thumbnail renderer busy');
    await new Promise<void>((resolve, reject) => {
      const entry = { admit: () => { clearTimeout(timer); resolve(); } };
      const timer = setTimeout(() => {
        const index = this.waiting.indexOf(entry);
        if (index >= 0) this.waiting.splice(index, 1);
        reject(new Error('Thumbnail queue timed out'));
      }, this.queueTimeout);
      this.waiting.push(entry);
    });
  }
  private async boundedRender(action: ThumbnailAction, key: string) {
    await this.acquire();
    try { return await this.render(action, key); }
    finally {
      const next = this.waiting.shift();
      if (next) next.admit(); else this.active--;
    }
  }

  getOrCreate(action: ThumbnailAction) {
    if (!action.media?.url) return Promise.resolve(null);
    const key = buildActionThumbnailKey(action);
    if (!this.pending.has(key)) {
      const operation = this.boundedRender(action, key).finally(() => this.pending.delete(key));
      this.pending.set(key, operation);
    }
    return this.pending.get(key)!;
  }
  private async render(action: ThumbnailAction, key: string) {
    const mediaRoot = await checkedRoot(this.options.mediaRoot);
    const root = path.join(mediaRoot, '_action-thumbnails');
    await fsp.mkdir(root, { recursive: true }); await checkedRoot(root);
    const filename = `${key}.jpg`;
    const cached = openAppPackageFile(root, filename);
    if (cached) { fs.closeSync(cached.fd); if (cached.stats.size) return { root, filename }; }
    const input = action.media?.filename ? openAppPackageFile(mediaRoot, encodeURIComponent(action.media.filename)) : null;
    let remote: string | null = null;
    if (!input && this.options.remoteSource) {
      remote = await this.options.remoteSource(action);
      if (remote) {
        const url = new URL(remote);
        if (url.protocol !== 'https:' || url.username || url.password) throw new Error('Unsafe remote thumbnail source');
      }
    }
    if (!input && !remote) return null;
    const temp = path.join(root, `.${randomBytes(16).toString('hex')}.tmp.jpg`);
    try {
      // Both modes preserve seekability; /dev/fd also works with ffmpeg builds predating the fd protocol.
      const source = input ? (this.options.localInput === 'fd' ? 'fd:' : '/dev/fd/3') : remote!;
      try {
        await this.ffmpeg(source, temp, input?.fd, '00:00:00.400');
        if (!(await fsp.stat(temp)).size) throw new Error('Empty thumbnail');
      } catch {
        const retry = input && action.media?.filename ? openAppPackageFile(mediaRoot, encodeURIComponent(action.media.filename)) : null;
        try {
          if (input && (!retry || retry.stats.dev !== input.stats.dev || retry.stats.ino !== input.stats.ino)) throw new Error('Thumbnail source changed');
          await this.ffmpeg(source, temp, retry?.fd, '00:00:00.000');
        } finally { if (retry) fs.closeSync(retry.fd); }
      }
      const output = openAppPackageFile(root, path.basename(temp));
      if (!output) throw new Error('Thumbnail output missing');
      fs.closeSync(output.fd);
      if (!output.stats.size) throw new Error('Thumbnail output empty');
      await fsp.rename(temp, path.join(root, filename));
      return { root, filename };
    } finally {
      if (input) fs.closeSync(input.fd);
      await fsp.rm(temp, { force: true });
    }
  }
  private ffmpeg(source: string, target: string, fd: number | undefined, seek: string): Promise<void> {
    const timeout = this.options.timeoutMs ?? 25000;
    if (!Number.isSafeInteger(timeout) || timeout < 1 || timeout > 120000) throw new Error('Invalid thumbnail timeout');
    return runFfmpeg(this.options.ffmpegPath || 'ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y',
        '-protocol_whitelist', fd === undefined ? 'https,tls,tcp' : this.options.localInput === 'fd' ? 'fd' : 'file',
        '-format_whitelist', 'mov,matroska,webm,avi,flv,mpeg,mpegts,ogg,h264,hevc,asf',
        // MOV reference movies must not reopen arbitrary files, even when file is allowed for /dev/fd.
        '-enable_drefs', '0', '-use_absolute_path', '0',
        ...(fd === undefined || this.options.localInput !== 'fd' ? [] : ['-fd', '3']), '-threads', '1', '-i', source, '-ss', seek,
        '-frames:v', '1', '-filter_threads', '1', '-vf', 'scale=720:-2', '-threads', '1', '-q:v', '5', target],
      timeout, fd);
  }
}

function runFfmpeg(binary: string, args: string[], timeout: number, fd?: number): Promise<void> {
    return new Promise((resolve, reject) => {
      const child = spawn(binary, args, { stdio: ['ignore', 'ignore', 'ignore', ...(fd === undefined ? [] : [fd])] });
      let timedOut = false;
      const timer = setTimeout(() => { timedOut = true; child.kill('SIGKILL'); }, timeout);
      child.once('error', () => { clearTimeout(timer); reject(new Error('Thumbnail renderer unavailable')); });
      child.once('close', code => {
        clearTimeout(timer);
        if (timedOut || code !== 0) reject(new Error(timedOut ? 'Thumbnail renderer timed out' : 'Thumbnail render failed'));
        else resolve();
      });
    });
}

/** Startup-only compatibility gate. An executable/version string alone cannot prove seekable decoding. */
export async function verifyThumbnailCapabilities(options: Pick<ThumbnailOptions, 'ffmpegPath' | 'localInput'>) {
  if (!options.ffmpegPath || !path.isAbsolute(options.ffmpegPath)) throw new Error('Explicit ffmpeg executable required');
  const root = await fsp.mkdtemp(path.join(os.tmpdir(), 'infini-thumbnail-probe-'));
  try {
    await fsp.chmod(root, 0o700);
    const filename = 'seek-probe.mp4';
    await runFfmpeg(options.ffmpegPath, ['-hide_banner', '-loglevel', 'error', '-nostdin', '-f', 'lavfi', '-i',
      'testsrc2=size=320x240:rate=25:duration=3', '-c:v', 'mpeg4', '-q:v', '2', '-threads', '1', path.join(root, filename)], 5000);
    if ((await fsp.stat(path.join(root, filename))).size < 256 * 1024) throw new Error('Seek probe too small');
    const renderer = new AssetThumbnailFiles({ mediaRoot: root, ...options, timeoutMs: 5000, maxConcurrent: 1, maxQueued: 0 });
    const image = await renderer.getOrCreate({ id: 1, media: { filename, url: `/api/media/${filename}` } });
    if (!image) throw new Error('Probe produced no image');
    const output = openAppPackageFile(image.root, image.filename);
    if (!output) throw new Error('Probe image unavailable');
    try {
      const magic = Buffer.alloc(3); fs.readSync(output.fd, magic, 0, 3, 0);
      if (output.stats.size < 100 || magic.toString('hex') !== 'ffd8ff') throw new Error('Probe image invalid');
    } finally { fs.closeSync(output.fd); }
  } catch {
    throw new Error('THUMBNAIL_FFMPEG_CAPABILITY_FAILED: seekable MP4 decode/JPEG encode required');
  } finally { await fsp.rm(root, { recursive: true, force: true }); }
}
