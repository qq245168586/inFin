import path from 'node:path';
import { Transform, type Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { AssetRegistryRepository } from './repository.js';
import { createAppPackageFilename, createMediaFilename, text } from './normalize.js';
import { assertFilename, assertRoot, digestStream, discoverPackages, publishFile, PackageDiscoveryCache } from './files.js';
import { openAppPackageFile } from '../app-package-path.js';

export interface OssUploadPort {
  /** Must consume body to completion; credentials and object-key policy belong to this port. */
  put(input: { filename: string; mimeType: string; body: Readable }): Promise<{ filename: string; url: string; storage: 'oss' }>;
}
export interface AssetRegistryConfig {
  mediaRoot: string; appPackageRoot: string; oss?: OssUploadPort; maxUploadBytes?: number;
}
export class AssetRegistryApplication {
  readonly maxUploadBytes: number;
  private readonly packageCache: PackageDiscoveryCache;
  private packageScan?: ReturnType<AssetRegistryRepository['listAppPackages']>;
  constructor(readonly repository: AssetRegistryRepository, readonly config: AssetRegistryConfig) {
    assertRoot(config.mediaRoot); assertRoot(config.appPackageRoot);
    this.maxUploadBytes = config.maxUploadBytes ?? 4 * 1024 * 1024 * 1024;
    if (!Number.isSafeInteger(this.maxUploadBytes) || this.maxUploadBytes < 1) throw new Error('Invalid upload limit');
    this.packageCache = new PackageDiscoveryCache(config.appPackageRoot);
  }
  getMediaRoot() { return this.config.mediaRoot; }
  getAppPackageRoot() { return this.config.appPackageRoot; }
  getMediaRecord(filename: string) { return this.repository.getMediaRecord(filename); }
  getMediaByUrls(urls: string[]) { return this.repository.getMediaByUrls(urls); }
  createUploadedMedia(input: Record<string, any>) { return this.repository.createUploadedMedia(input); }
  async registerUploadedAppPackage(input: Record<string, any>) {
    const filename = text(input.filename);
    assertFilename(filename);
    return this.repository.registerUploadedAppPackage({ ...input, filename });
  }
  rescanAppPackages() {
    if (!this.packageScan) this.packageScan = this.scanPackages().finally(() => { this.packageScan = undefined; });
    return this.packageScan;
  }
  private async scanPackages() {
    for (let attempt = 0; attempt < 8; attempt++) {
      const revision = await this.repository.beginPackageScan();
      const files = await discoverPackages(this.config.appPackageRoot, this.packageCache);
      if (await this.repository.reconcilePackageScan(revision, files)) return this.repository.listAppPackages();
    }
    throw new Error('Asset registry busy; retry scan');
  }
  async listAppPackages(platform = '') {
    await this.rescanAppPackages();
    return this.repository.listAppPackages(platform);
  }
  async getAppPackageById(id: unknown) {
    await this.rescanAppPackages();
    return this.repository.getAppPackageById(id);
  }
  async findAppPackageFile(id: unknown) {
    const record = await this.getAppPackageById(id);
    if (!record) return null;
    const file = openAppPackageFile(this.config.appPackageRoot, encodeURIComponent(record.filename));
    // The caller owns the descriptor; filePath is informational, never reopen it for delivery.
    return file ? { record, filePath: path.join(this.config.appPackageRoot, record.filename), ...file } : null;
  }
  async uploadAppPackage(body: Readable, input: Record<string, any>) {
    if (!['tv', 'coach'].includes(input.platform) || !String(input.version || '').trim()) throw new Error('Invalid package platform/version');
    const filename = createAppPackageFilename(input.platform, input.version, input.originalName);
    const metadata = await publishFile(this.config.appPackageRoot, filename, body, this.maxUploadBytes);
    // On DB failure keep the published file for explicit reconciliation, never delete a potentially committed upload.
    return this.registerUploadedAppPackage({ ...input, filename, ...metadata, source: 'upload' });
  }
  async uploadMedia(body: Readable, input: { originalName: string; mimeType: string; kind: 'video' | 'image' }) {
    const filename = createMediaFilename(input.originalName);
    if (!this.config.oss) {
      const metadata = await publishFile(this.config.mediaRoot, filename, body, this.maxUploadBytes);
      return this.createUploadedMedia({ ...input, filename, ...metadata });
    }
    const digest = digestStream(this.maxUploadBytes);
    // A pipeline bounds memory and propagates input/OSS errors in both directions.
    const outgoing = new Transform({ transform(chunk, _encoding, cb) { cb(null, chunk); } });
    const transfer = pipeline(body, digest.stream, outgoing);
    void transfer.catch(() => {});
    try {
      const remote = await this.config.oss.put({ filename, mimeType: input.mimeType, body: outgoing });
      if (!outgoing.readableEnded) throw new Error('OSS port did not consume asset');
      await transfer;
      return this.createUploadedMedia({ ...input, ...remote, ...digest.result() });
    } catch (error) {
      outgoing.destroy(); await transfer.catch(() => {}); throw error;
    }
  }
}
