import assert from 'node:assert/strict';
import test from 'node:test';
import { parseDartEvents, parseLcov, validateCoverage, validateRawCoverage } from '../../scripts/dart-evidence.mjs';

const eventLog = (...events) => events.map((event) => JSON.stringify(event)).join('\n');
const start = (id, name, hidden = false) => ({ type: 'testStart', test: { id, name, metadata: { skip: false }, hidden } });
const end = (id, result = 'success', hidden = false) => ({ type: 'testDone', testID: id, result, skipped: false, hidden });

test('DART-REPORT-001 records real named tests, ignores successful loader, requires final done', () => {
  const report = parseDartEvents(eventLog(start(0, 'loading test/a.dart', true), end(0, 'success', true),
    start(1, 'LEG-A-001 expected'), end(1), { type: 'done', success: true }));
  assert.equal(report.total, 1);
  assert.equal(report.passed, 1);
  assert.equal(report.complete, true);
  assert.equal(report.cases[0].name, 'LEG-A-001 expected');
  assert.equal(parseDartEvents(eventLog(start(1, 'a'), end(1))).complete, false);
});

test('DART-REPORT-002 loader failure, skip, duplicate names and malformed output fail closed', () => {
  assert.equal(parseDartEvents(eventLog(start(0, 'loading broken', true), end(0, 'error', true), { type: 'done', success: false })).complete, false);
  const skipped = parseDartEvents(eventLog(start(1, 'a'), { ...end(1), skipped: true }, { type: 'done', success: true }));
  assert.equal(skipped.skipped, 1);
  assert.throws(() => parseDartEvents(eventLog(start(1, 'a'), end(1), start(2, 'a'), end(2), { type: 'done', success: true })), /Duplicate/);
  assert.throws(() => parseDartEvents('{bad'), /JSON/);
  assert.equal(parseDartEvents(eventLog(start(1, 'a'), { type: 'done', success: true })).complete, false);
});

test('DART-COVERAGE-001 aggregates actual line and branch counters per production file', () => {
  const data = parseLcov('SF:lib/src/timeline/a.dart\nDA:1,3\nDA:2,0\nBRDA:1,0,0,2\nBRDA:1,0,1,-\nend_of_record\n');
  assert.equal(data.files.length, 1);
  assert.equal(data.lines.hit, 1);
  assert.equal(data.lines.total, 2);
  assert.equal(data.branches.hit, 1);
  assert.equal(data.branches.total, 2);
  assert.equal(validateCoverage(data, ['lib/src/timeline/a.dart'], { line: 50, branch: 50 }), true);
  assert.equal(validateCoverage(data, ['lib/src/timeline/a.dart'], { line: 90, branch: 85 }), false);
});

test('DART-COVERAGE-002 missing/empty/duplicate/malformed coverage cannot inflate a passing gate', () => {
  assert.equal(validateCoverage(parseLcov(''), ['lib/src/a.dart']), false);
  const data = parseLcov('SF:lib/src/a.dart\nDA:1,1\nend_of_record\n');
  assert.equal(validateCoverage(data, ['lib/src/a.dart', 'lib/src/missing.dart']), false);
  assert.equal(validateCoverage(data, ['lib/src/a.dart']), true);
  const emptyFile = parseLcov('SF:lib/src/a.dart\nDA:1,1\nend_of_record\nSF:lib/src/b.dart\nend_of_record\n');
  assert.equal(validateCoverage(emptyFile, ['lib/src/a.dart', 'lib/src/b.dart']), false);
  assert.throws(() => parseLcov('SF:a\nDA:1,1\nDA:1,2\nend_of_record'), /Duplicate/);
  assert.throws(() => parseLcov('SF:a\nDA:1,NaN\nend_of_record'), /Invalid/);
  assert.throws(() => parseLcov('SF:a\nDA:1,1\n'), /Unclosed/);
});

test('DART-COVERAGE-003 LCOV cannot omit raw VM branch evidence or claim uncollected branches', () => {
  const raw = { coverage: [{ source: 'package:tv_core/src/a.dart', hits: [1, 1], branchHits: [1, 1, 2, 0] }] };
  const report = parseLcov('SF:lib/src/a.dart\nDA:1,1\nBRDA:1,0,0,1\nBRDA:2,0,0,0\nend_of_record');
  assert.equal(validateRawCoverage(raw, report), true);
  assert.equal(validateRawCoverage(raw, parseLcov('SF:lib/src/a.dart\nDA:1,1\nend_of_record')), false);
  assert.equal(validateRawCoverage({ coverage: [{ source: 'package:tv_core/src/a.dart', hits: [1, 1] }] }, report), false);
  assert.equal(validateRawCoverage({ coverage: [] }, report), false);
  assert.equal(validateRawCoverage({ coverage: [{ ...raw.coverage[0], branchHits: [1] }] }, report), false);
});

test('DART-COVERAGE-004 critical floors only aggregate selected files', () => {
  const data = parseLcov('SF:lib/src/ordinary.dart\nDA:1,1\nDA:2,0\nend_of_record\nSF:lib/src/critical.dart\nDA:1,1\nBRDA:1,0,0,1\nend_of_record');
  assert.equal(validateCoverage(data, ['lib/src/critical.dart'], { line: 90, branch: 85 }), true);
});
