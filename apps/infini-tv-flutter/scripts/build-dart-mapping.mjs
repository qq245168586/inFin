import { readFileSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const json = (name) => JSON.parse(readFileSync(path.join(root, name), 'utf8'));
const oldLegacy = json('docs/native-implementation/legacy-test-map.json').cases;
const oldBoundary = json('docs/native-implementation/boundary-test-map.json').cases;
const inputs = ['course-timeline', 'policies-presentation'].flatMap((owner) => json(`docs/dart-migration/${owner}/test-map.json`).cases);
if (new Set(inputs.map((item) => item.id)).size !== inputs.length || new Set(inputs.map((item) => item.candidateTest)).size !== inputs.length) throw new Error('Duplicate Dart mapping');
for (const old of [...oldLegacy.map((item) => ({ id: item.legacyId })), ...oldBoundary]) {
  if (!inputs.some((item) => item.id === old.id)) throw new Error(`Missing previous case: ${old.id}`);
}
const legacy = [];
const boundary = [];
for (const item of inputs) {
  if (!item.candidateTest.startsWith(`${item.id} `) && !item.candidateTest.startsWith(`${item.id}_`)) throw new Error(`Mismatched stable Dart case identity: ${item.id}`);
  const source = readFileSync(path.join(root, item.candidateSource), 'utf8');
  if (!source.includes(item.candidateTest)) throw new Error(`Missing Dart test declaration: ${item.id}`);
  const candidate = { candidateTest: item.candidateTest, candidateSource: item.candidateSource, candidateSourceSha256: createHash('sha256').update(source).digest('hex') };
  if (item.id.startsWith('LEG-')) {
    const old = oldLegacy.find((entry) => entry.legacyId === item.id);
    if (!old || old.baselineTest !== item.baselineTest) throw new Error(`Changed baseline: ${item.id}`);
    legacy.push({ legacyId: item.id, baselineTest: old.baselineTest, sourcePath: old.sourcePath, sourceSha256: old.sourceSha256, featureId: old.featureId, classification: 'legacy-method-paired-characterization', featureComplete: false, ...candidate });
  } else {
    const old = oldBoundary.find((entry) => entry.id === item.id);
    boundary.push({ id: item.id, featureId: old?.featureId ?? item.featureId, relatedLegacyIds: old?.relatedLegacyIds ?? [], relatedMainCaseIds: old?.relatedMainCaseIds ?? [], classification: old ? 'preserved-boundary' : 'additional-dart-boundary', migratedLegacyCase: false, featureComplete: false, eligibleForPlaybackEvaluatorApproval: false, baseline: { result: 'not-run', reason: 'Boundary case, not an original Android test method' }, ...candidate });
  }
}
for (const [name, cases] of [['legacy', legacy], ['boundary', boundary]]) {
  const target = path.join(root, `docs/dart-migration/${name}-test-map.json`);
  const text = `${JSON.stringify({ schemaVersion: 1, count: cases.length, cases }, null, 2)}\n`;
  if (process.argv.includes('--check')) {
    if (readFileSync(target, 'utf8') !== text) throw new Error(`Stale ${name} Dart mapping`);
  } else writeFileSync(target, text);
}
console.log(`Dart mappings: ${legacy.length} legacy + ${boundary.length} boundary`);
