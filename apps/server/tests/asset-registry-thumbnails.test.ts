import { afterEach, test, expect, vi } from 'vitest';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { AssetThumbnailFiles, verifyThumbnailCapabilities } from '../src/services/asset-registry/thumbnails.js';

let root: string;
const ffmpeg = process.env.INFINI_TEST_FFMPEG || 'ffmpeg';
afterEach(async () => { vi.restoreAllMocks(); if (root) await fs.rm(root, { recursive: true, force: true }); });
async function directory() { root = await fs.mkdtemp(path.join(os.tmpdir(), 'asset-thumbnail-')); return root; }
const action = (filename: string, id = 1) => ({ id, media: { filename, url: `/api/media/${filename}` } });

function atomOffsets(bytes: Buffer) {
  const result: Record<string, number> = {};
  for (let offset = 0; offset + 8 <= bytes.length;) {
    const length = bytes.readUInt32BE(offset);
    if (length < 8 || offset + length > bytes.length) throw new Error('Invalid generated MP4 atom');
    result[bytes.toString('ascii', offset + 4, offset + 8)] = offset;
    offset += length;
  }
  return result;
}

test.each([{ mode: 'tail', localInput: 'dev-fd' }, { mode: 'faststart', localInput: 'dev-fd' },
  { mode: 'tail', localInput: 'fd' }, { mode: 'faststart', localInput: 'fd' }] as const)('real ffmpeg renders $mode moov via $localInput', async ({ mode, localInput }) => {
  await directory();
  const filename = `${mode}.mp4`;
  execFileSync(ffmpeg, ['-hide_banner', '-loglevel', 'error', '-f', 'lavfi', '-i', 'testsrc2=size=320x240:rate=25:duration=3',
    '-c:v', 'mpeg4', '-q:v', '2', '-threads', '1', ...(mode === 'faststart' ? ['-movflags', '+faststart'] : []),
    path.join(root, filename)], { timeout: 10000, stdio: 'ignore' });
  const bytes = await fs.readFile(path.join(root, filename)), atoms = atomOffsets(bytes);
  expect(bytes.length).toBeGreaterThan(256 * 1024);
  expect(mode === 'tail' ? atoms.moov > atoms.mdat : atoms.moov < atoms.mdat).toBe(true);
  const renderer = new AssetThumbnailFiles({ mediaRoot: root, ffmpegPath: ffmpeg, localInput });
  const protocols = execFileSync(ffmpeg, ['-hide_banner', '-protocols'], { encoding: 'utf8', timeout: 5000 });
  if (localInput === 'fd' && !/^\s+fd\s*$/m.test(protocols.split('Output:')[0])) {
    await expect(renderer.getOrCreate(action(filename))).rejects.toThrow('render failed');
    return; // Explicitly test rejection of unsupported optional mode; default dev-fd must always render.
  }
  const result = await renderer.getOrCreate(action(filename));
  expect(result).not.toBeNull();
  const jpg = await fs.readFile(path.join(result!.root, result!.filename));
  expect(jpg.subarray(0, 3).toString('hex')).toBe('ffd8ff');
  expect(jpg.length).toBeGreaterThan(100);
});

test('startup probe rejects executable-but-incompatible ffmpeg and checks actual seekable rendering', async () => {
  const binary = path.isAbsolute(ffmpeg) ? ffmpeg : execFileSync('which', [ffmpeg], { encoding: 'utf8' }).trim();
  await expect(verifyThumbnailCapabilities({ ffmpegPath: '/usr/bin/true' })).rejects.toThrow('THUMBNAIL_FFMPEG_CAPABILITY_FAILED');
  await verifyThumbnailCapabilities({ ffmpegPath: binary, localInput: 'dev-fd' });
});

test('different keys are bounded, identical keys share work, overload rejects and permits recover', async () => {
  await directory();
  const releases = new Map<number, () => void>();
  let active = 0, peak = 0;
  const renderer = new AssetThumbnailFiles({ mediaRoot: root, maxConcurrent: 2, maxQueued: 1, remoteSource: async item => {
    active++; peak = Math.max(peak, active);
    await new Promise<void>(resolve => releases.set(item.id, () => { releases.delete(item.id); resolve(); })); active--; return null;
  } });
  const first = renderer.getOrCreate(action('1.mp4'));
  expect(renderer.getOrCreate(action('1.mp4'))).toBe(first);
  const second = renderer.getOrCreate(action('2.mp4', 2));
  const queued = renderer.getOrCreate(action('3.mp4', 3));
  await expect(renderer.getOrCreate(action('4.mp4', 4))).rejects.toThrow('busy');
  await vi.waitFor(() => expect(releases.size).toBe(2));
  expect(active).toBe(2); releases.get(1)!(); await first;
  await vi.waitFor(() => expect(releases.has(3)).toBe(true));
  for (const release of [...releases.values()]) release();
  await Promise.all([second, queued]);
  expect(peak).toBe(2); expect(active).toBe(0);
  const recovered = renderer.getOrCreate(action('4.mp4', 4));
  await vi.waitFor(() => expect(releases.has(4)).toBe(true)); releases.get(4)!(); await recovered;
});

test('queue timeout removes the waiter without leaking a rendering slot', async () => {
  await directory(); let release!: () => void;
  const renderer = new AssetThumbnailFiles({ mediaRoot: root, maxConcurrent: 1, maxQueued: 1, queueTimeoutMs: 20,
    remoteSource: () => new Promise(resolve => { release = () => resolve(null); }) });
  const first = renderer.getOrCreate(action('1.mp4'));
  await vi.waitFor(() => expect(release).toBeTypeOf('function'));
  await expect(renderer.getOrCreate(action('2.mp4', 2))).rejects.toThrow('queue timed out');
  release(); await first;
  const previousRelease = release;
  const last = renderer.getOrCreate(action('3.mp4', 3));
  await vi.waitFor(() => expect(release).not.toBe(previousRelease)); release(); await last;
});

test('local playlist cannot make ffmpeg open arbitrary files', async () => {
  await directory();
  const mediaRoot = path.join(root, 'media'); await fs.mkdir(mediaRoot);
  const outside = path.join(root, 'outside.mp4');
  execFileSync(ffmpeg, ['-hide_banner', '-loglevel', 'error', '-f', 'lavfi', '-i', 'color=c=red:s=32x32:d=1',
    '-c:v', 'mpeg4', '-threads', '1', '-movflags', '+faststart', outside], { timeout: 10000, stdio: 'ignore' });
  const filename = 'playlist.mp4';
  await fs.writeFile(path.join(mediaRoot, filename), `ffconcat version 1.0\nfile '${outside}'\n`);
  const renderer = new AssetThumbnailFiles({ mediaRoot, ffmpegPath: ffmpeg });
  await expect(renderer.getOrCreate(action(filename))).rejects.toThrow('render failed');
  expect((await fs.readdir(path.join(mediaRoot, '_action-thumbnails')))).toEqual([]);
});

test('thumbnail admission rejects invalid limits before starting IO', async () => {
  await directory();
  for (const options of [{ maxConcurrent: 0 }, { maxConcurrent: 9 }, { maxQueued: -1 }, { queueTimeoutMs: 0 }]) {
    expect(() => new AssetThumbnailFiles({ mediaRoot: root, ...options })).toThrow('limits');
  }
});
