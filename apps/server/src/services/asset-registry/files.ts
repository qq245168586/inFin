import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { createHash, randomBytes } from 'node:crypto';
import { Transform, type Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { openAppPackageFile } from '../app-package-path.js';

export function assertFilename(name: string) {
  if (!name || name === '.' || name === '..' || /[\x00-\x1f\x7f/\\]/.test(name) || path.basename(name) !== name) throw new Error('Unsafe asset filename');
}
export function assertRoot(root: string) {
  if (!path.isAbsolute(root) || path.resolve(root) === path.parse(root).root) throw new Error('Explicit asset directory required');
}
export async function checkedRoot(root: string) {
  assertRoot(root);
  const stat = await fsp.lstat(root);
  if (!stat.isDirectory()) throw new Error('Asset root must be a non-symlink directory');
  return fsp.realpath(root);
}
function fingerprint(fd: number) {
  const stat = fs.fstatSync(fd, { bigint: true });
  return [stat.dev, stat.ino, stat.size, stat.mtimeNs, stat.ctimeNs].join(':');
}
/** Per-root bounded hash cache. A fresh checked descriptor and nanosecond stat are required on every scan. */
export class PackageDiscoveryCache {
  entries = new Map<string, { fingerprint: string; checksum: string }>();
  constructor(readonly root: string, readonly maxEntries = 4096) {
    assertRoot(root);
    if (!Number.isSafeInteger(maxEntries) || maxEntries < 1 || maxEntries > 100000) throw new Error('Invalid package cache size');
  }
}
export async function discoverPackages(root: string, cache?: PackageDiscoveryCache) {
  if (cache && cache.root !== root) throw new Error('Package cache belongs to another root');
  await checkedRoot(root);
  const entries = (await fsp.readdir(root, { withFileTypes: true })).filter(entry => entry.isFile() && entry.name.toLowerCase().endsWith('.apk'));
  const files: Record<string, any>[] = [];
  const next = new Map<string, { fingerprint: string; checksum: string }>();
  for (const entry of entries.sort((a, b) => a.name < b.name ? -1 : a.name > b.name ? 1 : 0)) {
    const file = openAppPackageFile(root, encodeURIComponent(entry.name));
    // An unstable entry invalidates the snapshot; never withdraw unrelated records on partial IO failure.
    if (!file) throw new Error('Asset changed during discovery');
    try {
      const before = fingerprint(file.fd), previous = cache?.entries.get(entry.name);
      let checksum: string;
      if (previous?.fingerprint === before) checksum = previous.checksum;
      else {
        const hash = createHash('sha256');
        for await (const chunk of fs.createReadStream('', { fd: file.fd, autoClose: false })) hash.update(chunk);
        checksum = hash.digest('hex');
      }
      const after = fs.fstatSync(file.fd);
      const current = openAppPackageFile(root, encodeURIComponent(entry.name));
      if (!current) throw new Error('Asset changed during discovery');
      try {
        if (fingerprint(file.fd) !== before || fingerprint(current.fd) !== before) throw new Error('Asset changed during discovery');
      } finally { fs.closeSync(current.fd); }
      if (cache && next.size < cache.maxEntries) next.set(entry.name, { fingerprint: before, checksum });
      files.push({ filename: entry.name, sizeBytes: after.size, checksum,
        createTime: new Date(after.birthtimeMs || after.mtimeMs || Date.now()).toISOString(),
        updateTime: new Date(after.mtimeMs || Date.now()).toISOString() });
    } finally { fs.closeSync(file.fd); }
  }
  // Failed/partial scans cannot poison the cache; disappeared names are evicted on success.
  if (cache) cache.entries = next;
  return files;
}

export function digestStream(maxBytes: number) {
  const hash = createHash('sha256'); let sizeBytes = 0;
  const stream = new Transform({ transform(chunk, _encoding, callback) {
    sizeBytes += chunk.length;
    if (sizeBytes > maxBytes) { callback(new Error('Asset upload too large')); return; }
    hash.update(chunk); callback(null, chunk);
  } });
  return { stream, result: () => ({ checksum: hash.digest('hex'), sizeBytes }) };
}

/** Stage privately, then publish without replacing any existing inode; never buffer an entire asset. */
export async function publishFile(root: string, filename: string, body: Readable, maxBytes: number) {
  assertFilename(filename);
  const realRoot = await checkedRoot(root);
  const temporary = path.join(realRoot, `.upload-${randomBytes(16).toString('hex')}.part`);
  const final = path.join(realRoot, filename);
  const digest = digestStream(maxBytes);
  try {
    await pipeline(body, digest.stream, fs.createWriteStream(temporary, { flags: 'wx', mode: 0o600 }));
    if (await checkedRoot(root) !== realRoot) throw new Error('Asset root changed');
    await fsp.link(temporary, final);
    return digest.result();
  } finally { await fsp.rm(temporary, { force: true }); }
}
