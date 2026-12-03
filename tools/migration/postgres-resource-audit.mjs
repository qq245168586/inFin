import { mkdir, realpath, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { readStableFile, resourceReferences } from './postgres-server-rehearsal.mjs';

const hash = bytes => createHash('sha256').update(bytes).digest('hex');
const fail = code => { throw new Error(code); };
const within = (root, child) => child === root || child.startsWith(root + path.sep);
const safeName = name => typeof name === 'string' && name.length > 0 && name === name.trim()
  && !/[\/\\\x00-\x1f\x7f]/.test(name) && name !== '.' && name !== '..';
const routes = [
  ['/api/media/', 'media'], ['/infini/api/media/', 'media'],
  ['/api/app-packages/files/', 'app-packages'], ['/infini/api/app-packages/files/', 'app-packages'],
];

function localRoute(value, origins) {
  let pathname = value;
  if (/^https?:\/\//i.test(value)) {
    // Preserve the raw path until validation: URL() would normalize traversal.
    const match = /^(https?:\/\/[^/?#]+)(\/[^?#]*)?(?:[?#].*)?$/i.exec(value);
    if (!match) return { reason: 'UNRECOGNIZED_URL' };
    let url; try { url = new URL(match[1]); } catch { return { reason: 'UNRECOGNIZED_URL' }; }
    if (url.username || url.password || !origins.has(url.origin)) return { reason: 'ORIGIN_NOT_ALLOWED' };
    pathname = match[2] || '/';
  } else if (!value.startsWith('/') || value.startsWith('//')) return { reason: 'UNRECOGNIZED_URL' };
  pathname = pathname.split(/[?#]/, 1)[0];
  for (const [prefix, directory] of routes) {
    if (!pathname.startsWith(prefix)) continue;
    let filename;
    try { filename = decodeURIComponent(pathname.slice(prefix.length)); } catch { return { reason: 'UNSAFE_FILENAME' }; }
    if (!safeName(filename)) return { reason: 'UNSAFE_FILENAME' };
    return { relative: `${directory}/${filename}` };
  }
  return { reason: 'UNRECOGNIZED_URL' };
}
function pointerValue(snapshot, pointer) {
  let value = snapshot;
  for (const key of pointer.slice(1).split('/').map(part => part.replaceAll('~1', '/').replaceAll('~0', '~'))) {
    if (!value || !Object.hasOwn(value, key)) fail('INVALID_RESOURCE_POINTER');
    value = value[key];
  }
  return value;
}
function reasonFor(error) {
  if (error.code === 'ENOENT') return 'LOCAL_FILE_MISSING';
  if (['SYMLINK_FORBIDDEN', 'REGULAR_FILE_REQUIRED', 'SOURCE_CHANGED_DURING_READ'].includes(error.message)) return error.message;
  return 'LOCAL_FILE_UNREADABLE';
}

/** Derive only catalog-anchored paths. No directory guessing, network or database use. */
export async function auditResources({ snapshotPath, sourceRoot = '/var/lib/infini', outputDirectory, localOrigins = [] }, hooks = {}) {
  for (const input of [snapshotPath, sourceRoot, outputDirectory]) {
    if (typeof input !== 'string' || !path.isAbsolute(input) || path.resolve(input) !== input) fail('ABSOLUTE_NORMALIZED_PATH_REQUIRED');
  }
  if (within(sourceRoot, snapshotPath)) fail('CAPTURED_SNAPSHOT_REQUIRED_NOT_LIVE_SOURCE');
  if (within(sourceRoot, outputDirectory) || within(outputDirectory, sourceRoot)
    || within(outputDirectory, snapshotPath)) fail('OUTPUT_MUST_BE_SEPARATE');
  if (await realpath(sourceRoot) !== sourceRoot || await realpath(path.dirname(outputDirectory)) !== path.dirname(outputDirectory)) fail('SYMLINK_FORBIDDEN');
  if (!Array.isArray(localOrigins)) fail('INVALID_ORIGINS');
  const origins = new Set();
  for (const origin of localOrigins) {
    let url; try { url = new URL(origin); } catch { fail('INVALID_ORIGINS'); }
    if (!['http:', 'https:'].includes(url.protocol) || url.origin !== origin || url.username || url.password) fail('INVALID_ORIGINS');
    origins.add(origin);
  }
  const captured = await readStableFile(snapshotPath, { json: true }), snapshot = captured.value;
  if (!snapshot || !Array.isArray(snapshot.media) || !Array.isArray(snapshot.appPackages)) fail('INVALID_CAPTURED_SNAPSHOT');
  await mkdir(outputDirectory, { mode: 0o700 });
  const write = (name, data) => writeFile(path.join(outputDirectory, name), JSON.stringify(data, null, 2) + '\n', { flag: 'wx', mode: 0o600 });
  const aliases = new Map(), paths = new Map(), overrides = new Map(), recordIssues = [];
  const alias = (value, relative) => {
    if (!aliases.has(value)) aliases.set(value, new Set());
    aliases.get(value).add(relative);
  };
  for (const [collection, directory] of [['media', 'media'], ['appPackages', 'app-packages']]) {
    for (const [index, record] of snapshot[collection].entries()) {
      if (!record || typeof record !== 'object') continue;
      const base = `/${collection}/${index}`;
      const name = record.filename, hasName = name !== undefined && name !== null && name !== '';
      const hasUrl = typeof record.url === 'string' && record.url.length > 0;
      const url = hasUrl ? localRoute(record.url, origins) : null;
      let reason = null, relative = hasName && safeName(name) ? `${directory}/${name}` : url?.relative;
      if (record.storage != null && record.storage !== '' && record.storage !== 'local') reason = 'NONLOCAL_STORAGE';
      else if (hasName && !safeName(name)) reason = 'UNSAFE_FILENAME';
      else if (hasUrl && url.reason) reason = url.reason;
      else if (relative && !relative.startsWith(directory + '/')) reason = 'CATALOG_DIRECTORY_CONFLICT';
      else if (hasName && hasUrl && relative !== url.relative) reason = 'FILENAME_URL_CONFLICT';
      else if (!relative) reason = 'NO_CATALOG_FILENAME_OR_LOCAL_URL';
      for (const field of ['filename', 'url']) if (typeof record[field] === 'string' && record[field]) {
        overrides.set(`${base}/${field}`, reason ? { reason } : { relative });
      }
      if (reason) recordIssues.push({ pointer: base, reason });
      if (!relative || !relative.startsWith(directory + '/') || !safeName(relative.slice(directory.length + 1))) continue;
      if (!paths.has(relative)) paths.set(relative, { records: [], reason: null, actual: null });
      const item = paths.get(relative); item.records.push({ record, pointer: base });
      if (reason) item.reason ||= reason;
      if (hasName && safeName(name)) alias(name, relative);
      if (!reason && hasUrl) alias(record.url, relative);
    }
  }
  for (const [relative, entry] of paths) {
    if (entry.reason) continue;
    try {
      entry.actual = await readStableFile(path.join(sourceRoot, relative));
      for (const { record } of entry.records) {
        if (record.checksum && String(record.checksum).toLowerCase() !== entry.actual.sha256) entry.reason ||= 'CHECKSUM_MISMATCH';
        if (record.sizeBytes != null && Number(record.sizeBytes) !== entry.actual.sizeBytes) entry.reason ||= 'SIZE_MISMATCH';
      }
    } catch (error) { entry.reason = reasonFor(error); }
  }
  if (hooks.afterInitialHashes) await hooks.afterInitialHashes();
  for (const [relative, entry] of paths) {
    if (entry.reason || !entry.actual) continue;
    try {
      const current = await readStableFile(path.join(sourceRoot, relative));
      if (current.sha256 !== entry.actual.sha256 || current.sizeBytes !== entry.actual.sizeBytes) entry.reason = 'RESOURCE_CHANGED_DURING_AUDIT';
    } catch (error) { entry.reason = reasonFor(error); }
  }
  const unresolved = [], mapped = new Map(), references = resourceReferences(snapshot);
  for (const ref of references) {
    const value = pointerValue(snapshot, ref.pointer), override = overrides.get(ref.pointer);
    let reason = override?.reason, candidates = [];
    if (!reason && override?.relative) candidates = [override.relative];
    else if (!reason) {
      if (aliases.has(value)) candidates = [...aliases.get(value)];
      else {
        const route = localRoute(value, origins);
        if (route.relative) candidates = paths.has(route.relative) ? [route.relative] : [];
        else reason = route.reason;
      }
      if (!reason && candidates.length === 0) reason = 'NO_CATALOG_MATCH';
      if (!reason && candidates.length > 1) reason = 'AMBIGUOUS_REFERENCE';
    }
    const relative = candidates[0], entry = paths.get(relative);
    if (!reason) reason = entry?.reason || (!entry?.actual ? 'NO_CATALOG_MATCH' : null);
    if (reason) unresolved.push({ pointer: ref.pointer, valueSha256: ref.valueSha256, reason, candidatePaths: candidates });
    else {
      if (!mapped.has(relative)) mapped.set(relative, { path: relative, ...entry.actual, pointers: [] });
      mapped.get(relative).pointers.push(ref.pointer);
    }
  }
  const final = await readStableFile(snapshotPath, { json: true });
  if (final.sha256 !== captured.sha256) fail('CAPTURED_SNAPSHOT_CHANGED');
  const sourceSha256 = hash(JSON.stringify(snapshot));
  const manifest = { schemaVersion: 1, sourceSha256, files: [...mapped.values()].sort((a, b) => a.path.localeCompare(b.path)) };
  const reasons = {};
  for (const row of unresolved) reasons[row.reason] = (reasons[row.reason] || 0) + 1;
  const report = { schemaVersion: 1, scope: 'captured-source-resource-audit', sourceRawSha256: captured.sha256,
    sourceSnapshotSha256: sourceSha256, sourceHashEncoding: 'JSON.stringify(parsedSnapshot)',
    totalPointers: references.length, mappedPointers: references.length - unresolved.length, unresolvedPointers: unresolved.length,
    files: manifest.files.length, bytes: manifest.files.reduce((sum, row) => sum + row.sizeBytes, 0), reasons,
    complete: unresolved.length === 0 && recordIssues.length === 0, catalogIssues: recordIssues.length,
    consistentCut: false, productionEligible: false, networkRequests: 0 };
  await write('resource-manifest.json', manifest);
  await write('unresolved.json', { schemaVersion: 1, sourceSha256, items: unresolved, catalogIssues: recordIssues });
  await write('resource-evidence.json', { schemaVersion: 1, sourceSha256, files: [...paths].map(([relative, entry]) => ({
    path: relative, catalogPointers: entry.records.map(row => row.pointer), actual: entry.actual, reason: entry.reason,
  })) });
  await write('report.json', report);
  return report;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    if (process.argv.length !== 4 || process.argv[2] !== 'audit') fail('USAGE');
    const config = await readStableFile(path.resolve(process.argv[3]), { json: true });
    const report = await auditResources(config.value);
    console.log(JSON.stringify(report)); process.exitCode = report.complete ? 0 : 1;
  } catch { console.error('Resource audit refused; inspect private inputs. No source values logged.'); process.exitCode = 2; }
}
