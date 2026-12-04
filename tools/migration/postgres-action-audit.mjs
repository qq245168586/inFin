import { createHash } from 'node:crypto';
import { readFile, writeFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';

const hash = value => createHash('sha256').update(JSON.stringify(value)).digest('hex');
const idKey = value => JSON.stringify([typeof value, value]);
const checksum = value => typeof value === 'string' && /^[a-f0-9]{64}$/i.test(value) ? value.toLowerCase() : null;

/** Compare content fingerprints, not filenames, signed URLs or media IDs. Never merge records. */
export function auditActionVideos(snapshot) {
  if (!Array.isArray(snapshot.actions) || !Array.isArray(snapshot.media)) throw Error('INVALID_SOURCE');
  const media = new Map();
  for (const row of snapshot.media) {
    const key = idKey(row.id);
    if (media.has(key)) throw Error('AMBIGUOUS_MEDIA_ID');
    media.set(key, row);
  }
  const groups = new Map();
  for (const action of snapshot.actions) {
    const embedded = action.media && typeof action.media === 'object' ? action.media : {};
    const registered = media.get(idKey(embedded.id));
    const a = checksum(embedded.checksum), b = checksum(registered?.checksum);
    const conflict = !!(a && b && a !== b) || !!(embedded.sizeBytes && registered?.sizeBytes && embedded.sizeBytes !== registered.sizeBytes);
    const fingerprint = conflict ? null : a ?? b;
    for (const packageId of new Map((action.coursePackageIds ?? []).map(id => [idKey(id), id])).values()) {
      const name = String(action.name ?? '').trim().toLowerCase();
      const key = JSON.stringify([idKey(packageId), name]);
      if (!groups.has(key)) groups.set(key, { packageId, name, actions: [] });
      groups.get(key).actions.push({ id: action.id, sourceRecordSha256: hash(action),
        mediaId: embedded.id ?? null, checksum: fingerprint, conflictingMetadata: conflict });
    }
  }
  const duplicates = [...groups.values()].filter(g => g.actions.length > 1).map(group => {
    const known = group.actions.map(a => a.checksum).filter(Boolean);
    const classification = known.length !== group.actions.length ? 'unresolved-video'
      : new Set(known).size === 1 ? 'same-video-candidate' : 'different-videos';
    return { ...group, classification, decision: 'preserve-all-original-ids' };
  });
  return { schemaVersion: 1, sourceSha256: hash(snapshot), groups: duplicates,
    summary: { actions: snapshot.actions.length, duplicateGroups: duplicates.length,
      duplicateOccurrences: duplicates.reduce((n, g) => n + g.actions.length - 1, 0),
      differentVideos: duplicates.filter(g => g.classification === 'different-videos').length,
      sameVideoCandidates: duplicates.filter(g => g.classification === 'same-video-candidate').length,
      unresolvedVideos: duplicates.filter(g => g.classification === 'unresolved-video').length },
    evidence: 'source-sha256-metadata; resource bytes require independent manifest verification',
    sourceChanged: false, recordsMerged: 0, databaseAccessed: false };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    if (process.argv.length !== 4) throw Error('USAGE');
    const report = auditActionVideos(JSON.parse(await readFile(process.argv[2], 'utf8')));
    await writeFile(process.argv[3], JSON.stringify(report, null, 2), { flag: 'wx', mode: 0o600 });
    console.log(JSON.stringify({ ...report.summary, recordsMerged: 0, sourceChanged: false }));
  } catch { console.error('Action video audit failed; source unchanged. Check source and unused report path.'); process.exitCode = 1; }
}
