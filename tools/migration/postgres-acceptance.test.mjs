import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes, createHash } from 'node:crypto';
import { mkdtemp, mkdir, writeFile, readFile, rm, symlink } from 'node:fs/promises';
import path from 'node:path';
import { tmpdir } from 'node:os';
import { pathToFileURL } from 'node:url';
import { SOURCE_COLLECTIONS } from './postgres-import.mjs';
const testedModule = process.env.INFINI_MIGRATION_TEST_BUNDLE
  ? pathToFileURL(path.join(process.env.INFINI_MIGRATION_TEST_BUNDLE, 'tools/migration/postgres-acceptance.mjs')).href
  : new URL('./postgres-acceptance.mjs', import.meta.url).href;
const { resourcePointers, verifyResourceManifest, runPostgresAcceptance } = await import(testedModule);

const hash = value => createHash('sha256').update(value).digest('hex');
async function fixture(work) {
  const root = await mkdtemp(path.join(tmpdir(), 'infini-acceptance-'));
  try {
    const resources = path.join(root, 'resources'), artifacts = path.join(root, 'artifacts');
    await mkdir(resources, { mode: 0o700 }); await mkdir(artifacts, { mode: 0o700 });
    const media = Buffer.from('synthetic media bytes'), apk = Buffer.from('synthetic APK bytes');
    await writeFile(path.join(resources, 'fixture.mp4'), media); await writeFile(path.join(resources, 'fixture.apk'), apk);
    const snapshot = Object.fromEntries(SOURCE_COLLECTIONS.map(k => [k, []]));
    snapshot.media = [{ id: 1, filename: 'fixture.mp4', url: '/fixture.mp4', sizeBytes: media.length, checksum: hash(media), nestedUnknown: { unchanged: true } }];
    snapshot.appPackages = [{ id: 2, filename: 'fixture.apk', sizeBytes: apk.length, checksum: hash(apk), unknowns: [false, null] }];
    const password = randomBytes(24).toString('hex');
    snapshot.users = [{ id: 7, username: 'rehearsal-admin', role: 'superadmin', passwordDigest: createHash('md5').update(password).digest('hex'), passwordPlain: password, allowedClients: ['editor-web'], coursePackageIds: [7] }];
    snapshot.venues = [{ id: 'rehearsal-venue', name: 'Rehearsal', accountNamespace: 'rehearsal-venue', coursePackageIds: [7], activeCoursePackageId: 7 }];
    snapshot.authSessions = [{ id: 31, userId: 7, accessToken: randomBytes(32).toString('hex'), refreshToken: randomBytes(32).toString('hex'), tokenType: 'Bearer', createTime: '2025-01-01T00:00:00Z', expiresAt: '2099-01-01T00:00:00Z', refreshExpiresAt: '2099-01-15T00:00:00Z' }];
    snapshot.coursePackages = [{ id: 7, name: 'Package', courseIds: [11], unknownPackage: { x: [null, false] } }];
    snapshot.actionTypes = [{ id: 2, name: 'Type', coursePackageIds: [7] }];
    snapshot.lessonTypes = [{ id: 3, name: 'Lesson', coursePackageIds: [7] }];
    snapshot.actions = [{ id: 4, name: 'Action', typeIds: [2], coursePackageIds: [7], media: { url: '/fixture.mp4' } }];
    snapshot.courses = [{ id: 11, name: 'Course', coursePackageId: 7, typeIds: [3], version: 'v1', script: {} }];
    snapshot.templates = [{ id: 13, name: 'Template', typeIds: [3], coursePackageIds: [7], script: {} }];
    snapshot.schedules = [{ id: 17, courseId: 11, coursePackageId: 7, courseName: 'Course', version: 'v1', beginTime: '2025-01-01T00:00:00Z', duration: 30 }];
    snapshot.tvScreens = [{ id: 23, deviceId: 'rehearsal-device', tvScreenID: 'legacy-tv', accountNamespace: 'rehearsal-venue', screenNumber: 1, pairToken: randomBytes(32).toString('hex'), pairUpdatedAt: '2025-01-01T00:00:00Z' }];
    snapshot.playbackSessions = [{ id: 'rehearsal-playback', accountNamespace: 'rehearsal-venue', scheduleId: '17', courseId: 11, duration: 30,
      expectedDurationMs: 1800000, bundleChecksum: '', state: 'ENDED', version: 1, courseName: 'Course', scheduledStartAtMs: 1,
      serverStartAtMs: 1, pausedAccumulatedMs: 0, pausedAtMs: 0, endedAtMs: 2, terminatedAtMs: 0, createdBy: '', createdAtMs: 1,
      updatedAtMs: 2, startDelayMs: 0, createTime: '2025-01-01T00:00:00Z', updateTime: '2025-01-01T00:30:00Z',
      endTime: '2025-01-01T00:30:00Z', lastCommandId: '', metadata: {}, commandLog: [], unknownHistory: { x: null } }];
    const sourceSha256 = hash(JSON.stringify(snapshot));
    const manifest = { schemaVersion: 1, sourceSha256, files: [
      { path: 'fixture.mp4', sizeBytes: media.length, sha256: hash(media), pointers: ['/media/0/filename','/media/0/url','/actions/0/media/url'] },
      { path: 'fixture.apk', sizeBytes: apk.length, sha256: hash(apk), pointers: ['/appPackages/0/filename'] }
    ] };
    await work({ root, resources, artifacts, snapshot, manifest, sourceSha256, password });
  } finally { await rm(root, { recursive: true, force: true }); }
}

test('resource manifest covers every source pointer and rejects missing, changed, traversal and symlink bytes', async () => fixture(async f => {
  assert.deepEqual(resourcePointers(f.snapshot), ['/actions/0/media/url','/appPackages/0/filename','/media/0/filename','/media/0/url']);
  const options = { snapshot: f.snapshot, manifest: f.manifest, root: f.resources };
  assert.equal((await verifyResourceManifest(options)).verified, true);
  const wrongSource = structuredClone(f.snapshot); wrongSource.media[0].checksum = '0'.repeat(64);
  await assert.rejects(verifyResourceManifest({ ...options, snapshot: wrongSource, manifest: { ...f.manifest, sourceSha256: hash(JSON.stringify(wrongSource)) } }), /SOURCE_RESOURCE_CHECKSUM/);
  wrongSource.media[0].checksum = f.snapshot.media[0].checksum; wrongSource.media[0].sizeBytes++;
  await assert.rejects(verifyResourceManifest({ ...options, snapshot: wrongSource, manifest: { ...f.manifest, sourceSha256: hash(JSON.stringify(wrongSource)) } }), /SOURCE_RESOURCE_SIZE/);
  await assert.rejects(verifyResourceManifest({ ...options, manifest: { ...f.manifest, files: f.manifest.files.slice(0,1) } }), /COVERAGE/);
  await assert.rejects(verifyResourceManifest({ ...options, manifest: { ...f.manifest, sourceSha256: '0'.repeat(64) } }), /MANIFEST/);
  await assert.rejects(verifyResourceManifest({ ...options, manifest: { ...f.manifest, files: [{ ...f.manifest.files[0], path: '../escape' }] } }), /PATH/);
  await writeFile(path.join(f.resources, 'fixture.mp4'), 'corrupted');
  await assert.rejects(verifyResourceManifest(options), /HASH/);
  await rm(path.join(f.resources, 'fixture.mp4')); await symlink('/etc/hosts', path.join(f.resources, 'fixture.mp4'));
  await assert.rejects(verifyResourceManifest(options), /SYMLINK/);
}));

test('real PG17 five-owner delivery, real pg_dump/restore, full-row fingerprints, new committed writes and cleanup', async () => fixture(async f => {
  const e = process.env;
  assert.ok(SOURCE_COLLECTIONS.every(collection => f.snapshot[collection].length > 0));
  if (e.INFINI_MIGRATION_TEST_BUNDLE) {
    const inventory = JSON.parse(await readFile(path.join(e.INFINI_MIGRATION_TEST_BUNDLE, 'BUNDLE-MANIFEST.json'), 'utf8'));
    assert.equal(inventory.files.some(file => /(?:\.ts|\.map)$/.test(file.path) || /(?:^|\/)(?:\.git|storage|tsx)(?:\/|$)/.test(file.path)), false);
    assert.equal(JSON.parse(await readFile(path.join(e.INFINI_MIGRATION_TEST_BUNDLE, 'apps/server/migration-runtime.json'), 'utf8')).compiledOnly, true);
  }
  assert.ok(e.INFINI_POSTGRES_HOST, 'Real PostgreSQL acceptance requires explicit env; never skipped');
  assert.equal(e.INFINI_POSTGRES_TEST_ALLOW_CREATE, '1');
  assert.notEqual(e.INFINI_POSTGRES_PASSWORD, undefined);
  const report = await runPostgresAcceptance({ snapshot: f.snapshot, expectedSourceSha256: f.sourceSha256,
    resourceRoot: f.resources, resourceManifest: f.manifest, artifactDirectory: f.artifacts, key: randomBytes(32), keyId: 'acceptance-fixture', allowCreate: true,
    adminConfig: { host: e.INFINI_POSTGRES_HOST, port: Number(e.INFINI_POSTGRES_PORT), user: e.INFINI_POSTGRES_USER, password: e.INFINI_POSTGRES_PASSWORD, database: e.INFINI_POSTGRES_DATABASE || 'postgres' },
    pgDump: e.INFINI_PG_DUMP_PATH || 'pg_dump', pgRestore: e.INFINI_PG_RESTORE_PATH || 'pg_restore' });
  assert.equal(report.execution, 'passed', JSON.stringify(report)); assert.equal(report.cleanup, 'passed');
  assert.equal(report.topology, 'five-databases'); assert.equal(report.migration.distinctDatabases, 5); assert.equal(report.migration.distinctRoles, 5);
  assert.equal(report.backupRestore.acknowledgedBusinessWritesRestored.length, 5);
  assert.equal(report.backupRestore.postRestoreBusinessWritesDurable.length, 5);
  assert.equal(report.backupRestore.consistentCut, true);
  assert.equal(report.productionEligible, false); assert.ok(report.remainingGates.includes('production-source-provenance'));
  assert.equal(JSON.stringify(report).includes(f.password), false);
  for (const archive of report.backupRestore.archives) assert.equal(hash(await readFile(path.join(report.artifactDirectory, archive.path))), archive.sha256);
  for (const resource of f.manifest.files) assert.equal(hash(await readFile(path.join(report.artifactDirectory, report.backupRestore.resourceRestorePath, resource.path))), resource.sha256);
}));

test('real PG17 restore command failure never reports delivery and cleans its partial databases/roles', async () => fixture(async f => {
  const e = process.env;
  assert.ok(e.INFINI_POSTGRES_HOST, 'Real PostgreSQL acceptance requires explicit env; never skipped');
  assert.equal(e.INFINI_POSTGRES_TEST_ALLOW_CREATE, '1');
  const report = await runPostgresAcceptance({ snapshot: f.snapshot, expectedSourceSha256: f.sourceSha256,
    resourceRoot: f.resources, resourceManifest: f.manifest, artifactDirectory: f.artifacts, key: randomBytes(32), keyId: 'failure-fixture', allowCreate: true,
    adminConfig: { host: e.INFINI_POSTGRES_HOST, port: Number(e.INFINI_POSTGRES_PORT), user: e.INFINI_POSTGRES_USER, password: e.INFINI_POSTGRES_PASSWORD, database: e.INFINI_POSTGRES_DATABASE || 'postgres' },
    pgDump: e.INFINI_PG_DUMP_PATH || 'pg_dump',
    // Valid PG17 executable, but not a restore command: fail after creating targets.
    pgRestore: e.INFINI_PG_DUMP_PATH || 'pg_dump' });
  assert.equal(report.execution, 'failed'); assert.equal(report.cleanup, 'passed');
  assert.equal(report.error, 'POSTGRES_BINARY_OPERATION_FAILED');
  assert.equal(report.migration, undefined); assert.equal(report.backupRestore, undefined);
}));

for (const policy of ['terminal-snapshot-v1','terminal-snapshot-v2','terminal-snapshot-v3']) test(`real PG17 reviewed ${policy} mismatch survives five-database delivery and restore without changing source`, async () => fixture(async f => {
  const e = process.env;
  assert.ok(e.INFINI_POSTGRES_HOST); assert.equal(e.INFINI_POSTGRES_TEST_ALLOW_CREATE, '1');
  f.snapshot.courses.push({ ...f.snapshot.courses[0], id: 12, name: 'Replacement schedule course' });
  f.snapshot.coursePackages[0].courseIds.push(12); f.snapshot.schedules[0].courseId = 12;
  const session = f.snapshot.playbackSessions[0], cutoff = Date.parse('2026-01-01T00:00:00Z');
  session.createdAtMs = session.serverStartAtMs = Date.parse(session.createTime);
  session.endedAtMs = session.updatedAtMs = Date.parse(session.endTime);
  if (policy === 'terminal-snapshot-v2') {
    session.state = 'TERMINATED'; session.terminatedAtMs = session.endedAtMs; session.endedAtMs = 0;
    session.startDelayMs = 6000; session.serverStartAtMs = session.terminatedAtMs + 5000;
    session.endTime = new Date(session.terminatedAtMs + 7).toISOString();
    session.updateTime = new Date(session.terminatedAtMs + 14).toISOString();
  }
  if (policy === 'terminal-snapshot-v3') {
    const created = session.createdAtMs;
    session.startDelayMs = 6000; session.serverStartAtMs = created + 8000;
    session.endedAtMs = session.serverStartAtMs + session.expectedDurationMs + 37;
    session.endTime = new Date(session.endedAtMs + 7).toISOString();
    session.updatedAtMs = session.endedAtMs + 17003;
    session.updateTime = new Date(session.updatedAtMs + 14).toISOString();
    session.version = 3; session.lastCommandId = 'fixture-followup';
    session.commandLog = [
      { commandId: 'fixture-preview', action: 'preview', state: 'PREVIEW', version: 1, resultVersion: 1, createdAt: new Date(created + 7).toISOString() },
      { commandId: 'fixture-start', action: 'start', state: 'RUNNING', version: 2, resultVersion: 2, createdAt: new Date(created + 2014).toISOString() },
      { commandId: 'fixture-followup', action: 'terminate', state: 'ENDED', version: 3, resultVersion: 3, createdAt: new Date(session.updatedAtMs + 7).toISOString() }
    ];
  }
  const sourceSha256 = hash(JSON.stringify(f.snapshot)), original = JSON.stringify(f.snapshot);
  const exceptionManifest = { schemaVersion: 1, purpose: 'offline-rehearsal', snapshotSha256: sourceSha256, cutoff: new Date(cutoff).toISOString(), approvals: [{
    kind: 'mismatch.playbackSessions.courseId', sourceId: session.id, sourceRecordSha256: hash(JSON.stringify(session)),
    sessionCourseId: 11, scheduleId: session.scheduleId, scheduleCourseId: 12,
    approvedBy: 'synthetic-test-reviewer', reason: 'Synthetic fixture only; preserve old terminal snapshot'
  }] };
  const report = await runPostgresAcceptance({ snapshot: f.snapshot, expectedSourceSha256: sourceSha256, cutoff,
    historyPolicy: policy, exceptionManifest, resourceRoot: f.resources,
    resourceManifest: { ...f.manifest, sourceSha256 }, artifactDirectory: f.artifacts, key: randomBytes(32), keyId: 'history-fixture', allowCreate: true,
    adminConfig: { host: e.INFINI_POSTGRES_HOST, port: Number(e.INFINI_POSTGRES_PORT), user: e.INFINI_POSTGRES_USER, password: e.INFINI_POSTGRES_PASSWORD, database: e.INFINI_POSTGRES_DATABASE || 'postgres' },
    pgDump: e.INFINI_PG_DUMP_PATH || 'pg_dump', pgRestore: e.INFINI_PG_RESTORE_PATH || 'pg_restore' });
  assert.equal(report.execution, 'passed', JSON.stringify(report)); assert.equal(report.cleanup, 'passed');
  assert.equal(report.migration.historyPolicy, policy); assert.equal(report.migration.historyArchivedRecords, 1);
  assert.equal(report.backupRestore.fieldReadback, true); assert.equal(JSON.stringify(f.snapshot), original);
}));
