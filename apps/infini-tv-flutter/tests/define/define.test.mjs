import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile, mkdtemp, writeFile, rm, mkdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';

const root = fileURLToPath(new URL('../../', import.meta.url));
const fixture = JSON.parse(await readFile(new URL('./fixtures/wire.json', import.meta.url)));
const generator = await import('../../tools/define/generate.mjs');
const lint = await import('../../tools/define/lint.mjs');
const load = () => generator.loadContract(root);
const run = (args) => spawnSync(process.execPath, args, { cwd: root, encoding: 'utf8' });

test('DEFINE-06 ordered alias lists generate immutable Dart string constants', async () => {
  const c = await load();
  c.definitions.push({ ...c.metadata, defineId: 'TEST-ALIASES', symbol: 'TestAliases.fields',
    kind: 'stringList', value: ['work', 'Work', 'workText'], description: 'Test alias order' });
  const rendered = generator.renderContract(c);
  assert.match(rendered['lib/src/tv_define.dart'], /static const fields = <String>\["work", "Work", "workText"\]/);
  c.definitions.at(-1).value = ['work', 1];
  assert.throws(() => generator.validateContract(c), /schema/);
});

test('DEFINE-05 native policies have independent semantic definitions and source provenance', async () => {
  const expected = JSON.parse(await readFile(new URL('./fixtures/native-policy.json', import.meta.url)));
  const c = await load();
  for (const [symbol, value] of Object.entries(expected)) {
    const definition = c.definitions.find(d => d.symbol === symbol);
    assert.ok(definition, `missing semantic definition: ${symbol}`);
    assert.equal(definition.value, value, symbol);
    assert.match(definition.source, /(?:model|repository|util)\/.*\.java/);
    assert.ok(definition.featureIds.some(id => id !== 'FEAT-TV-DEFINE'));
    assert.ok(definition.testIds.some(id => /^(LEG-|G1-)/.test(id)));
  }
  const values = generator.resolveDefinitions(c);
  assert.equal(values['MediaRetryPolicy.baseDelayMs'] * 2 ** values['MediaRetryPolicy.maxBackoffExponent'], 16000);
  assert.notEqual(values['MediaRetryPolicy.maxDelayMs'], 16000);
});

test('DEFINE-01 schema metadata and kind/value types are mandatory', async () => {
  const c = await load();
  generator.validateContract(c);
  for (const key of ['unit', 'source', 'testIds', 'description']) {
    const broken = structuredClone(c);
    delete broken.definitions[0][key];
    assert.throws(() => generator.validateContract(broken), /schema/);
  }
  const broken = structuredClone(c);
  broken.definitions.find(d => d.kind === 'integer').value = '800';
  assert.throws(() => generator.validateContract(broken), /schema/);
});

test('DEFINE-02 rejects duplicate IDs, symbols, enum wires, and unknown references', async () => {
  const c = await load();
  for (const key of ['defineId', 'symbol']) {
    const broken = structuredClone(c);
    broken.definitions[1][key] = broken.definitions[0][key];
    assert.throws(() => generator.validateContract(broken), /duplicate/);
  }
  const duplicate = structuredClone(c);
  duplicate.enums[0].members[1].value = duplicate.enums[0].members[0].value;
  assert.throws(() => generator.validateContract(duplicate), /duplicate/);
  for (const mutate of [
    c => c.apis[0].queryRefs.push('KEY-NOT-DECLARED'),
    c => c.definitions[0].featureIds.push('FEAT-TV-NOT-DECLARED'),
    c => c.definitions[0].testIds.push('NOT-A-TEST'),
  ]) {
    const broken = structuredClone(c); mutate(broken);
    assert.throws(() => generator.validateContract(broken), /unknown reference/);
  }
});

test('DEFINE-05 independent fixture locks topics, 15 types, state domains, APIs, headers, policies', async () => {
  const c = await load();
  const values = generator.resolveDefinitions(c);
  for (const [name, expected] of Object.entries(fixture.topics)) assert.equal(values[`MqttTopics.${name}`], expected);
  assert.deepEqual(c.enums.find(e => e.symbol === 'MqttMessageType').members.map(m => m.value), fixture.mqttTypes);
  for (const [name, expected] of Object.entries(fixture.states)) assert.deepEqual(c.enums.find(e => e.symbol === name).members.map(m => m.value), expected);
  for (const [name, [method, path, query]] of Object.entries(fixture.apis)) {
    const a = c.apis.find(a => a.symbol === name);
    assert.equal(a.method, method); assert.equal(a.path, path);
    assert.deepEqual(a.queryRefs.map(ref => c.definitions.find(d => d.defineId === ref).value), query);
  }
  assert.deepEqual(c.definitions.filter(d => d.kind === 'header').map(d => d.value), fixture.headers);
  for (const [key, value] of Object.entries(fixture.policies)) assert.deepEqual(values[key], value);
  assert.equal(values['MqttPolicy.subscriptionQos'], 1);
  assert.equal(values['MqttPolicy.controlPublishQos'], 0);
  assert.equal(values['MqttPolicy.sessionPublishQos'], 1);
  assert.equal(values['MqttPolicy.pairingPublishQos'], 0);
  assert.equal(values['MqttPolicy.publishRetain'], false);
});

test('DEFINE-04 environment has keys and validation, never credential defaults', async () => {
  const c = await load();
  for (const d of c.definitions.filter(d => d.kind === 'environment')) {
    assert.ok(d.envKey); assert.ok(d.validation); assert.equal('value' in d, false);
  }
  const broken = structuredClone(c);
  broken.definitions.find(d => d.kind === 'environment').value = 'secret-example';
  assert.throws(() => generator.validateContract(broken), /schema|sensitive/);
  assert.doesNotMatch(await readFile(resolve(root, 'contracts/tv_define.yaml'), 'utf8'), /https?:\/\/|wss?:\/\/|tcp:\/\//);
});

test('DEFINE-03 lint rejects topics, route fragments, states, keys, headers and policy literals', async () => {
  const c = await load();
  for (const source of ['final x = "infini/tv/control/venue-test";', 'String p = "/tv/daily-bundle?date=";', 'val state = "RUNNING"', 'json.get("sessionId")', 'header("X-Infini-Client", value)', 'delay(800)', 'delay(30_000)', 'const p = `infini/tv/session/${ns}`;']) {
    assert.ok(lint.lintSource(c, 'lib/features/example.dart', source).length, source);
  }
  assert.deepEqual(lint.lintSource(c, 'lib/features/example.dart', 'final state = TvDefine.CurrentSessionPolicy.minIntervalMs; // RUNNING\nfinal i = 1;'), []);
  assert.deepEqual(lint.lintSource(c, 'tests/define/fixtures/example.dart', 'const x = "RUNNING";'), []);
  assert.ok(lint.lintSource(c, 'lib/features/fixtures/example.dart', 'const x = "RUNNING";').length);
  assert.deepEqual(lint.lintSource(c, 'lib/features/example.dart', 'final code = MqttException.REASON_CODE_CONNECT_IN_PROGRESS;'), []);
});

test('DEFINE-02 deterministic output and --check catches modified, missing and stale files', async () => {
  const c = await load();
  const rendered = generator.renderContract(c);
  assert.deepEqual(rendered, generator.renderContract(c));
  assert.ok(Object.keys(rendered).every(p => p === 'pubspec.yaml' || /^(lib|generated\/docs)\//.test(p)));
  assert.equal(run(['tools/define/generate.mjs', '--check']).status, 0);
  const dir = await mkdtemp(resolve(tmpdir(), 'define-check-'));
  try {
    await generator.syncGenerated(dir, rendered, false);
    await generator.syncGenerated(dir, rendered, true);
    const first = Object.keys(rendered)[0];
    await writeFile(resolve(dir, first), 'drift');
    await assert.rejects(generator.syncGenerated(dir, rendered, true), /drift/);
    await generator.syncGenerated(dir, rendered, false);
    await rm(resolve(dir, first));
    await assert.rejects(generator.syncGenerated(dir, rendered, true), /missing/);
    await generator.syncGenerated(dir, rendered, false);
    await writeFile(resolve(dir, 'lib/stale.dart'), 'stale');
    await assert.rejects(generator.syncGenerated(dir, rendered, true), /stale/);
  } finally { await rm(dir, { recursive: true, force: true }); }
});

test('DEFINE-03 project lint scans production roots, skips approved paths and tolerates missing roots', async () => {
  const dir = await mkdtemp(resolve(tmpdir(), 'define-lint-'));
  try {
    await mkdir(resolve(dir, 'contracts'));
    await writeFile(resolve(dir, 'contracts/tv_define.yaml'), await readFile(resolve(root, 'contracts/tv_define.yaml')));
    assert.deepEqual(await lint.lintProject(dir), []);
    for (const folder of ['lib/features', 'native/core/src/main/java', 'android/app/src/main/java', 'packages/infini_tv_bridge/lib/src', 'lib/design', 'lib/l10n', 'packages/infini_tv_bridge/lib/src/generated']) {
      await mkdir(resolve(dir, folder), { recursive: true });
      await writeFile(resolve(dir, folder, 'bad.dart'), 'const state = "RUNNING";');
    }
    const violations = await lint.lintProject(dir);
    assert.equal(violations.length, 3);
    assert.ok(!violations.some(v => v.path.startsWith('native/')));
    assert.ok(violations.some(v => v.path.startsWith('packages/infini_tv_bridge/')));
  } finally { await rm(dir, { recursive: true, force: true }); }
});

test('DEFINE-03 package test oracle exemption does not exempt production test-named paths', async () => {
  const dir = await mkdtemp(resolve(tmpdir(), 'define-native-scope-'));
  try {
    await mkdir(resolve(dir, 'contracts'));
    await writeFile(resolve(dir, 'contracts/tv_define.yaml'), await readFile(resolve(root, 'contracts/tv_define.yaml')));
    const paths = [
      'packages/tv_core/test/oracle.dart',
      'packages/tv_core/lib/production.dart',
      'packages/tv_core/lib/testing/neighbor.dart',
      'packages/other_core/lib/test/production.dart',
    ];
    for (const path of paths) {
      await mkdir(resolve(dir, path, '..'), { recursive: true });
      await writeFile(resolve(dir, path), 'class Sample { String state = "RUNNING"; int delay = 800; }');
    }
    const violations = await lint.lintProject(dir);
    assert.deepEqual([...new Set(violations.map(v => v.path))].sort(), paths.slice(1).sort());
    assert.equal(violations.length, 6);
  } finally { await rm(dir, { recursive: true, force: true }); }
});

