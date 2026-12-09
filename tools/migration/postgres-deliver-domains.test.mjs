import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'node:crypto';
import { mkdtemp, realpath, readFile, stat, chmod, symlink, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { OWNERS, SOURCE_COLLECTIONS, verifyOwnerSnapshot } from './postgres-import.mjs';
import { executeDomainDelivery } from './postgres-deliver-domains.mjs';

const hash = value => createHash('sha256').update(JSON.stringify(value)).digest('hex');
async function fixture(t) {
  const artifactDirectory = await mkdtemp(path.join(await realpath(tmpdir()), 'infini-delivery-unit-'));
  t.after(() => rm(artifactDirectory, { recursive: true, force: true }));
  const snapshot = Object.fromEntries(SOURCE_COLLECTIONS.map(c => [c, []]));
  const admin = { host: '127.0.0.1', port: 5432, user: 'test-admin', password: 'synthetic-admin', database: 'postgres' };
  return { artifactDirectory, snapshot, expectedSourceSha256: hash(snapshot), admin,
    source: { ...admin, user: 'stage-reader', database: `infini_import_${randomBytes(12).toString('hex')}` },
    targets: Object.fromEntries(OWNERS.map(o => [o, `import_${o}`])), key: randomBytes(32), keyId: 'synthetic',
    cutoff: Date.parse('2026-01-01'), allowCreate: true };
}
function harness(input, { failAt, collision, badReceipt = false, privilege = false, badVerify = false, version = '170006' } = {}) {
  const sql = [], commands = [], clients = [], verified = [], events = [];
  const dependencies = {
    createClient(config) {
      const client = { config, ended: false,
        async connect() { events.push(`connect:${config.database}`); },
        async end() { this.ended = true; },
        async query(text, values) {
          sql.push({ config, text, values }); events.push(text);
          if (config.database === input.source.database) {
            assert.equal(config.options, '-c default_transaction_read_only=on');
            assert.match(text, /^(SHOW|SELECT|BEGIN.*READ ONLY|COMMIT)/);
          }
          if (/^CREATE (ROLE|DATABASE)/.test(text)) {
            const credentials = JSON.parse(await readFile(path.join(input.artifactDirectory, 'credentials.json')));
            assert.equal(Object.keys(credentials.runtime).length, 5);
            assert.equal(credentials.keyBase64, input.key.toString('base64'));
            for (const file of ['credentials.json', 'receipt.json']) {
              assert.equal((await stat(path.join(input.artifactDirectory, file))).mode & 0o777, 0o600);
            }
          }
          if (failAt && text.startsWith(failAt)) throw new Error('SECRET driver details');
          if (text === 'SHOW server_version_num') return { rows: [{ server_version_num: version }] };
          if (text.startsWith('SELECT oid FROM pg_database')) return { rows: collision === 'database' ? [{}] : [] };
          if (text.startsWith('SELECT oid FROM pg_roles')) return { rows: collision === 'role' ? [{}] : [] };
          if (text.includes('.migration_receipt')) return { rows: [{ source_sha256: badReceipt ? 'bad' : input.expectedSourceSha256,
            report: { committed: true, history: { evidenceSha256: hash([]) } } }] };
          if (text.includes('pg_export_snapshot')) return { rows: [{ id: '00000003-0000001A-1' }] };
          if (text.includes('AS owner_member')) return { rows: [{ database: config.database, username: config.user,
            rolsuper: false, rolcreatedb: false, rolcreaterole: false, rolreplication: false, rolbypassrls: false,
            owner_member: privilege, can_create: false, schema_create: false }] };
          return { rows: [] };
        }
      }; clients.push(client); return client;
    },
    async pgCommand(binary, config, args, flags) {
      commands.push({ binary, config, args, flags }); events.push(args.includes('--snapshot') ? 'dump' : 'binary');
      if (args.includes('--version')) return { stdout: 'pg_dump (PostgreSQL) 17.6' };
      if (args.includes('--snapshot')) {
        assert.equal(flags.readOnly, true); assert.equal(config.database, input.source.database);
        assert.equal((await stat(args[args.indexOf('--file') + 1])).mode & 0o777, 0o600);
      } else {
        assert.notEqual(config.database, input.source.database);
        assert.ok(args.includes('--single-transaction')); assert.ok(args.includes('--role'));
      }
      if (failAt === 'dump' && args.includes('--snapshot') || failAt === 'restore' && args.includes('--role')) throw new Error('SECRET subprocess stderr');
      return { stdout: '' };
    },
    async verifyOwnerSnapshot(args) {
      verified.push(args.owner);
      assert.equal(args.client.config.options, '', 'target verifier must allow SELECT FOR SHARE');
      assert.match(args.client.config.user, /^infini_run_/);
      assert.deepEqual(args.snapshot, input.snapshot);
      assert.deepEqual(Buffer.from(args.key), input.key);
      if (failAt === 'verify') throw new Error('SECRET row value');
      return { owner: args.owner, sourceSha256: input.expectedSourceSha256, fullFieldReadback: !badVerify };
    }
  };
  return { dependencies, sql, commands, clients, verified, events };
}

test('five permanent databases: durable private credentials, read-only consistent dumps, NOLOGIN owners and runtime readback', async t => {
  const input = await fixture(t), h = harness(input);
  const result = await executeDomainDelivery(input, h.dependencies);
  assert.equal(result.state, 'succeeded'); assert.equal(result.runtimeReady, false); assert.equal(result.autoCutover, false);
  assert.equal(result.productionEligible, false); assert.deepEqual(h.verified, [...OWNERS]);
  assert.equal(new Set(Object.values(result.domains).map(d => d.database)).size, 5);
  assert.equal(new Set(Object.values(result.domains).map(d => d.runtimeUser)).size, 5);
  const statements = h.sql.map(c => c.text);
  assert.equal(statements.filter(s => /^CREATE ROLE.*NOLOGIN/.test(s)).length, 5);
  assert.equal(statements.filter(s => /^CREATE DATABASE.*ALLOW_CONNECTIONS false/.test(s)).length, 5);
  assert.equal(statements.filter(s => /^GRANT SELECT, INSERT, UPDATE, DELETE/.test(s)).length, 5);
  assert.equal(statements.filter(s => /^GRANT USAGE, SELECT ON ALL SEQUENCES/.test(s)).length, 5);
  assert.equal(statements.filter(s => /^ALTER SCHEMA "import_.*RENAME TO public/.test(s)).length, 5);
  assert.ok(!statements.some(s => /\bDROP\b|GRANT ALL|WITH GRANT OPTION/.test(s)));
  const dumps = h.commands.filter(c => c.args.includes('--snapshot'));
  assert.equal(dumps.length, 5);
  assert.equal(new Set(dumps.map(c => c.args[c.args.indexOf('--snapshot') + 1])).size, 1);
  assert.ok(h.events.lastIndexOf('dump') < h.events.indexOf('COMMIT'));
  assert.ok(h.events.indexOf('COMMIT') < h.events.findIndex(e => e.startsWith('CREATE ROLE')));
  assert.ok(h.clients.every(c => c.ended));
  const credentials = JSON.parse(await readFile(result.credentialsPath));
  const receipt = JSON.parse(await readFile(result.receiptPath));
  assert.equal(receipt.fullFieldReadback, true); assert.equal(receipt.automaticCleanup, false);
  for (const config of Object.values(credentials.runtime)) {
    assert.match(config.password, /^[a-f0-9]{64}$/);
    assert.ok(!JSON.stringify(receipt).includes(config.password)); assert.ok(!JSON.stringify(result).includes(config.password));
  }
  assert.ok(!JSON.stringify(receipt).includes(credentials.keyBase64));
  await assert.rejects(executeDomainDelivery(input, h.dependencies), /ARTIFACT_ALREADY_USED/);
});

test('invalid inputs are rejected before connecting or artifact creation', async t => {
  const input = await fixture(t);
  for (const override of [{ allowCreate: false }, { source: { ...input.source, database: 'production' } },
    { admin: { ...input.admin, host: 'remote.example' } }, { source: { ...input.source, connectionString: 'postgres://remote' } },
    { targets: { ...input.targets, asset: 'public' } }, { key: Buffer.alloc(31) }, { keyId: '' },
    { cutoff: undefined }, { expectedSourceSha256: '0'.repeat(64) }]) {
    await assert.rejects(executeDomainDelivery({ ...input, ...override }, { createClient() { assert.fail('no connections'); } }));
  }
  await assert.rejects(readFile(path.join(input.artifactDirectory, 'credentials.json')), { code: 'ENOENT' });
});

test('unsafe permissions and symlinks fail closed without fixing existing paths', async t => {
  const input = await fixture(t);
  await chmod(input.artifactDirectory, 0o755);
  await assert.rejects(executeDomainDelivery(input), /PRIVATE_ARTIFACT_DIRECTORY_REQUIRED/);
  assert.equal((await stat(input.artifactDirectory)).mode & 0o777, 0o755);
  await chmod(input.artifactDirectory, 0o700);
  const link = path.join(input.artifactDirectory, 'link'); await symlink(input.artifactDirectory, link);
  await assert.rejects(executeDomainDelivery({ ...input, artifactDirectory: link }), /SYMLINK_FORBIDDEN/);
});

for (const collision of ['database', 'role']) test(`existing ${collision} prevents any DDL`, async t => {
  const input = await fixture(t), h = harness(input, { collision });
  await assert.rejects(executeDomainDelivery(input, h.dependencies), /TARGET_ALREADY_EXISTS/);
  assert.ok(!h.sql.some(c => /^(CREATE|ALTER|REVOKE|GRANT|DROP)/.test(c.text)));
});

for (const failAt of ['dump', 'CREATE ROLE', 'CREATE DATABASE', 'restore', 'verify']) {
  test(`${failAt} failure retains sanitized receipt, credentials and new targets without cleanup or retry`, async t => {
    const input = await fixture(t), h = harness(input, { failAt });
    await assert.rejects(executeDomainDelivery(input, h.dependencies), error => {
      assert.ok(!error.message.includes('SECRET')); assert.equal(error.receiptPath, path.join(input.artifactDirectory, 'receipt.json')); return true;
    });
    const receipt = JSON.parse(await readFile(path.join(input.artifactDirectory, 'receipt.json')));
    assert.equal(receipt.state, 'failed'); assert.equal(receipt.automaticRetry, false); assert.equal(receipt.automaticCleanup, false);
    assert.ok(!JSON.stringify(receipt).includes('SECRET')); assert.ok(!h.sql.some(c => /\bDROP\b/.test(c.text)));
    assert.ok(h.clients.every(c => c.ended));
    if (failAt === 'CREATE DATABASE') assert.equal(receipt.domains.platform.databaseCreation, 'attempting');
    if (failAt === 'restore' || failAt === 'verify') assert.equal(receipt.domains.platform.databaseCreation, 'created');
    await stat(path.join(input.artifactDirectory, 'credentials.json'));
  });
}

for (const [scenario, code] of [['badReceipt', 'SOURCE_RECEIPT_MISMATCH'], ['privilege', 'RUNTIME_PRIVILEGE_CHECK_FAILED'],
  ['badVerify', 'OWNER_READBACK_NOT_VERIFIED'], ['version', 'POSTGRES_17_REQUIRED']]) {
  test(`${scenario} fails closed`, async t => {
    const input = await fixture(t), h = harness(input, { [scenario]: scenario === 'version' ? '160000' : true });
    await assert.rejects(executeDomainDelivery(input, h.dependencies), new RegExp(code));
    if (scenario === 'badReceipt' || scenario === 'version') assert.ok(!h.sql.some(c => c.text.startsWith('CREATE')));
  });
}

test('later domain failure retains previously verified databases and pending domain states', async t => {
  const input = await fixture(t), h = harness(input);
  const verify = h.dependencies.verifyOwnerSnapshot;
  h.dependencies.verifyOwnerSnapshot = async args => {
    if (args.owner === 'course') throw new Error('SECRET later domain');
    return verify(args);
  };
  await assert.rejects(executeDomainDelivery(input, h.dependencies), /DELIVERY_VERIFY_COURSE_FAILED/);
  const receipt = JSON.parse(await readFile(path.join(input.artifactDirectory, 'receipt.json')));
  assert.equal(receipt.domains.platform.fullFieldReadback, true);
  assert.equal(receipt.domains.course.databaseCreation, 'created');
  assert.equal(receipt.domains.course.fullFieldReadback, false);
  assert.equal(receipt.domains.coach.databaseCreation, 'not-attempted');
  assert.ok(!h.sql.some(c => /\bDROP\b/.test(c.text)));
});

test('concurrent delivery cannot reuse a private artifact directory', async t => {
  const input = await fixture(t), h = harness(input);
  const results = await Promise.allSettled([
    executeDomainDelivery(input, h.dependencies), executeDomainDelivery(input, h.dependencies)
  ]);
  assert.equal(results.filter(r => r.status === 'fulfilled').length, 1);
  assert.match(results.find(r => r.status === 'rejected').reason.message, /ARTIFACT_(ALREADY_USED|LOCK_FAILED)/);
  assert.equal(h.sql.filter(c => /^CREATE DATABASE/.test(c.text)).length, 5);
});

function syntheticSnapshot() {
  const snapshot = Object.fromEntries(SOURCE_COLLECTIONS.map(c => [c, []]));
  const password = randomBytes(24).toString('hex');
  snapshot.users = [{ id: 19, username: 'synthetic-admin', role: 'superadmin', venueId: 'synthetic-venue',
    passwordDigest: createHash('md5').update(password).digest('hex'), passwordPlain: password,
    allowedClients: ['course-web'], coursePackageIds: [7], extra: { preserved: [null, false, ''] } }];
  snapshot.venues = [{ id: 'synthetic-venue', name: 'Synthetic', accountNamespace: 'synthetic',
    coursePackageIds: [7], activeCoursePackageId: 7, extra: { nested: true } }];
  snapshot.authSessions = [{ id: 31, userId: 19, client: 'course-web', accessToken: randomBytes(32).toString('hex'),
    refreshToken: randomBytes(32).toString('hex'), tokenType: 'Bearer', createTime: '2025-01-01T00:00:00Z',
    expiresAt: '2099-01-01T00:00:00Z', refreshExpiresAt: '2099-01-15T00:00:00Z' }];
  snapshot.coursePackages = [{ id: 7, name: 'Package', courseIds: [11], extra: { x: [null, false] } }];
  snapshot.actionTypes = [{ id: 2, name: 'Type', coursePackageIds: [7] }];
  snapshot.lessonTypes = [{ id: 3, name: 'Lesson', coursePackageIds: [7] }];
  snapshot.actions = [{ id: 4, name: 'Action', typeIds: [2], coursePackageIds: [7], media: { url: '/synthetic.mp4' } }];
  snapshot.courses = [{ id: 11, name: 'Course', coursePackageId: 7, typeIds: [3], version: 'v1', script: {} }];
  snapshot.templates = [{ id: 13, name: 'Template', typeIds: [3], coursePackageIds: [7], script: {} }];
  snapshot.schedules = [{ id: 17, courseId: 11, coursePackageId: 7, courseName: 'Course', version: 'v1', beginTime: '2025-01-01T00:00:00Z', duration: 30 }];
  snapshot.tvScreens = [{ id: 23, deviceId: 'synthetic-device', tvScreenID: 'synthetic-tv', accountNamespace: 'synthetic',
    screenNumber: 1, pairToken: randomBytes(32).toString('hex'), pairUpdatedAt: '2025-01-01T00:00:00Z' }];
  snapshot.playbackSessions = [{ id: 'synthetic-playback', accountNamespace: 'synthetic', scheduleId: '17', courseId: 11,
    duration: 30, expectedDurationMs: 1800000, bundleChecksum: '', state: 'ENDED', version: 1, courseName: 'Course',
    scheduledStartAtMs: 1, serverStartAtMs: 1, pausedAccumulatedMs: 0, pausedAtMs: 0, endedAtMs: 2, terminatedAtMs: 0,
    createdBy: '', createdAtMs: 1, updatedAtMs: 2, startDelayMs: 0, createTime: '2025-01-01T00:00:00Z',
    updateTime: '2025-01-01T00:30:00Z', endTime: '2025-01-01T00:30:00Z', lastCommandId: '', metadata: {}, commandLog: [], extra: [null, false] }];
  snapshot.media = [{ id: 29, filename: 'synthetic.mp4', url: '/synthetic.mp4', sizeBytes: 123, extra: null }];
  snapshot.appPackages = [{ id: 37, filename: 'synthetic.apk', version: '1', platform: 'android', extra: [false, null] }];
  return snapshot;
}

function integrationSettings(env) {
  const standard = env.INFINI_POSTGRES_TEST_ALLOW_CREATE === '1';
  const admin = standard
    ? { host: env.INFINI_POSTGRES_HOST, port: Number(env.INFINI_POSTGRES_PORT), user: env.INFINI_POSTGRES_USER,
      password: env.INFINI_POSTGRES_PASSWORD, database: 'postgres' }
    : { host: env.INFINI_DOMAIN_PG_TEST_SOCKET, port: 55437, user: 'postgres', password: '', database: 'postgres' };
  assert.ok(standard || env.INFINI_DOMAIN_PG_TEST_ALLOW_CREATE === '1', 'Explicit isolated test creation permission required');
  assert.ok(typeof admin.host === 'string' && (['127.0.0.1', '::1'].includes(admin.host)
    || path.isAbsolute(admin.host) && path.normalize(admin.host) === admin.host && !admin.host.includes('\0')), 'Explicit local test host required');
  assert.ok(Number.isInteger(admin.port) && admin.port > 0 && admin.port <= 65535, 'Explicit test port required');
  assert.ok(typeof admin.user === 'string' && admin.user.trim() && !admin.user.includes('\0'), 'Explicit test user required');
  assert.equal(typeof admin.password, 'string', 'Explicit test password required (empty allowed)');
  return { admin, dataDirectory: standard ? undefined : env.INFINI_DOMAIN_PG_TEST_DATA,
    artifactRoot: env.INFINI_DOMAIN_PG_TEST_ARTIFACT_ROOT || env.INFINI_POSTGRES_PERSIST_TEST_ARTIFACT_ROOT || tmpdir(),
    pgDump: env.INFINI_PG_DUMP_PATH || 'pg_dump', pgRestore: env.INFINI_PG_RESTORE_PATH || 'pg_restore' };
}

test('real PG settings accept standard gate variables without domain-specific setup', () => {
  const env = { INFINI_POSTGRES_TEST_ALLOW_CREATE: '1', INFINI_POSTGRES_HOST: '127.0.0.1',
    INFINI_POSTGRES_PORT: '55437', INFINI_POSTGRES_USER: 'test-admin', INFINI_POSTGRES_PASSWORD: '' };
  const settings = integrationSettings(env);
  assert.deepEqual(settings.admin, { host: '127.0.0.1', port: 55437, user: 'test-admin', password: '', database: 'postgres' });
  assert.equal(settings.artifactRoot, tmpdir()); assert.equal(settings.pgDump, 'pg_dump'); assert.equal(settings.pgRestore, 'pg_restore');
  assert.equal(integrationSettings({ ...env, INFINI_PG_DUMP_PATH: '/test/pg_dump' }).pgDump, '/test/pg_dump');
  for (const overrides of [{ INFINI_POSTGRES_HOST: 'production.example' }, { INFINI_POSTGRES_PORT: undefined },
    { INFINI_POSTGRES_USER: '' }, { INFINI_POSTGRES_PASSWORD: undefined }, { INFINI_POSTGRES_TEST_ALLOW_CREATE: '0' }]) {
    assert.throws(() => integrationSettings({ ...env, ...overrides }));
  }
});

// Explicit opt-in only. No production inputs, source files, DROP, or shutdown.
test('real PG17: synthetic persistent stage -> five NOLOGIN-owned public databases', {
  skip: process.env.INFINI_DOMAIN_PG_TEST_ALLOW_CREATE !== '1' && process.env.INFINI_POSTGRES_TEST_ALLOW_CREATE !== '1', timeout: 180000
}, async t => {
  const settings = integrationSettings(process.env);
  const { Client } = createRequire(new URL('../../apps/server/package.json', import.meta.url))('pg');
  const { executePersistentImport } = await import('./postgres-persist.mjs');
  const { admin } = settings;
  const clients = [];
  const connect = async config => {
    const client = new Client({ ...config, options: '', ssl: false, connectionTimeoutMillis: 5000 });
    clients.push(client); await client.connect(); return client;
  };
  const quote = name => '"' + name.replaceAll('"', '""') + '"';
  const fingerprint = async client => {
    const schemas = (await client.query("SELECT nspname,nspowner::text,nspacl::text FROM pg_namespace WHERE nspname LIKE 'import_%' ORDER BY nspname")).rows;
    const relations = (await client.query(`SELECT n.nspname,c.relname,c.relkind,c.relowner::text,c.relacl::text
      FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
      WHERE n.nspname LIKE 'import_%' AND c.relkind IN ('r','S') ORDER BY n.nspname,c.relname`)).rows;
    const data = [];
    for (const r of relations) data.push((await client.query(`SELECT * FROM ${quote(r.nspname)}.${quote(r.relname)}`)).rows.map(row => JSON.stringify(row)).sort());
    return hash({ schemas, relations, data });
  };
  try {
    const control = await connect(admin);
    if (settings.dataDirectory) assert.equal((await control.query('SHOW data_directory')).rows[0].data_directory, await realpath(settings.dataDirectory));
    // Outside the gate's disposable report tree; recovery material is never cleaned.
    const root = await mkdtemp(path.join(await realpath(settings.artifactRoot), 'domain-pg-'));
    await chmod(root, 0o700);
    const stageDirectory = await mkdtemp(path.join(root, 'domain-stage-'));
    const artifactDirectory = await mkdtemp(path.join(root, 'domain-delivery-'));
    await chmod(stageDirectory, 0o700); await chmod(artifactDirectory, 0o700);
    t.diagnostic(`Retained stage: ${stageDirectory}; delivery: ${artifactDirectory}`);
    const snapshot = syntheticSnapshot(), key = randomBytes(32), keyId = 'synthetic-domain-pg17';
    const common = { snapshot, key, keyId, expectedSourceSha256: hash(snapshot), cutoff: Date.parse('2026-01-01'), allowCreate: true, admin };
    const stage = await executePersistentImport({ ...common, database: `infini_import_test_${randomBytes(12).toString('hex')}`, artifactDirectory: stageDirectory });
    const stageCredentials = JSON.parse(await readFile(stage.credentialsPath));
    const source = await connect(stageCredentials.connection), before = await fingerprint(source);
    const result = await executeDomainDelivery({ ...common, source: stageCredentials.connection, targets: stage.targets,
      artifactDirectory, pgDump: settings.pgDump, pgRestore: settings.pgRestore });
    assert.equal(result.state, 'succeeded'); assert.equal(result.fullFieldReadback, true);
    const credentials = JSON.parse(await readFile(result.credentialsPath));
    const writeProbes = {
      platform: "INSERT INTO users(username,role,user_type) VALUES($1,'editor','CONSOLE')",
      course: "INSERT INTO course_packages(source_ordinal,name,course_ids_null,absent_fields,extensions) SELECT COALESCE(MAX(source_ordinal),-1)+1,$1,false,'[]','{}' FROM course_packages",
      coach: 'INSERT INTO coach_venues(venue_id,venue_name,account_namespace) VALUES($1,$1,$1)',
      device: 'INSERT INTO device_screens(device_id) VALUES($1)',
      asset: "INSERT INTO media_assets(filename,field_order,extensions) VALUES($1,'[\"id\",\"filename\"]','{}')"
    };
    for (const owner of OWNERS) {
      const domain = result.domains[owner], config = credentials.runtime[owner];
      const reader = await connect(config), audit = await connect({ ...admin, database: domain.database });
      const role = (await audit.query('SELECT rolcanlogin,rolsuper,rolcreatedb,rolcreaterole,rolreplication,rolbypassrls FROM pg_roles WHERE rolname=$1', [domain.ddlOwner])).rows[0];
      assert.deepEqual(role, { rolcanlogin: false, rolsuper: false, rolcreatedb: false, rolcreaterole: false, rolreplication: false, rolbypassrls: false });
      const ownerLogin = new Client({ ...config, user: domain.ddlOwner, connectionTimeoutMillis: 5000 });
      // SCRAM rejects the passwordless NOLOGIN owner before the login flag check;
      // trust sockets reach the flag check. rolcanlogin=false is asserted above.
      try { await assert.rejects(ownerLogin.connect(), error => ['28000', '28P01'].includes(error.code)); } finally { await ownerLogin.end(); }
      assert.equal((await audit.query('SELECT pg_get_userbyid(datdba) AS owner FROM pg_database WHERE datname=current_database()')).rows[0].owner, domain.ddlOwner);
      const relations = (await audit.query("SELECT relname,pg_get_userbyid(relowner) AS owner FROM pg_class WHERE relnamespace='public'::regnamespace AND relkind IN ('r','S')")).rows;
      assert.ok(relations.length > 0); assert.ok(relations.every(r => r.owner === domain.ddlOwner));
      assert.equal((await audit.query("SELECT pg_get_userbyid(nspowner) AS owner FROM pg_namespace WHERE nspname='public'")).rows[0].owner, domain.ddlOwner);
      const publicGrants = (await audit.query(`SELECT 'database' AS kind FROM pg_database d,
        LATERAL aclexplode(COALESCE(d.datacl,acldefault('d',d.datdba))) a WHERE d.datname=current_database() AND a.grantee=0
        UNION ALL SELECT 'schema' FROM pg_namespace n,LATERAL aclexplode(COALESCE(n.nspacl,acldefault('n',n.nspowner))) a
        WHERE n.nspname IN ('public','delivery_empty_public') AND a.grantee=0
        UNION ALL SELECT 'relation' FROM pg_class c,LATERAL aclexplode(c.relacl) a
        WHERE c.relnamespace='public'::regnamespace AND a.grantee=0`)).rows;
      assert.deepEqual(publicGrants, []);
      assert.equal((await reader.query('SELECT current_schema() AS schema')).rows[0].schema, 'public');
      const verified = await verifyOwnerSnapshot({ client: reader, owner, snapshot, key, keyId });
      assert.deepEqual(verified, { owner, sourceSha256: common.expectedSourceSha256, fullFieldReadback: true });
      for (const statement of ['CREATE TABLE public.forbidden(id int)', 'CREATE SCHEMA forbidden',
        `SET ROLE ${quote(domain.ddlOwner)}`, 'TRUNCATE public.migration_receipt', 'ALTER TABLE public.migration_receipt ADD COLUMN forbidden int']) {
        await assert.rejects(reader.query(statement), { code: '42501' });
      }
      await reader.query('BEGIN');
      try { assert.equal((await reader.query(writeProbes[owner], [`synthetic-${randomBytes(8).toString('hex')}`])).rowCount, 1); }
      finally { await reader.query('ROLLBACK'); }
      const other = OWNERS.find(o => o !== owner);
      assert.equal((await audit.query("SELECT has_database_privilege($1,$2,'CONNECT') AS allowed", [domain.runtimeUser, result.domains[other].database])).rows[0].allowed, false);
      const cross = new Client({ ...config, database: result.domains[other].database, connectionTimeoutMillis: 5000 });
      try { await assert.rejects(cross.connect(), { code: '42501' }); } finally { await cross.end(); }
      assert.equal((await stat(path.join(artifactDirectory, `${owner}.dump`))).mode & 0o777, 0o600);
      assert.ok((await stat(path.join(artifactDirectory, `${owner}.dump`))).size > 0);
      t.diagnostic(`${owner}: real verifier contract, NOLOGIN restore ownership, PUBLIC ACLs, DML and DDL denial passed`);
    }
    assert.equal(await fingerprint(source), before, 'source rows, sequences, owners and ACLs must remain unchanged');
    for (const file of [result.receiptPath, result.credentialsPath]) assert.equal((await stat(file)).mode & 0o777, 0o600);
    assert.equal(JSON.parse(await readFile(result.receiptPath)).state, 'succeeded');
  } finally {
    for (const client of clients) { try { await client.end(); } catch { /* Keep the local instance and all targets for inspection. */ } }
  }
});
