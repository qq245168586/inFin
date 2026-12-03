import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { mkdtemp, writeFile, readFile, stat, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { SOURCE_COLLECTIONS } from './postgres-import.mjs';
import { sourceAudit } from './postgres-source-audit.mjs';
import { historyEvidence } from '../../apps/server/scripts/migration/audit-snapshot.mjs';
const execute = promisify(execFile);
const cutoff = Date.parse('2026-01-01T00:00:00Z');
function fixture() {
  const snapshot = Object.fromEntries(SOURCE_COLLECTIONS.map(k => [k, []]));
  const password = randomBytes(24).toString('hex');
  snapshot.users = [{ id: 1, passwordPlain: password }];
  snapshot.coursePackages = [{ id: 7, courseIds: [] }];
  snapshot.actions = Array.from({ length: 20 }, (_,i) => ({ id: i+1, name: `Same ${Math.floor(i/2)}`, coursePackageIds: [7] }));
  snapshot.schedules = Array.from({ length: 65 }, (_,i) => ({ id: i+1, courseId: 100+i%8, courseName: `Archived ${i%8}`, version: 'v1', beginTime: '2025-01-01T00:00:00Z' }));
  const history = Array.from({ length: 8 }, (_,i) => ({ id: 100+i, name: `Archived ${i}`, version: 'v1' }));
  return { snapshot, history, password };
}
test('read-only audit lists 65 exact historical references and 10 duplicate groups without manufacturing approvals', () => {
  const f = fixture(), report = sourceAudit(f.snapshot, { cutoff, evidence: historyEvidence(f.history) });
  assert.equal(report.issues['orphan.schedules.courseId'], 65);
  assert.equal(report.issues['duplicate.actions.packageName'], 10);
  assert.equal(report.reviewItems.length, 75);
  assert.equal(report.reviewItems.filter(i => i.historicalEvidenceMatched).length, 65);
  assert.equal(report.importEligibleWithoutExceptions, false);
  assert.equal(report.approvalsGenerated, false); assert.equal(report.databaseAccessed, false);
  assert.equal(JSON.stringify(report).includes(f.password), false);
  assert.equal(JSON.stringify(report).includes('approvedBy'), false);
  assert.equal(sourceAudit(f.snapshot, { cutoff }).reviewItems.filter(i => i.historicalEvidenceMatched).length, 0);
});
test('audit CLI uses only local files, returns review-required exit 1 and writes private non-overwriting report', async () => {
  const directory = await mkdtemp(path.join(tmpdir(), 'infini-source-audit-'));
  try {
    const f = fixture(), snapshotPath = path.join(directory, 'snapshot.json'), inputPath = path.join(directory, 'input.json'), output = path.join(directory, 'report.json');
    await writeFile(snapshotPath, JSON.stringify(f.snapshot), { mode: 0o600 });
    await writeFile(inputPath, JSON.stringify({ snapshotPath, cutoff }), { mode: 0o600 });
    const args = process.env.INFINI_MIGRATION_TEST_BUNDLE
      ? [path.join(process.env.INFINI_MIGRATION_TEST_BUNDLE, 'tools/migration/postgres-server.mjs'), 'audit', inputPath, output]
      : ['tools/migration/postgres-source-audit.mjs', inputPath, output];
    await assert.rejects(execute(process.execPath, args, { env: { PATH: process.env.PATH } }), error => error.code === 1 && !error.stdout.includes(f.password));
    assert.equal((await stat(output)).mode & 0o777, 0o600);
    assert.equal(JSON.parse(await readFile(output, 'utf8')).databaseAccessed, false);
    await assert.rejects(execute(process.execPath, args), error => error.code === 2);
  } finally { await rm(directory, { recursive: true, force: true }); }
});
