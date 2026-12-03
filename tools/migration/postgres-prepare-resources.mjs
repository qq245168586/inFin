import https from 'node:https';
import { constants, createReadStream } from 'node:fs';
import { mkdir, open, readFile, realpath, rename, rm, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { auditResources } from './postgres-resource-audit.mjs';
import { readStableFile, resourceReferences } from './postgres-server-rehearsal.mjs';

export const OSS_ORIGIN = 'https://console-background.oss-cn-shanghai.aliyuncs.com';
const MAX_TOTAL = 1024 * 1024 * 1024;
const hash = bytes => createHash('sha256').update(bytes).digest('hex');
const fail = code => { const error = new Error(code); error.safeCode = code; throw error; };
const inside = (parent, child) => child === parent || child.startsWith(parent + path.sep);
const validName = value => typeof value === 'string' && value && value === value.trim() && !/[\/\\\x00-\x1f\x7f]/.test(value) && !['.', '..'].includes(value);
const same = (a, b) => ['dev', 'ino', 'size', 'mtimeNs', 'ctimeNs'].every(key => a[key] === b[key]);
const json = async file => JSON.parse(await readFile(file, 'utf8'));

function checkedUrl(value) {
  let url; try { url = new URL(value); } catch { fail('OSS_URL_REJECTED'); }
  if (typeof value !== 'string' || !value.startsWith(OSS_ORIGIN + '/') || /[\\\x00-\x20\x7f#]/.test(value)
    || url.origin !== OSS_ORIGIN || url.username || url.password || url.hash) fail('OSS_URL_REJECTED');
  return url;
}
function valueAt(snapshot, pointer) {
  return pointer.slice(1).split('/').reduce((value, key) => value[key.replaceAll('~1', '/').replaceAll('~0', '~')], snapshot);
}

/** One HTTPS GET. No redirects, ambient auth, cookie jar, proxy or server secret imports. */
export function openOssResponse(value, signal, request = https.request) {
  const url = checkedUrl(value);
  return new Promise((resolve, reject) => {
    const req = request(url, { method: 'GET', agent: false, rejectUnauthorized: true, signal,
      headers: { Accept: 'application/octet-stream', 'Accept-Encoding': 'identity', 'User-Agent': 'infini-isolated-resource-rehearsal/1' } }, resolve);
    req.once('error', reject); req.end();
  });
}

async function writeVerified(iterable, target, expected, budget) {
  const temporary = `${target}.part`, output = await open(temporary, 'wx', 0o600);
  let size = 0; const digest = createHash('sha256');
  try {
    for await (const raw of iterable) {
      const chunk = Buffer.isBuffer(raw) ? raw : Buffer.from(raw);
      if (budget.used + chunk.length > budget.limit) fail('TOTAL_BYTE_LIMIT');
      budget.used += chunk.length; size += chunk.length;
      if (size > expected.sizeBytes) fail('OBJECT_SIZE_LIMIT');
      digest.update(chunk); await output.writeFile(chunk);
    }
    if (size !== expected.sizeBytes) fail('OSS_SIZE_MISMATCH');
    if (digest.digest('hex') !== expected.sha256) fail('OSS_CHECKSUM_MISMATCH');
    await output.sync(); await output.close();
    // Independently read the written bytes before making this object visible.
    const stored = await readStableFile(temporary);
    if (stored.sha256 !== expected.sha256 || stored.sizeBytes !== expected.sizeBytes) fail('WRITTEN_RESOURCE_MISMATCH');
    await rename(temporary, target);
  } finally { await output.close().catch(() => {}); await rm(temporary, { force: true }); }
}

async function copyLocal(source, target, expected, budget) {
  const check = await readStableFile(source);
  if (check.sha256 !== expected.sha256 || check.sizeBytes !== expected.sizeBytes) fail('LOCAL_RESOURCE_CHANGED');
  const file = await open(source, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    const before = await file.stat({ bigint: true });
    if (!before.isFile()) fail('LOCAL_RESOURCE_NOT_REGULAR');
    await writeVerified(createReadStream('', { fd: file.fd, autoClose: false }), target, expected, budget);
    if (!same(before, await file.stat({ bigint: true }))) fail('LOCAL_RESOURCE_CHANGED');
  } finally { await file.close(); }
}

async function download(object, target, options, budget, stats, openResponse) {
  for (let attempt = 0; attempt <= options.retries; attempt++) {
    const controller = new AbortController(); let timedOut = false, response;
    const timer = setTimeout(() => { timedOut = true; controller.abort(); response?.destroy(); }, options.timeoutMs);
    stats.requests++;
    object.attempts = (object.attempts || 0) + 1;
    try {
      response = await openResponse(object.url, controller.signal);
      if (controller.signal.aborted) fail('OSS_TIMEOUT');
      const status = response.statusCode;
      if (status >= 300 && status < 400) fail('OSS_REDIRECT_FORBIDDEN');
      if (status === 429 || status >= 500 && status <= 599) fail('OSS_TRANSIENT_STATUS');
      if (status !== 200) fail('OSS_STATUS_REJECTED');
      const encoding = response.headers['content-encoding'];
      if (encoding && encoding !== 'identity') fail('OSS_CONTENT_ENCODING');
      const length = response.headers['content-length'];
      if (length !== undefined && (!/^\d+$/.test(String(length)) || Number(length) !== object.sizeBytes)) fail('OSS_CONTENT_LENGTH_MISMATCH');
      await writeVerified(response, target, object, budget);
      if (timedOut) fail('OSS_TIMEOUT');
      object.verifiedAt = new Date().toISOString();
      return;
    } catch (error) {
      const code = timedOut ? 'OSS_TIMEOUT' : error.safeCode || 'OSS_NETWORK_READ_FAILED';
      const retryable = ['OSS_TIMEOUT', 'OSS_TRANSIENT_STATUS', 'OSS_NETWORK_READ_FAILED'].includes(code);
      if (!retryable || attempt === options.retries) fail(code);
      stats.retries++;
    } finally { clearTimeout(timer); controller.abort(); response?.destroy(); }
  }
}

function remotePlan(snapshot, localManifest, localIssues, maxObjectBytes) {
  const byIndex = new Map(), byUrl = new Map(), names = new Map(), allNames = new Map();
  for (const record of [...snapshot.media, ...snapshot.appPackages]) if (typeof record?.filename === 'string') {
    allNames.set(record.filename, (allNames.get(record.filename) || 0) + 1);
  }
  for (const [index, record] of snapshot.media.entries()) {
    if (record?.storage !== 'oss') continue;
    checkedUrl(record.url);
    if (!validName(record.filename) || !/^[a-f0-9]{64}$/i.test(record.checksum || '')
      || !Number.isSafeInteger(record.sizeBytes) || record.sizeBytes < 0 || record.sizeBytes > maxObjectBytes) fail('OSS_METADATA_REQUIRED');
    const sha256 = record.checksum.toLowerCase(); let object = byUrl.get(record.url);
    if (object && (object.sha256 !== sha256 || object.sizeBytes !== record.sizeBytes)) fail('OSS_IDENTITY_CONFLICT');
    if (!object) {
      object = { url: record.url, path: `oss/${index}-${sha256}`, sha256, sizeBytes: record.sizeBytes, pointers: [], catalogPointers: [] };
      byUrl.set(record.url, object);
    }
    object.catalogPointers.push(`/media/${index}`); byIndex.set(index, object);
    if (allNames.get(record.filename) === 1) names.set(record.filename, object);
  }
  const pending = [], mapped = new Set(localManifest.files.flatMap(file => file.pointers));
  for (const reference of resourceReferences(snapshot)) {
    if (mapped.has(reference.pointer)) continue;
    const value = valueAt(snapshot, reference.pointer);
    const top = /^\/media\/(\d+)\/(filename|url)$/.exec(reference.pointer);
    const object = top ? byIndex.get(Number(top[1])) : byUrl.get(value) || (reference.pointer.endsWith('/filename') ? names.get(value) : null);
    if (!object) { pending.push({ pointer: reference.pointer, valueSha256: reference.valueSha256, reason: 'NO_EXACT_VERIFIED_RESOURCE_IDENTITY' }); continue; }
    if (reference.pointer.endsWith('/url')) {
      const parent = valueAt(snapshot, reference.pointer.slice(0, reference.pointer.lastIndexOf('/')));
      if (parent.checksum && String(parent.checksum).toLowerCase() !== object.sha256
        || parent.sizeBytes != null && Number(parent.sizeBytes) !== object.sizeBytes) fail('NESTED_OSS_METADATA_CONFLICT');
    }
    object.pointers.push(reference.pointer); mapped.add(reference.pointer);
  }
  for (const issue of localIssues) {
    const match = /^\/media\/(\d+)$/.exec(issue.pointer);
    if (!match || !byIndex.has(Number(match[1]))) pending.push(issue);
  }
  return { objects: [...byUrl.values()], pending };
}

/** Explicit offline resource tree; immutable source metadata and no approval generation. */
export async function prepareResources({ snapshotPath, sourceRoot = '/var/lib/infini', outputDirectory, allowOrigin,
  localOrigins = [], concurrency = 2, retries = 2, timeoutMs = 30000, totalByteLimit = MAX_TOTAL,
  maxObjectBytes = 16 * 1024 * 1024 }, dependencies = {}) {
  if (allowOrigin !== OSS_ORIGIN) fail('EXPLICIT_OSS_ORIGIN_REQUIRED');
  for (const [value, min, max] of [[concurrency, 1, 2], [retries, 0, 2], [timeoutMs, 1, 120000],
    [totalByteLimit, 1, MAX_TOTAL], [maxObjectBytes, 1, MAX_TOTAL]]) {
    if (!Number.isSafeInteger(value) || value < min || value > max) fail('INVALID_RESOURCE_LIMITS');
  }
  for (const value of [snapshotPath, sourceRoot, outputDirectory]) {
    if (typeof value !== 'string' || !path.isAbsolute(value) || path.resolve(value) !== value) fail('ABSOLUTE_PATH_REQUIRED');
  }
  if (inside(sourceRoot, snapshotPath) || inside(sourceRoot, outputDirectory) || inside(outputDirectory, sourceRoot)
    || inside(outputDirectory, snapshotPath)) fail('ISOLATED_SOURCE_OUTPUT_REQUIRED');
  if (await realpath(path.dirname(outputDirectory)) !== path.dirname(outputDirectory)) fail('OUTPUT_SYMLINK_FORBIDDEN');
  await mkdir(outputDirectory, { mode: 0o700 });
  const write = (name, value) => writeFile(path.join(outputDirectory, name), Buffer.isBuffer(value) ? value : JSON.stringify(value, null, 2) + '\n', { flag: 'wx', mode: 0o600 });
  const report = { schemaVersion: 1, scope: 'isolated-resource-preparation', status: 'pending',
    localFiles: 0, remoteFiles: 0, bytes: 0, requests: 0, retries: 0, byteLimit: totalByteLimit,
    productionEligible: false, consistentCut: false, sourceMetadataChanged: false, approvalsGenerated: false };
  const budget = { used: 0, limit: totalByteLimit };
  try {
    const captured = await readStableFile(snapshotPath, { json: true }), snapshot = captured.value;
    report.sourceRawSha256 = captured.sha256; report.sourceSnapshotSha256 = hash(JSON.stringify(snapshot));
    const auditDirectory = path.join(outputDirectory, 'local-audit');
    await auditResources({ snapshotPath, sourceRoot, outputDirectory: auditDirectory, localOrigins });
    const local = await json(path.join(auditDirectory, 'resource-manifest.json'));
    if (local.sourceSha256 !== report.sourceSnapshotSha256) fail('CAPTURED_SOURCE_CHANGED');
    const issues = await json(path.join(auditDirectory, 'unresolved.json'));
    const plan = remotePlan(snapshot, local, issues.catalogIssues, maxObjectBytes);
    await write('unresolved.json', { schemaVersion: 1, sourceSha256: local.sourceSha256, items: plan.pending });
    if (plan.pending.length) fail('UNRESOLVED_RESOURCE_POINTERS');
    const declared = [...local.files, ...plan.objects].reduce((sum, file) => sum + file.sizeBytes, 0);
    if (!Number.isSafeInteger(declared) || declared > totalByteLimit) fail('DECLARED_TOTAL_BYTE_LIMIT');
    report.declaredBytes = declared;
    const resourceRoot = path.join(outputDirectory, 'resources'); await mkdir(resourceRoot, { mode: 0o700 });
    for (const directory of ['media', 'app-packages', 'oss']) await mkdir(path.join(resourceRoot, directory), { mode: 0o700 });
    for (const file of local.files) {
      await copyLocal(path.join(sourceRoot, file.path), path.join(resourceRoot, file.path), file, budget);
      report.localFiles++; report.bytes += file.sizeBytes;
    }
    let cursor = 0, failure;
    const workers = Array.from({ length: concurrency }, async () => {
      while (!failure) {
        const object = plan.objects[cursor++]; if (!object) return;
        try {
          await download(object, path.join(resourceRoot, object.path), { retries, timeoutMs }, budget, report,
            dependencies.openResponse || openOssResponse);
          report.remoteFiles++; report.bytes += object.sizeBytes;
        } catch (error) {
          error.resourceFailure = { catalogPointers: object.catalogPointers, sourceUrlSha256: hash(object.url),
            path: object.path, attempts: object.attempts || 0 };
          failure ||= error;
        }
      }
    });
    await Promise.all(workers); if (failure) throw failure;
    const files = [...local.files, ...plan.objects.filter(object => object.pointers.length).map(({ path: relative, sha256, sizeBytes, pointers }) => ({ path: relative, sha256, sizeBytes, pointers }))];
    for (const file of files) {
      const actual = await readStableFile(path.join(resourceRoot, file.path));
      if (actual.sha256 !== file.sha256 || actual.sizeBytes !== file.sizeBytes) fail('FINAL_RESOURCE_HASH_MISMATCH');
    }
    if ((await readStableFile(snapshotPath, { json: true })).sha256 !== captured.sha256) fail('CAPTURED_SOURCE_CHANGED');
    await write('db.json', captured.bytes);
    await write('resource-provenance.json', { schemaVersion: 1, sourceSha256: local.sourceSha256,
      localFiles: local.files.map(file => ({ path: file.path, sha256: file.sha256 })),
      remoteFiles: plan.objects.map(object => ({ path: object.path, sourceUrlSha256: hash(object.url),
        sourceStorage: 'oss', catalogPointers: object.catalogPointers, sha256: object.sha256, sizeBytes: object.sizeBytes,
        attempts: object.attempts, verifiedAt: object.verifiedAt, verification: 'full-get-and-private-file-sha256' })) });
    await write('resource-manifest.json', { schemaVersion: 1, sourceSha256: local.sourceSha256, files });
    await write('resource-input.json', { snapshotPath: path.join(outputDirectory, 'db.json'), expectedSourceSha256: local.sourceSha256,
      resourceRoot, resourceManifestPath: path.join(outputDirectory, 'resource-manifest.json') });
    report.status = 'passed'; report.mappedPointers = files.reduce((sum, file) => sum + file.pointers.length, 0);
  } catch (error) {
    report.status = 'failed'; report.error = error.safeCode || 'RESOURCE_PREPARATION_FAILED';
    if (error.resourceFailure) await write('resource-failure.json', { error: report.error, ...error.resourceFailure });
  }
  report.processedBytes = budget.used;
  await write('report.json', report); return report;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    if (process.argv.length !== 4 || process.argv[2] !== 'prepare') fail('USAGE');
    const input = await readStableFile(path.resolve(process.argv[3]), { json: true });
    const report = await prepareResources(input.value);
    console.log(JSON.stringify(report)); process.exitCode = report.status === 'passed' ? 0 : 1;
  } catch { console.error('Resource preparation refused; no source values or credentials logged.'); process.exitCode = 2; }
}
