import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'node:crypto';
import { mkdtemp, readFile, stat, chmod, symlink, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { realpath } from 'node:fs/promises';
import path from 'node:path';
import { createRequire } from 'node:module';
import { SOURCE_COLLECTIONS } from './postgres-import.mjs';
import { executePersistentImport } from './postgres-persist.mjs';

const sha = value => createHash('sha256').update(JSON.stringify(value)).digest('hex');
const empty = () => Object.fromEntries(SOURCE_COLLECTIONS.map(name => [name, []]));
async function fixture(t) {
  const artifactDirectory = await mkdtemp(path.join(await realpath(tmpdir()), 'infini-persist-unit-'));
  t.after(() => rm(artifactDirectory, { recursive: true, force: true }));
  const snapshot = empty();
  return { snapshot, expectedSourceSha256: sha(snapshot), database: `infini_import_${randomBytes(12).toString('hex')}`,
    admin: { host: '127.0.0.1', port: 5432, user: 'test-admin', password: '', database: 'postgres' },
    artifactDirectory, key: randomBytes(32), keyId: 'synthetic-unit', allowCreate: true, cutoff: Date.parse('2026-01-01') };
}

function harness(options, { failAt, collision, privilege = false } = {}) {
  const calls = [], clients = [];
  const dependencies = {
    createClient(config) {
      const client = { config, ended: false,
        async connect() { calls.push('connect'); },
        async end() { this.ended = true; },
        async query(sql, values) {
          calls.push(sql);
          if (/^CREATE (ROLE|DATABASE)/.test(sql)) {
            const credentials = JSON.parse(await readFile(path.join(options.artifactDirectory, 'credentials.json')));
            const receipt = JSON.parse(await readFile(path.join(options.artifactDirectory, 'receipt.json')));
            assert.equal(credentials.connection.database, options.database);
            assert.equal(receipt.database, options.database);
            assert.equal((await stat(options.artifactDirectory)).mode & 0o777, 0o700);
            for (const name of ['credentials.json', 'receipt.json']) assert.equal((await stat(path.join(options.artifactDirectory, name))).mode & 0o777, 0o600);
          }
          if (failAt && sql.startsWith(failAt)) throw new Error('SECRET database detail');
          if (sql.startsWith('SHOW server_version_num')) return { rows: [{ server_version_num: '170006' }] };
          if (sql.startsWith('SELECT oid FROM pg_database')) return { rows: collision === 'database' ? [{ oid: 11 }] : [] };
          if (sql.startsWith('SELECT oid FROM pg_roles')) return { rows: collision === 'role' ? [{ oid: 12 }] : [] };
          if (sql.includes('AS owns_database')) return { rows: [{ database: config.database, username: config.user,
            rolsuper: privilege, rolcreatedb: false, rolcreaterole: false, rolreplication: false, rolbypassrls: false, owns_database: true }] };
          return { rows: [], rowCount: 0 };
        }
      }; clients.push(client); return client;
    },
    async initializeTargetSchemas(client, targets, flags) {
      calls.push('initialize'); assert.equal(flags.confirmCreate, true); assert.equal(Object.keys(targets).length, 5);
      assert.notEqual(client.config.user, options.admin.user);
    },
    async importSnapshot(input) {
      calls.push('import'); assert.equal(input.expectedSourceSha256, options.expectedSourceSha256); assert.equal(input.mode, 'empty-only');
      if (failAt === 'import') throw new Error('SECRET source row');
      return { committed: true, state: 'committed' };
    },
    async backfillImportedReferences(input) {
      calls.push('backfill'); assert.equal(input.confirmOffline, true);
      if (failAt === 'backfill') throw new Error('SECRET binding');
      return { state: 'verified' };
    },
    async verifyImportedSnapshot(input) {
      calls.push('verify'); assert.notEqual(input.client, clients.find(c => c.config.user !== options.admin.user));
      if (failAt === 'verify') throw new Error('SECRET source row');
      return { verified: true, fullFieldReadback: true };
    }
  };
  return { dependencies, calls, clients };
}

test('validation rejects unsafe inputs before connecting or creating artifacts', async t => {
  const options = await fixture(t);
  const invalid = [
    { allowCreate: false }, { database: 'postgres' }, { database: 'infini_import_short' }, { database: 'infini_import_x;DROP' },
    { expectedSourceSha256: '0'.repeat(64) }, { key: Buffer.alloc(31) }, { keyId: '' },
    { admin: { ...options.admin, host: 'db.example.com' } }, { admin: { ...options.admin, database: 'production' } },
    { admin: { ...options.admin, port: 0 } }, { admin: { ...options.admin, connectionString: 'postgres://remote' } },
    { admin: { ...options.admin, password: undefined } }, { cutoff: undefined }
  ];
  for (const override of invalid) await assert.rejects(executePersistentImport({ ...options, ...override }, {
    createClient() { assert.fail('must not connect'); }
  }));
  await assert.rejects(readFile(path.join(options.artifactDirectory, 'credentials.json')), { code: 'ENOENT' });
});

test('unsafe artifact permissions and symlinks fail closed without chmod', async t => {
  const options = await fixture(t);
  await chmod(options.artifactDirectory, 0o755);
  await assert.rejects(executePersistentImport(options), /PRIVATE_ARTIFACT_DIRECTORY_REQUIRED/);
  assert.equal((await stat(options.artifactDirectory)).mode & 0o777, 0o755);
  await chmod(options.artifactDirectory, 0o700);
  const link = path.join(options.artifactDirectory, 'link');
  await symlink(options.artifactDirectory, link);
  await assert.rejects(executePersistentImport({ ...options, artifactDirectory: link }), /SYMLINK_FORBIDDEN/);
});

test('successful stage persists credentials before DDL, uses restricted owner and fresh readback; never drops', async t => {
  const options = await fixture(t), h = harness(options);
  const result = await executePersistentImport(options, h.dependencies);
  assert.equal(result.state, 'succeeded'); assert.equal(result.delivery, 'persistent-five-schema-stage');
  assert.equal(result.productionEligible, false); assert.equal(result.runtimeReady, false); assert.equal(result.autoCutover, false);
  assert.deepEqual(h.calls.filter(c => ['initialize', 'import', 'backfill', 'verify'].includes(c)), ['initialize', 'import', 'backfill', 'verify']);
  assert.ok(h.calls.some(c => /CREATE ROLE.*NOLOGIN.*NOSUPERUSER.*NOCREATEDB.*NOCREATEROLE.*NOREPLICATION.*NOBYPASSRLS/.test(c)));
  assert.ok(h.calls.some(c => /CREATE DATABASE.*TEMPLATE template0.*ALLOW_CONNECTIONS false/.test(c)));
  assert.ok(h.calls.some(c => /REVOKE ALL ON DATABASE/.test(c)));
  assert.ok(!h.calls.some(c => /\bDROP\b/.test(c))); assert.ok(h.clients.every(c => c.ended));
  const credentials = JSON.parse(await readFile(result.credentialsPath));
  assert.equal(credentials.keyBase64, options.key.toString('base64'));
  assert.match(credentials.connection.password, /^[a-f0-9]{64}$/);
  assert.ok(!JSON.stringify(result).includes(credentials.connection.password));
  assert.ok(!JSON.stringify(result).includes(credentials.keyBase64));
  assert.equal(JSON.parse(await readFile(result.receiptPath)).state, 'succeeded');
  await assert.rejects(executePersistentImport(options, h.dependencies), /ARTIFACT_ALREADY_USED/);
  assert.equal(h.calls.filter(c => c.startsWith('CREATE DATABASE')).length, 1);
});

for (const collision of ['database', 'role']) test(`existing ${collision} is never modified`, async t => {
  const options = await fixture(t), h = harness(options, { collision });
  await assert.rejects(executePersistentImport(options, h.dependencies), /TARGET_ALREADY_EXISTS/);
  assert.ok(!h.calls.some(c => /^(CREATE|ALTER|REVOKE|GRANT|DROP)/.test(c)));
  assert.equal(JSON.parse(await readFile(path.join(options.artifactDirectory, 'receipt.json'))).state, 'failed');
});

for (const failAt of ['CREATE ROLE', 'CREATE DATABASE', 'import', 'backfill', 'verify']) test(`failure at ${failAt} retains target and sanitized recovery record without retry`, async t => {
  const options = await fixture(t), h = harness(options, { failAt });
  await assert.rejects(executePersistentImport(options, h.dependencies), error => {
    assert.ok(!error.message.includes('SECRET')); assert.equal(error.receiptPath, path.join(options.artifactDirectory, 'receipt.json')); return true;
  });
  const receipt = JSON.parse(await readFile(path.join(options.artifactDirectory, 'receipt.json')));
  assert.equal(receipt.state, 'failed'); assert.equal(receipt.automaticCleanup, false); assert.equal(receipt.automaticRetry, false);
  assert.ok(!JSON.stringify(receipt).includes('SECRET')); assert.ok(!h.calls.some(c => /\bDROP\b/.test(c)));
  assert.ok(h.clients.every(c => c.ended));
  if (failAt === 'CREATE DATABASE') assert.equal(receipt.databaseCreation, 'attempting');
  if (['backfill', 'verify'].includes(failAt)) assert.equal(receipt.sourceImportCommitted, true);
});

test('unexpected target-owner privilege stops before schema initialization', async t => {
  const options = await fixture(t), h = harness(options, { privilege: true });
  await assert.rejects(executePersistentImport(options, h.dependencies), /TARGET_OWNER_CHECK_FAILED/);
  assert.ok(!h.calls.includes('initialize'));
});

test('real PG17 optional: retain a new private stage and verify it after executor disconnects', {
  skip: process.env.INFINI_POSTGRES_PERSIST_TEST_ALLOW_CREATE !== '1' && process.env.INFINI_POSTGRES_TEST_ALLOW_CREATE !== '1'
}, async () => {
  const e = process.env;
  assert.ok(e.INFINI_POSTGRES_PERSIST_TEST_ARTIFACT_ROOT, 'Explicit private artifact root required; retained database is NOT cleaned up');
  // macOS temporary roots include /var -> /private/var; production paths must be canonical.
  const artifactDirectory = await mkdtemp(path.join(await realpath(e.INFINI_POSTGRES_PERSIST_TEST_ARTIFACT_ROOT), 'persist-'));
  await chmod(artifactDirectory, 0o700);
  const snapshot = empty();
  snapshot.coursePackages = [{ id: 7, name: 'Persistent synthetic package', courseIds: [], extra: { retained: true } }];
  const options = { snapshot, expectedSourceSha256: sha(snapshot), database: `infini_import_test_${randomBytes(12).toString('hex')}`,
    admin: { host: e.INFINI_POSTGRES_HOST, port: Number(e.INFINI_POSTGRES_PORT), user: e.INFINI_POSTGRES_USER,
      password: e.INFINI_POSTGRES_PASSWORD, database: 'postgres' }, artifactDirectory, key: randomBytes(32), keyId: 'persistent-synthetic-test',
    allowCreate: true, cutoff: Date.parse('2026-01-01') };
  const result = await executePersistentImport(options);
  const credentials = JSON.parse(await readFile(result.credentialsPath));
  const require = createRequire(new URL('../../apps/server/package.json', import.meta.url));
  const client = new (require('pg').Client)({ ...credentials.connection, connectionTimeoutMillis: 5000 });
  try {
    await client.connect();
    assert.equal((await client.query('SELECT count(*) FROM import_course.course_packages')).rows[0].count, '1');
    assert.equal((await client.query(`SELECT EXISTS (SELECT 1 FROM pg_database d,
      LATERAL aclexplode(COALESCE(d.datacl,acldefault('d',d.datdba))) a
      WHERE d.datname=current_database() AND a.grantee=0 AND a.privilege_type='CONNECT') AS allowed`)).rows[0].allowed, false);
  } finally { await client.end(); }
  process.stdout.write(`Retained synthetic stage receipt: ${result.receiptPath}\n`);
});
