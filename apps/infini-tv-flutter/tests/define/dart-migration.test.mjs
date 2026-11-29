import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile, mkdtemp, writeFile, mkdir, rm, cp, readdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { loadContract, renderContract, syncGenerated } from '../../tools/define/generate.mjs';
import { lintProject, lintSource } from '../../tools/define/lint.mjs';

const root = fileURLToPath(new URL('../../', import.meta.url));
const dart = process.env.DART || '/Users/chenruixin/flutter/bin/cache/dart-sdk/bin/dart';
const timeDisplay = JSON.parse(await readFile(new URL('./fixtures/time-display-policy.json', import.meta.url)));
const textCompatibility = JSON.parse(await readFile(new URL('./fixtures/text-compatibility-policy.json', import.meta.url)));
const integerCompatibility = JSON.parse(await readFile(new URL('./fixtures/integer-compatibility-policy.json', import.meta.url)));
const runDart = (cwd, args) => {
  const result = spawnSync(dart, args, { cwd, encoding: 'utf8', env: { ...process.env, DART_SUPPRESS_ANALYTICS: 'true' } });
  assert.equal(result.status, 0, `${args.join(' ')}\n${result.stdout}${result.stderr}${result.error || ''}`);
};

test('DART-CONTRACT-01 independent pure Dart package compiles and executes through its public entry point', async () => {
  const dir = await mkdtemp(resolve(tmpdir(), 'tv-contract-consumer-'));
  try {
    // Copy only distributable inputs: neither root Flutter config nor Java is available.
    await mkdir(resolve(dir, 'contracts'));
    await cp(resolve(root, 'contracts/lib'), resolve(dir, 'contracts/lib'), { recursive: true });
    await cp(resolve(root, 'contracts/pubspec.yaml'), resolve(dir, 'contracts/pubspec.yaml'));
    await writeFile(resolve(dir, 'pubspec.yaml'), "name: contract_consumer\nenvironment:\n  sdk: '>=3.7.0 <4.0.0'\ndependencies:\n  tv_contracts:\n    path: contracts\n");
    await writeFile(resolve(dir, 'probe.dart'), `import 'package:tv_contracts/tv_contracts.dart';
void check(bool ok) { if (!ok) throw StateError('contract assertion'); }
// Consumer probe only: the production compatibility helper belongs to tv_core.
String legacyTrim(String value) {
  var start = 0;
  var end = value.length;
  while (start < end && value.codeUnitAt(start) <= TextCompatibilityPolicy.maxTrimmedCodeUnit) { start++; }
  while (end > start && value.codeUnitAt(end - 1) <= TextCompatibilityPolicy.maxTrimmedCodeUnit) { end--; }
  return value.substring(start, end);
}
void main() {
  const path = CurrentSessionApi.path;
  const headers = <String>[ApiHeaders.client, CurrentSessionApi.queryAccountNamespace];
  check(path == '/tv/playback-sessions/current');
  check(ApiDeclarations.currentSession == path && CurrentSessionApi.method == 'GET');
  check(headers[0] == 'X-Infini-Client' && headers[1] == 'accountNamespace');
  check(MqttPolicy.subscriptionQos == 1 && MqttPolicy.connectTimeoutSeconds == 8);
  check(CurrentSessionPolicy.minIntervalMs == 800);
  check(TrainingLayoutPolicy.videoAspectWidth == 16 && TrainingLayoutPolicy.videoAspectHeight == 9);
  check(TrainingLayoutPolicy.compactRowThreshold == 5 && TrainingLayoutPolicy.mediumRowThreshold == 3);
  check(TrainingLayoutPolicy.legacySingleColumnCardCount == 3 && TrainingLayoutPolicy.doubleColumnCount == 2);
  check(TimelinePolicy.switchPairCardCount == 2 && MediaRetryPolicy.maxBackoffExponent == 4);
  check(CoursePolicy.defaultRotationType == 'REGION');
  check(TimeDisplayPolicy.clockFieldMinDigits == 2);
  check(TextCompatibilityPolicy.maxTrimmedCodeUnit == 32);
  check(IntegerCompatibilityPolicy.signedIntBits == 32);
  check(IntegerCompatibilityPolicy.signedLongBits == 64);
  check((BigInt.one << (IntegerCompatibilityPolicy.signedLongBits - 1)).toString() == '${integerCompatibility.signedLongMagnitudeLimit}');
  ${integerCompatibility.signedIntCases.map(c => `check((${c.input}).toSigned(IntegerCompatibilityPolicy.signedIntBits) == ${c.expected});`).join('\n  ')}
  ${integerCompatibility.signedLongCases.map(c => `check(BigInt.parse('${c.input}').toSigned(IntegerCompatibilityPolicy.signedLongBits).toString() == '${c.expected}');`).join('\n  ')}
  ${textCompatibility.cases.map(c => `check(legacyTrim(String.fromCharCodes(<int>${JSON.stringify(c.input)})) == String.fromCharCodes(<int>${JSON.stringify(c.expected)}));`).join('\n  ')}
  ${timeDisplay.paddingCases.map(c => `check('${c.input}'.padLeft(TimeDisplayPolicy.clockFieldMinDigits, '0') == '${c.expected}');`).join('\n  ')}
  check(MqttMessageType.valueStartCourse.wireValue == 'start_course');
  for (final value in MqttMessageType.values) { check(MqttMessageType.fromWire(value.wireValue) == value); }
  check(ServerSessionState.fromWire('unknown') == null && ServerSessionState.fromWire(null) == null);
  check(MqttTopics.controlUnbound == 'infini/tv/control/__unbound__');
  try { MediaRetryPolicy.retryableStatuses.add(999); throw StateError('mutable'); } on UnsupportedError { }
}
`);
    runDart(dir, ['pub', 'get', '--offline']);
    const lock = await readFile(resolve(dir, 'pubspec.lock'), 'utf8');
    assert.doesNotMatch(lock, /flutter|source: hosted/);
    runDart(dir, ['analyze', 'probe.dart', 'contracts/lib']);
    runDart(dir, ['compile', 'exe', 'probe.dart', '-o', 'probe']);
    const execution = spawnSync(resolve(dir, 'probe'), [], { encoding: 'utf8' });
    assert.equal(execution.status, 0, execution.stdout + execution.stderr);
    runDart(dir, ['compile', 'js', 'probe.dart', '-o', 'probe.js']);
    const web = spawnSync(process.execPath, [resolve(dir, 'probe.js')], { encoding: 'utf8' });
    assert.equal(web.status, 0, web.stdout + web.stderr);
  } finally { await rm(dir, { recursive: true, force: true }); }
});

test('DART-CONTRACT-02 emits package only, retains public Dart surface, checks drift and obsolete output', async () => {
  const rendered = renderContract(await loadContract(root));
  assert.deepEqual(Object.keys(rendered).sort(), ['pubspec.yaml', 'lib/tv_contracts.dart', 'lib/src/tv_define.dart', 'lib/src/api_declarations.dart', 'generated/docs/PROTOCOL_DEFINITIONS.md', 'generated/docs/contract-manifest.json'].sort());
  // Frozen before the additive display-policy/ownership update. Ignore comments,
  // but preserve every existing declaration; test approved additions separately.
  const previous = await loadContract(root);
  // APP-* definitions were added by the application layer. Preserve the frozen
  // foundation hash while testing new application values in their own oracles.
  previous.definitions = previous.definitions.filter(d => !d.defineId.startsWith('APP-') && !['TimeDisplayPolicy.clockFieldMinDigits', 'TextCompatibilityPolicy.maxTrimmedCodeUnit', ...Object.keys(integerCompatibility.definitions)].includes(d.symbol));
  const baseline = renderContract(previous);
  for (const [file, hash] of Object.entries({
    'tv_define.dart': '8a922c153de0b71860687121763edc560bb2b9eccffb30afe4d25191ae6d000e',
    'api_declarations.dart': 'e9b7fc1589361bb5951544dfc48648b39ffef084478c96b78a875a64685bba92',
  })) {
    const code = baseline[`lib/src/${file}`].split('\n').map(line => line.trim()).filter(line => line && !line.startsWith('//')).join('\n');
    assert.equal(createHash('sha256').update(code).digest('hex'), hash);
  }
  const dir = await mkdtemp(resolve(tmpdir(), 'tv-contract-drift-'));
  try {
    await writeFile(resolve(dir, 'tv_define.yaml'), 'source must survive');
    await writeFile(resolve(dir, 'pubspec.lock'), 'consumer metadata must survive');
    await syncGenerated(dir, rendered, false);
    await syncGenerated(dir, rendered, true);
    for (const file of Object.keys(rendered)) {
      await writeFile(resolve(dir, file), 'drift');
      await assert.rejects(syncGenerated(dir, rendered, true), /drift/);
      await syncGenerated(dir, rendered, false);
      await rm(resolve(dir, file));
      await assert.rejects(syncGenerated(dir, rendered, true), /missing/);
      await syncGenerated(dir, rendered, false);
    }
    for (const file of ['generated/java/com/example/Old.java', 'generated/dart/tv_define.dart', 'lib/src/stale.dart']) {
      await mkdir(resolve(dir, file, '..'), { recursive: true });
      await writeFile(resolve(dir, file), 'stale');
      await assert.rejects(syncGenerated(dir, rendered, true), /stale/);
      await syncGenerated(dir, rendered, false);
      await assert.rejects(readFile(resolve(dir, file)), { code: 'ENOENT' });
    }
    assert.equal(await readFile(resolve(dir, 'tv_define.yaml'), 'utf8'), 'source must survive');
    assert.equal(await readFile(resolve(dir, 'pubspec.lock'), 'utf8'), 'consumer metadata must survive');
    assert.ok(!(await readdir(resolve(dir, 'generated'), { recursive: true })).some(p => p.endsWith('.java')));
    await assert.rejects(syncGenerated(dir, { '../escape.dart': 'bad' }, false), /unsafe/);
    await assert.rejects(syncGenerated(dir, { 'generated/java/New.java': 'bad' }, false), /unsafe/);
  } finally { await rm(dir, { recursive: true, force: true }); }
});

test('DART-CONTRACT-04 clock field width has independent formatting semantics and strict lint', async () => {
  const contract = await loadContract(root);
  const declaration = contract.definitions.find(d => d.symbol === timeDisplay.symbol);
  assert.ok(declaration, 'missing semantic clock-field digit-width declaration');
  assert.equal(declaration.value, timeDisplay.value);
  assert.equal(declaration.kind, 'integer');
  assert.equal(declaration.unit, timeDisplay.unit);
  assert.equal(declaration.source, timeDisplay.source);
  assert.match(declaration.description, /minimum.*digits/i);
  assert.match(declaration.compatibility, /not.*(?:pair|layout)/i);
  for (const id of timeDisplay.testIds) assert.ok(declaration.testIds.includes(id));
  assert.ok(declaration.consumers.includes('TimeDisplayFormatter'));
  const path = 'packages/tv_core/lib/src/playback/format/time_display_formatter.dart';
  assert.equal(lintSource(contract, path, "value.padLeft(2, '0')").length, 1);
  assert.deepEqual(lintSource(contract, path, "value.padLeft(TimeDisplayPolicy.clockFieldMinDigits, '0')"), []);
});

test('DART-CONTRACT-07 integer widths are retry-only language compatibility, not text or course limits', async () => {
  const contract = await loadContract(root);
  for (const [symbol, value] of Object.entries(integerCompatibility.definitions)) {
    const declaration = contract.definitions.find(d => d.symbol === symbol);
    assert.ok(declaration, `missing retry integer compatibility declaration: ${symbol}`);
    assert.equal(declaration.value, value);
    assert.equal(declaration.kind, 'integer');
    assert.equal(declaration.unit, integerCompatibility.unit);
    assert.deepEqual(declaration.consumers, [integerCompatibility.consumer]);
    assert.match(declaration.source, /repository\/MediaDownloadRetryPolicy.java:/);
    assert.match(declaration.description, /legacy retry/i);
    assert.match(declaration.compatibility, /course time accumulation.*wider/i);
    assert.match(declaration.compatibility, /not.*text/i);
  }
  const path = 'packages/tv_core/lib/src/sync/policy/media_download_retry_policy.dart';
  for (const bits of [32, 64]) assert.equal(lintSource(contract, path, `value.toSigned(${bits})`).length, 1);
  assert.deepEqual(lintSource(contract, path, 'value.toSigned(IntegerCompatibilityPolicy.signedIntBits); value.toSigned(IntegerCompatibilityPolicy.signedLongBits); BigInt.one << (IntegerCompatibilityPolicy.signedLongBits - 1);'), []);
});

test('DART-CONTRACT-06 text trimming boundary preserves Java UTF-16 compatibility, not Unicode whitespace', async () => {
  const contract = await loadContract(root);
  const declaration = contract.definitions.find(d => d.symbol === textCompatibility.symbol);
  assert.ok(declaration, 'missing semantic UTF-16 trimming boundary');
  assert.equal(declaration.value, textCompatibility.value);
  assert.equal(declaration.kind, 'integer');
  assert.equal(declaration.unit, textCompatibility.unit);
  assert.equal(declaration.source, textCompatibility.source);
  assert.match(declaration.description, /leading.*trailing.*UTF-16/);
  assert.match(declaration.compatibility, /NUL.*NBSP/);
  assert.match(declaration.compatibility, /not.*network/i);
  const path = 'packages/tv_core/lib/src/compatibility/java_text.dart';
  assert.equal(lintSource(contract, path, 'value.codeUnitAt(0) <= 32').length, 1);
  assert.deepEqual(lintSource(contract, path, 'value.codeUnitAt(0) <= TextCompatibilityPolicy.maxTrimmedCodeUnit'), []);
});

test('DART-CONTRACT-05 shared Dart descriptions replace obsolete native protocol ownership', async () => {
  const contract = await loadContract(root);
  for (const entry of [...contract.definitions, ...contract.enums, ...contract.apis]) {
    assert.ok(!entry.consumers.includes('NativeProtocolAdapters'), entry.defineId);
    assert.doesNotMatch(entry.description, /native (?:adapter|request|local playback|timeline)/i, entry.defineId);
  }
  for (const header of contract.definitions.filter(d => d.kind === 'header')) assert.match(header.description, /shared Dart adapter/);
  for (const api of contract.apis) {
    assert.match(api.description, /shared Dart request declaration/);
    assert.doesNotMatch(api.description, /Retrofit\/HttpUrl/);
  }
});

test('DART-CONTRACT-03 scans every package lib, preserves test oracles and ignores retiring native sources', async () => {
  const contract = await loadContract(root);
  assert.ok(contract.lint.scanRoots.includes('packages/*/lib'));
  assert.ok(!contract.lint.scanRoots.includes('native'));
  const dir = await mkdtemp(resolve(tmpdir(), 'tv-contract-lint-'));
  try {
    await mkdir(resolve(dir, 'contracts'));
    await cp(resolve(root, 'contracts/tv_define.yaml'), resolve(dir, 'contracts/tv_define.yaml'));
    const checked = ['packages/tv_core/lib/policy.dart', 'packages/new_module/lib/src/fixtures/rule.dart', 'packages/infini_tv_bridge/lib/testing/rule.dart'];
    const excluded = ['packages/tv_core/test/oracle.dart', 'packages/new_module/test/oracle.dart', 'packages/new_module/example/main.dart', 'native/tv-core/src/main/java/Legacy.java', 'contracts/lib/src/tv_define.dart', 'packages/infini_tv_bridge/lib/src/generated/bridge.dart'];
    for (const file of [...checked, ...excluded]) {
      await mkdir(resolve(dir, file, '..'), { recursive: true });
      await writeFile(resolve(dir, file), 'const value = "RUNNING";');
    }
    assert.deepEqual((await lintProject(dir)).map(v => v.path).sort(), checked.sort());
    for (const file of ['packages/tv_core/test/oracle.dart', 'packages/new_module/test/oracle.dart', 'contracts/lib/src/tv_define.dart']) assert.deepEqual(lintSource(contract, file, 'const value = "RUNNING";'), []);
    assert.equal(lintSource(contract, 'packages/tv_core/lib/test/rule.dart', 'const value = "RUNNING";').length, 1);
  } finally { await rm(dir, { recursive: true, force: true }); }
});
