import assert from 'node:assert/strict';
import { chmodSync, copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import { verificationPlan } from '../../scripts/verification-plan.mjs';
import { parseLcov, validateRawCoverage } from '../../scripts/dart-evidence.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const runner = readFileSync(path.join(root, 'scripts/verify-package.mjs'), 'utf8');

test('PACKAGE-COVERAGE-001 every package gate uses the required runner', () => {
  const plan = verificationPlan({ layer: 'all' });
  for (const name of ['tv_runtime', 'tv_playback', 'tv_infrastructure']) {
    const step = plan.find(item => item.id === `${name}-tests`);
    assert.equal(step?.required, true);
    assert.deepEqual(step.args, ['scripts/verify-package.mjs', name]);
  }
});

test('PACKAGE-COVERAGE-002 runner reuses shared per-file validation, not totals alone', () => {
  assert.match(runner, /import\s*\{[^}]*\bvalidateCoverage\b[^}]*\}\s*from\s*['"]\.\/dart-evidence\.mjs['"]/);
  assert.match(runner, /validateCoverage\(\s*coverage\s*,\s*requiredFiles\s*,\s*floors\s*\)/);
  assert.match(runner, /validateCoverage\(\s*coverage\s*,\s*criticalFiles\s*,\s*criticalFloors\s*\)/);
});

function record(file, { lineHit = 100, lineTotal = 100, branchHit = 100, branchTotal = 100 } = {}) {
  const hits = Array.from({ length: lineTotal }, (_, i) => [i + 1, i < lineHit ? 1 : 0]);
  const branches = Array.from({ length: branchTotal }, (_, i) => [i + 1, i < branchHit ? 1 : 0]);
  return {
    file,
    hits: hits.flat(),
    branchHits: branches.flat(),
    lcov: [`SF:${file}`, ...hits.map(([line, count]) => `DA:${line},${count}`),
      ...branches.map(([line, count]) => `BRDA:${line},0,0,${count}`), 'end_of_record'].join('\n'),
  };
}

function runGate(t, { name = 'tv_infrastructure', files = ['lib/src/example.dart'],
  records = [record('lib/src/example.dart')], rawMismatch = false, omitCoverage = false } = {}) {
  const directory = mkdtempSync(path.join(tmpdir(), 'package-coverage-'));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  mkdirSync(path.join(directory, 'scripts'));
  for (const script of ['verify-package.mjs', 'dart-evidence.mjs', 'verification-plan.mjs']) {
    copyFileSync(path.join(root, 'scripts', script), path.join(directory, 'scripts', script));
  }
  const cwd = path.join(directory, 'packages', name);
  mkdirSync(path.join(cwd, 'lib/src'), { recursive: true });
  for (const file of files) {
    const destination = path.join(cwd, file);
    mkdirSync(path.dirname(destination), { recursive: true });
    writeFileSync(destination, 'int fixture() => 1;\n');
  }
  const events = [
    { type: 'testStart', test: { id: 1, name: 'fixture test', metadata: { skip: false } } },
    { type: 'testDone', testID: 1, result: 'success', skipped: false },
    { type: 'done', success: true },
  ];
  const raw = { coverage: records.map(item => ({
    source: item.file.replace('lib/', `package:${name}/`),
    hits: item.hits, branchHits: rawMismatch ? [] : item.branchHits,
  })) };
  writeFileSync(path.join(cwd, 'fixture.json'), JSON.stringify({
    events, lcov: records.map(item => item.lcov).join('\n'), raw, omitCoverage,
  }));
  const fakeDart = path.join(directory, 'fake-dart.cjs');
  writeFileSync(fakeDart, `#!${process.execPath}
const fs = require('node:fs');
const path = require('node:path');
const fixture = JSON.parse(fs.readFileSync('fixture.json', 'utf8'));
if (process.argv.includes('--reporter=json')) {
  process.stdout.write(fixture.events.map(event => JSON.stringify(event)).join('\\n'));
} else if (!fixture.omitCoverage) {
  fs.writeFileSync(path.join('coverage', 'lcov.info'), fixture.lcov);
  fs.writeFileSync(path.join('coverage', 'coverage.json'), JSON.stringify(fixture.raw));
}
`);
  chmodSync(fakeDart, 0o755);
  const output = path.join(cwd, 'coverage');
  mkdirSync(output);
  writeFileSync(path.join(output, 'summary.json'), JSON.stringify({ stale: true, coveragePassed: true }));
  writeFileSync(path.join(output, 'lcov.info'), records.map(item => item.lcov).join('\n'));
  writeFileSync(path.join(output, 'coverage.json'), JSON.stringify(raw));
  const result = spawnSync(process.execPath, [path.join(directory, 'scripts/verify-package.mjs'), name], {
    cwd: directory, env: { ...process.env, DART: fakeDart }, encoding: 'utf8', timeout: 15000,
  });
  assert.ifError(result.error);
  const summaryFile = path.join(output, 'summary.json');
  return { ...result, output,
    summary: existsSync(summaryFile) ? JSON.parse(readFileSync(summaryFile, 'utf8')) : null };
}

test('PACKAGE-COVERAGE-003 uncovered new nested source fails complete inventory', t => {
  const result = runGate(t, { files: ['lib/src/example.dart', 'lib/src/nested/new_business.dart'] });
  assert.notEqual(result.status, 0);
  assert.deepEqual(result.summary?.requiredFiles, ['lib/src/example.dart', 'lib/src/nested/new_business.dart']);
  assert.equal(result.summary.coveragePassed, false);
  assert.ok(result.summary.failures.some(item => item.path === 'lib/src/nested/new_business.dart'));
  assert.match(readFileSync(path.join(result.output, 'index.html'), 'utf8'), /FAILED/);
});

for (const [name, lineHit, branchHit, passes] of [
  ['tv_infrastructure', 85, 75, true],
  ['tv_infrastructure', 84, 100, false],
  ['tv_infrastructure', 100, 74, false],
  ['tv_runtime', 90, 85, true],
  ['tv_runtime', 89, 100, false],
  ['tv_runtime', 100, 84, false],
  ['tv_playback', 90, 85, true],
  ['tv_playback', 89, 100, false],
  ['tv_playback', 100, 84, false],
]) {
  test(`PACKAGE-COVERAGE-004 ${name} line=${lineHit} branch=${branchHit} passes=${passes}`, t => {
    const result = runGate(t, { name, records: [record('lib/src/example.dart', { lineHit, branchHit })] });
    assert.equal(result.status, passes ? 0 : 1, result.stderr);
    assert.equal(result.summary?.coveragePassed, passes);
    assert.deepEqual(result.summary.floors, { line: 85, branch: 75 });
    assert.deepEqual(result.summary.criticalFloors, { line: 90, branch: 85 });
    assert.deepEqual(result.summary.criticalFiles,
      name === 'tv_infrastructure' ? [] : ['lib/src/example.dart']);
  });
}

test('PACKAGE-COVERAGE-005 high totals cannot mask one under-covered file', t => {
  const result = runGate(t, { files: ['lib/src/example.dart', 'lib/src/weak.dart'], records: [
    record('lib/src/example.dart', { lineHit: 1000, lineTotal: 1000 }),
    record('lib/src/weak.dart', { lineHit: 1, lineTotal: 2 }),
  ] });
  assert.equal(result.status, 1);
  assert.equal(result.summary?.coveragePassed, false);
  assert.ok(result.summary.failures.some(item => item.path === 'lib/src/weak.dart'));
});

test('PACKAGE-COVERAGE-006 zero executable lines and empty inventory fail closed', t => {
  for (const options of [
    { records: [record('lib/src/example.dart', { lineHit: 0, lineTotal: 0, branchHit: 0, branchTotal: 0 })] },
    { files: [], records: [] },
  ]) {
    const result = runGate(t, options);
    assert.equal(result.status, 1);
  }
});

test('PACKAGE-COVERAGE-007 stale coverage cannot survive a missing fresh report', t => {
  const result = runGate(t, { omitCoverage: true });
  assert.equal(result.status, 1);
  assert.equal(result.summary, null);
  assert.equal(existsSync(path.join(result.output, 'lcov.info')), false);
});

test('PACKAGE-COVERAGE-008 raw VM branch mismatch cannot pass the gate', t => {
  const result = runGate(t, { rawMismatch: true });
  assert.equal(result.status, 1);
  assert.match(result.stderr, /Raw VM coverage differs from LCOV/);
});

const rawFile = (name, relative = 'src/example.dart') => ({
  source: `package:${name}/${relative}`, hits: [7, 2], branchHits: [7, 1],
});
const exactReport = () => parseLcov('SF:lib/src/example.dart\nDA:7,2\nBRDA:7,0,0,1\nend_of_record');

test('PACKAGE-RAW-001 each package validates its own VM prefix; core default remains', () => {
  for (const name of ['tv_core', 'tv_runtime', 'tv_playback', 'tv_infrastructure']) {
    assert.equal(validateRawCoverage({ coverage: [rawFile(name)] }, exactReport(), name), true, name);
  }
  assert.equal(validateRawCoverage({ coverage: [rawFile('tv_core')] }, exactReport()), true);
});

test('PACKAGE-RAW-002 foreign and prefix-lookalike packages cannot supply target evidence', () => {
  const foreign = [rawFile('tv_core'), rawFile('tv_playback_extra'), rawFile('tv_runtime')];
  assert.equal(validateRawCoverage({ coverage: foreign }, exactReport(), 'tv_playback'), false);
  assert.equal(validateRawCoverage({ coverage: [rawFile('tv_playback'), ...foreign] },
    exactReport(), 'tv_playback'), true);
  assert.equal(validateRawCoverage({ coverage: [rawFile('tv_playback')] },
    exactReport(), 'tv_runtime'), false);
});

test('PACKAGE-RAW-003 isolate counters merge exactly, never by boolean hit alone', () => {
  const report = parseLcov('SF:lib/src/example.dart\nDA:7,5\nBRDA:7,0,0,3\nend_of_record');
  const raw = { coverage: [rawFile('tv_runtime'),
    { source: 'package:tv_runtime/src/example.dart', hits: [7, 3], branchHits: [7, 2] }] };
  assert.equal(validateRawCoverage(raw, report, 'tv_runtime'), true);
  assert.equal(validateRawCoverage(raw, exactReport(), 'tv_runtime'), false);
});

test('PACKAGE-RAW-004 missing branch or missing source evidence cannot be filtered away', () => {
  const good = rawFile('tv_playback');
  for (const changed of [
    { ...good, branchHits: undefined }, { ...good, branchHits: [] },
    { ...good, branchHits: [7] }, { ...good, hits: [7, -1] },
  ]) {
    assert.equal(validateRawCoverage({ coverage: [changed] }, exactReport(), 'tv_playback'), false);
  }
  assert.equal(validateRawCoverage({ coverage: [good, rawFile('tv_playback', 'src/omitted.dart')] },
    exactReport(), 'tv_playback'), false);
  const extraLcov = parseLcov('SF:lib/src/example.dart\nDA:7,2\nBRDA:7,0,0,1\nend_of_record\nSF:lib/src/omitted.dart\nDA:1,1\nend_of_record');
  assert.equal(validateRawCoverage({ coverage: [good] }, extraLcov, 'tv_playback'), false);
});

test('PACKAGE-RAW-005 approved constant resources are excluded only with zero executable points', () => {
  for (const [name, resource] of [
    ['tv_core', 'resources/legacy_timeline_text.dart'],
    ['tv_playback', 'resources/playback_text.dart'],
  ]) {
    const constant = { source: `package:${name}/${resource}`, hits: [], branchHits: [] };
    assert.equal(validateRawCoverage({ coverage: [rawFile(name), constant] }, exactReport(), name), true);
    for (const executable of [
      { ...constant, hits: [7, 0] }, { ...constant, hits: [7, 1] },
      { ...constant, branchHits: [7, 0] }, { ...constant, branchHits: undefined },
    ]) {
      assert.equal(validateRawCoverage({ coverage: [rawFile(name), executable] },
        exactReport(), name), false, `${name}: ${JSON.stringify(executable)}`);
    }
  }
});

test('PACKAGE-RAW-006 resources are not a blanket exclusion for arbitrary source', () => {
  for (const relative of ['resources/unreviewed.dart', 'resources/nested/business.dart', 'outside.dart']) {
    assert.equal(validateRawCoverage({ coverage: [rawFile('tv_playback'),
      { source: `package:tv_playback/${relative}`, hits: [], branchHits: [] }] },
      exactReport(), 'tv_playback'), false, relative);
  }
  assert.equal(validateRawCoverage({ coverage: [rawFile('tv_runtime'),
    { source: 'package:tv_runtime/resources/playback_text.dart', hits: [], branchHits: [] }] },
    exactReport(), 'tv_runtime'), false);
});

test('PACKAGE-RAW-007 invalid package names and traversal source paths fail closed', () => {
  for (const name of ['', '../tv_core', 'tv_core/src']) {
    assert.equal(validateRawCoverage({ coverage: [rawFile('tv_core')] }, exactReport(), name), false);
  }
  for (const relative of ['src/../resources/playback_text.dart', 'src//example.dart', 'src/./example.dart']) {
    const report = parseLcov(`SF:lib/${relative}\nDA:7,2\nBRDA:7,0,0,1\nend_of_record`);
    assert.equal(validateRawCoverage({ coverage: [rawFile('tv_playback', relative)] }, report, 'tv_playback'), false);
  }
});

test('PACKAGE-RAW-008 an export facade is excluded only when no code was measured', () => {
  const facade = { source: 'package:tv_runtime/tv_runtime.dart', hits: [], branchHits: [] };
  assert.equal(validateRawCoverage({ coverage: [rawFile('tv_runtime'), facade] },
    exactReport(), 'tv_runtime'), true);
  for (const executable of [{ ...facade, hits: [1, 0] }, { ...facade, funcHits: [1, 0] }]) {
    assert.equal(validateRawCoverage({ coverage: [rawFile('tv_runtime'), executable] },
      exactReport(), 'tv_runtime'), false);
  }
  assert.equal(validateRawCoverage({ coverage: [rawFile('constructor'),
    { source: 'package:constructor/resources/hidden.dart', hits: [], branchHits: [] }] },
    exactReport(), 'constructor'), false);
});
