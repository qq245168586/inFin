import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';

const output = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(output, '../../..');
const core = path.join(root, 'packages/tv_core');
const phase = process.argv[2];
if (!['red', 'green', 'boundary-red', 'refactor', 'trim-red', 'trim-green'].includes(phase)) throw new Error('Unknown evidence phase');
const areas = ['playback', 'sync', 'http', 'presentation'];
function files(dir) {
  return fs.readdirSync(dir, {withFileTypes:true}).flatMap(entry => entry.isDirectory() ? files(path.join(dir, entry.name)) : [path.join(dir, entry.name)]);
}
const sourceFiles = areas.flatMap(area => files(path.join(core, 'lib/src', area)));
const testFiles = areas.flatMap(area => files(path.join(core, 'test', area)));
const hash = file => crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
const snapshot = [...sourceFiles, ...testFiles].map(file => ({path:path.relative(root, file), sha256:hash(file)}));
const dependencySnapshot = ['packages/tv_core/lib/src/common/text_normalization.dart', 'contracts/lib/src/tv_define.dart'].filter(file=>fs.existsSync(path.join(root,file))).map(file=>({path:file,sha256:hash(path.join(root,file))}));
const dart = process.env.DART || '/Users/chenruixin/flutter/bin/dart';
const args = ['test', '--reporter=json', ...areas.map(area => `test/${area}`)];
const startedAt = new Date().toISOString();
const result = spawnSync(dart, args, {cwd:core, encoding:'utf8', maxBuffer:20*1024*1024});
fs.writeFileSync(path.join(output, `${phase}.jsonl`), result.stdout || '');
fs.writeFileSync(path.join(output, `${phase}.stderr.log`), result.stderr || '');
const events = (result.stdout || '').trim().split('\n').filter(Boolean).map(line => JSON.parse(line));
const starts = new Map(events.filter(e => e.type === 'testStart').map(e => [e.test.id, e.test]));
const cases = events.filter(e => e.type === 'testDone' && starts.get(e.testID)?.name.match(/^(LEG-|G1_)/)).map(e => ({candidateTest:starts.get(e.testID).name, result:e.result, skipped:e.skipped, hidden:e.hidden}));
const summary = {phase, startedAt, command:[dart, ...args], cwd:core, exitCode:result.status, setupError:result.error?.message, counts:{total:cases.length, passed:cases.filter(c=>c.result==='success').length, failed:cases.filter(c=>c.result!=='success').length, skipped:cases.filter(c=>c.skipped).length}, cases, snapshot, dependencySnapshot};
fs.writeFileSync(path.join(output, `${phase}.json`), JSON.stringify(summary, null, 2)+'\n');
if (phase === 'red') {
  fs.writeFileSync(path.join(output, 'red-stubs.txt'), sourceFiles.map(file=>`// ${path.relative(root,file)}\n${fs.readFileSync(file,'utf8')}`).join('\n'));
}
const legacy = JSON.parse(fs.readFileSync(path.join(root, 'docs/native-implementation/legacy-test-map.json'))).cases;
const boundaries = JSON.parse(fs.readFileSync(path.join(root, 'docs/native-implementation/boundary-test-map.json'))).cases;
const extraFeatures = {G1_CACHE_003:'FEAT-TV-PLAYER', G1_CACHE_004:'FEAT-TV-PLAYER', G1_CACHE_005:'FEAT-TV-PLAYER', G1_CACHE_006:'FEAT-TV-PLAYER', G1_RETRY_002:'FEAT-TV-CACHE', G1_RETRY_003:'FEAT-TV-CACHE', G1_RETRY_004:'FEAT-TV-CACHE', G1_HEADERS_002:'FEAT-TV-CACHE', G1_HEADERS_003:'FEAT-TV-CACHE', G1_REDUCER_002:'FEAT-TV-SESSION'};
const mappings = testFiles.flatMap(file => [...fs.readFileSync(file,'utf8').matchAll(/test\(\s*'([^']+)'/g)].map(match => {
  const title = match[1];
  const id = title.startsWith('LEG-') ? title.split(' ')[0] : title.match(/^G1_[A-Z]+_\d+/)[0];
  const source = legacy.find(c=>c.legacyId===id) || boundaries.find(c=>c.id===id);
  return {id, candidateTest:title, candidateSource:path.relative(root,file), baselineTest:source?.baselineTest || source?.method || null, nativeTest:source?.candidateTest || source?.method || null, classification:source ? (title.startsWith('LEG-') ? 'legacy-method-paired-characterization' : 'preserved-native-boundary') : 'additional-dart-boundary', featureId:source?.featureId || extraFeatures[id], featureComplete:false};
}));
fs.writeFileSync(path.join(output, 'test-map.json'), JSON.stringify({schemaVersion:1, count:mappings.length, cases:mappings},null,2)+'\n');
console.log(JSON.stringify({phase, exitCode:result.status, counts:summary.counts}));
process.exitCode = result.status ?? 1;
