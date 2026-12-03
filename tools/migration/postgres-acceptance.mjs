import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { constants, createReadStream } from 'node:fs';
import { readFile, open, lstat, realpath, mkdir, mkdtemp, writeFile, copyFile, chmod } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { pathToFileURL } from 'node:url';
import path from 'node:path';
import { OWNERS, buildManifest, initializeTargetSchemas, importSnapshot, verifyImportedSnapshot, verifyOwnerSnapshot, backfillImportedReferences } from './postgres-import.mjs';
import { loadMigrationModule } from './postgres-runtime.mjs';

const require = createRequire(new URL('../../apps/server/package.json', import.meta.url));
const { Client } = require('pg');
const execute = promisify(execFile);
const digest = bytes => createHash('sha256').update(bytes).digest('hex');
const sourceHash = value => digest(JSON.stringify(value));
const fail = code => { throw new Error(code); };
const sqlId = value => { if (!/^[a-z][a-z0-9_]{0,62}$/.test(value)) fail('INVALID_SQL_IDENTIFIER'); return `"${value}"`; };
const canonical = value => Array.isArray(value) ? value.map(canonical) : value && typeof value === 'object' && !(value instanceof Date)
  ? Object.fromEntries(Object.keys(value).sort().map(k => [k, canonical(value[k])])) : value;

export function resourcePointers(snapshot) {
  const result = [];
  const visit = (value, pointer, field) => {
    if (typeof value === 'string' && value && /(?:url|uri|filename|path|src|thumbnail|cover|avatar|logo|image)$/i.test(field)) result.push(pointer);
    else if (value && typeof value === 'object') for (const [key, child] of Object.entries(value)) visit(child, `${pointer}/${key.replaceAll('~','~0').replaceAll('/','~1')}`, key);
  };
  visit(snapshot, '', ''); return result.sort();
}

async function checkedFile(root, relative) {
  if (typeof relative !== 'string' || !relative || path.isAbsolute(relative) || relative.includes('\\') || relative.split('/').some(p => !p || p === '.' || p === '..')) fail('INVALID_RESOURCE_PATH');
  const base = await realpath(root);
  let current = base;
  for (const part of relative.split('/')) {
    current = path.join(current, part); const stat = await lstat(current);
    if (stat.isSymbolicLink()) fail('RESOURCE_SYMLINK_FORBIDDEN');
  }
  const file = await open(current, constants.O_RDONLY | constants.O_NOFOLLOW);
  try {
    const before = await file.stat(); if (!before.isFile()) fail('RESOURCE_NOT_REGULAR');
    const hash = createHash('sha256');
    for await (const bytes of createReadStream('', { fd: file.fd, autoClose: false })) hash.update(bytes);
    const after = await file.stat();
    if (before.size !== after.size || before.mtimeMs !== after.mtimeMs || before.ctimeMs !== after.ctimeMs) fail('RESOURCE_CHANGED_DURING_READ');
    return { sha256: hash.digest('hex'), sizeBytes: after.size };
  } finally { await file.close(); }
}

/** Each source resource pointer must be mapped to verified local bytes; no HTTP fetch. */
export async function verifyResourceManifest({ snapshot, manifest, root }) {
  if (!path.isAbsolute(root) || manifest?.schemaVersion !== 1 || manifest.sourceSha256 !== sourceHash(snapshot) || !Array.isArray(manifest.files)) fail('INVALID_RESOURCE_MANIFEST');
  const expected = new Set(resourcePointers(snapshot)), seen = new Set(), files = new Set(); let bytes = 0;
  for (const item of manifest.files) {
    if (!/^[a-f0-9]{64}$/.test(item.sha256 ?? '') || !Number.isSafeInteger(item.sizeBytes) || item.sizeBytes < 0 || !Array.isArray(item.pointers) || !item.pointers.length || files.has(item.path)) fail('INVALID_RESOURCE_ENTRY');
    files.add(item.path);
    for (const pointer of item.pointers) {
      if (!expected.has(pointer) || seen.has(pointer)) fail('RESOURCE_REFERENCE_COVERAGE_MISMATCH'); seen.add(pointer);
    }
    const actual = await checkedFile(root, item.path);
    if (actual.sha256 !== item.sha256 || actual.sizeBytes !== item.sizeBytes) fail('RESOURCE_HASH_MISMATCH');
    for (const pointer of item.pointers) {
      // Asset checksum/size describe the original file, not a thumbnail URL.
      const match = /^\/(media|appPackages)\/(\d+)\/(filename|url)$/.exec(pointer);
      if (!match) continue;
      const source = snapshot[match[1]][Number(match[2])];
      if (source.checksum && String(source.checksum).toLowerCase() !== actual.sha256) fail('SOURCE_RESOURCE_CHECKSUM_MISMATCH');
      if (source.sizeBytes !== undefined && source.sizeBytes !== null && Number(source.sizeBytes) !== actual.sizeBytes) fail('SOURCE_RESOURCE_SIZE_MISMATCH');
    }
    bytes += actual.sizeBytes;
  }
  if (seen.size !== expected.size) fail('RESOURCE_REFERENCE_COVERAGE_MISMATCH');
  return { verified: true, files: files.size, bytes, references: seen.size, manifestSha256: sourceHash(manifest),
    coveragePolicy: 'all nonempty URL/URI/filename/path/src/thumbnail/cover/avatar/logo/image fields in the fourteen-collection snapshot' };
}

async function copyResources(snapshot, manifest, source, destination) {
  await verifyResourceManifest({ snapshot, manifest, root: source });
  await mkdir(destination, { mode: 0o700 });
  for (const item of manifest.files) {
    const target = path.join(destination, item.path);
    await mkdir(path.dirname(target), { recursive: true, mode: 0o700 });
    await copyFile(path.join(source, item.path), target, constants.COPYFILE_EXCL);
    await chmod(target, 0o600);
  }
  return verifyResourceManifest({ snapshot, manifest, root: destination });
}

async function pgCommand(binary, config, args) {
  try {
    return await execute(binary, args, { timeout: 120000, maxBuffer: 1024 * 1024,
      env: { PATH: process.env.PATH, PGHOST: config.host, PGPORT: String(config.port), PGUSER: config.user,
        PGPASSWORD: config.password, PGDATABASE: config.database, PGCONNECT_TIMEOUT: '5', PGSSLMODE: 'disable', LC_ALL: 'C' } });
  } catch { fail('POSTGRES_BINARY_OPERATION_FAILED'); }
}
async function fingerprint(client) {
  const names = (await client.query("SELECT tablename FROM pg_tables WHERE schemaname='public' ORDER BY tablename")).rows;
  const tables = {};
  for (const { tablename } of names) {
    const rows = (await client.query(`SELECT * FROM public.${sqlId(tablename)}`)).rows.map(r => JSON.stringify(canonical(r))).sort();
    tables[tablename] = { count: rows.length, sha256: digest(JSON.stringify(rows)) };
  }
  const sequences = {};
  for (const row of (await client.query("SELECT sequencename FROM pg_sequences WHERE schemaname='public' ORDER BY sequencename")).rows) {
    sequences[row.sequencename] = (await client.query(`SELECT last_value::text,is_called FROM public.${sqlId(row.sequencename)}`)).rows[0];
  }
  return sourceHash({ tables, sequences });
}
async function businessWrite(client, owner, watermark) {
  const marker = `rehearsal-${watermark}`;
  await client.query('BEGIN');
  try {
    const statements = {
      platform: "INSERT INTO users(username,role,user_type) VALUES($1,'editor','CONSOLE') RETURNING id::text",
      course: "INSERT INTO course_packages(source_ordinal,name,course_ids_null,absent_fields,extensions) SELECT COALESCE(MAX(source_ordinal),-1)+1,$1,false,'[]','{}' FROM course_packages RETURNING id::text",
      coach: 'INSERT INTO coach_venues(venue_id,venue_name,account_namespace) VALUES($1,$1,$1) RETURNING venue_id AS id',
      device: 'INSERT INTO device_screens(device_id) VALUES($1) RETURNING id::text',
      asset: "INSERT INTO media_assets(filename,field_order,extensions) VALUES($1,'[\"id\",\"filename\"]','{}') RETURNING id::text"
    };
    const row = (await client.query(statements[owner], [marker])).rows[0];
    if (owner === 'course') await client.query('UPDATE course_package_order SET next_ordinal=(SELECT COALESCE(MAX(source_ordinal),-1)+1 FROM course_packages)');
    await client.query('INSERT INTO migration_write_watermarks(watermark,owner,record_id) VALUES($1,$2,$3)', [watermark, owner, row.id]);
    await client.query('COMMIT'); return row.id;
  } catch { await client.query('ROLLBACK'); fail('BUSINESS_WRITE_PROBE_FAILED'); }
}

/** Entirely new random databases and non-admin roles. Never alters an existing DB.
 * Artifacts remain in a private directory; owned databases/roles are always cleaned.
 * This is a rehearsal, not a deployment executor or proof of production provenance. */
export async function runPostgresAcceptance({ adminConfig, snapshot, expectedSourceSha256, historicalCourses = [], exceptionManifest, cutoff, historyPolicy,
  resourceRoot, resourceManifest, artifactDirectory, key, keyId, allowCreate = false, pgDump = 'pg_dump', pgRestore = 'pg_restore' }) {
  if (allowCreate !== true || !adminConfig?.host || !(path.isAbsolute(adminConfig.host) || ['127.0.0.1','::1'].includes(adminConfig.host)) ||
    !Number.isInteger(adminConfig.port) || !adminConfig.user || typeof adminConfig.password !== 'string') fail('EXPLICIT_LOCAL_REHEARSAL_CONFIGURATION_REQUIRED');
  if (!(key instanceof Uint8Array) || key.length !== 32 || !keyId || !path.isAbsolute(artifactDirectory)) fail('EXPLICIT_KEY_AND_ARTIFACT_DIRECTORY_REQUIRED');
  const manifest = buildManifest(snapshot, { historicalCourses, exceptionManifest, cutoff, historyPolicy });
  if (expectedSourceSha256 !== manifest.sourceSha256 || !manifest.audit.eligible) fail('SOURCE_AUDIT_OR_DIGEST_REJECTED');
  const resources = await verifyResourceManifest({ snapshot, manifest: resourceManifest, root: resourceRoot });
  const stat = await lstat(artifactDirectory); if (!stat.isDirectory() || stat.isSymbolicLink() || stat.mode & 0o077) fail('PRIVATE_ARTIFACT_DIRECTORY_REQUIRED');
  const output = await mkdtemp(path.join(artifactDirectory, 'pg-acceptance-'));
  const control = new Client({ ...adminConfig, connectionTimeoutMillis: 5000, options: '' }); await control.connect();
  const databases = [], roles = [], clients = [], locked = [];
  const suffix = randomBytes(7).toString('hex'), targets = Object.fromEntries(OWNERS.map(o => [o, `stage_${o}`]));
  const report = { schemaVersion: 1, backend: 'postgresql', topology: 'five-databases', domains: [...OWNERS],
    execution: 'pending', sourceSnapshotSha256: manifest.sourceSha256, sourceHashEncoding: manifest.sourceHashEncoding,
    sourceProvenanceAuthenticated: false, productionEligible: false, autoCutover: false, resources,
    remainingGates: ['production-source-provenance', 'production-authorization'], cleanup: 'pending' };
  const connect = async config => { const client = new Client({ ...config, options: '', connectionTimeoutMillis: 5000 }); await client.connect(); clients.push(client); return client; };
  try {
    const version = Number((await control.query('SHOW server_version_num')).rows[0].server_version_num);
    if (version < 170000 || version >= 180000) fail('POSTGRES_17_REQUIRED');
    for (const binary of [pgDump, pgRestore]) if (!/PostgreSQL\) 17\./.test((await pgCommand(binary, adminConfig, ['--version'])).stdout)) fail('POSTGRES_17_BINARIES_REQUIRED');
    const makeRole = async owner => {
      const user = `infini_rehearsal_accept_${suffix}_${owner}`, password = randomBytes(32).toString('hex');
      await control.query(`CREATE ROLE ${sqlId(user)} LOGIN PASSWORD '${password}' NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT`); roles.push(user);
      return { host: adminConfig.host, port: adminConfig.port, user, password };
    };
    const makeDatabase = async (owner, role) => {
      const database = `infini_rehearsal_accept_${suffix}_${owner}`;
      await control.query(`CREATE DATABASE ${sqlId(database)} OWNER ${sqlId(role.user)}`); databases.push(database);
      await control.query(`REVOKE CONNECT ON DATABASE ${sqlId(database)} FROM PUBLIC`);
      return { ...role, database };
    };
    const stageConfig = await makeDatabase('stage', await makeRole('maintenance')), stage = await connect(stageConfig);
    await initializeTargetSchemas(stage, targets, { confirmCreate: true });
    await importSnapshot({ client: stage, targets, snapshot, expectedSourceSha256, historicalCourses, exceptionManifest, cutoff, historyPolicy, key, keyId, mode: 'empty-only' });
    await backfillImportedReferences({ client: stage, targets, expectedSourceSha256, confirmOffline: true });
    await verifyImportedSnapshot({ client: stage, targets, snapshot, historicalCourses, key, keyId });
    const { loadOwnerProcessConfig } = await loadMigrationModule('service-runtime/config.ts');
    const configs = {}, originals = {}, restores = {}, restoreConfigs = {};
    const serviceToken = randomBytes(32).toString('hex');
    for (const owner of OWNERS) {
      configs[owner] = await makeDatabase(owner, await makeRole(owner)); originals[owner] = await connect(configs[owner]);
      const stageArchive = path.join(output, `stage-${owner}.dump`);
      await pgCommand(pgDump, stageConfig, ['--format=custom','--no-owner','--no-acl','--schema',targets[owner],'--file',stageArchive]);
      await chmod(stageArchive, 0o600);
      await pgCommand(pgRestore, configs[owner], ['--dbname',configs[owner].database,'--single-transaction','--exit-on-error','--no-owner','--no-acl',stageArchive]);
      await originals[owner].query(`BEGIN; DROP SCHEMA public; ALTER SCHEMA ${sqlId(targets[owner])} RENAME TO public; COMMIT`);
      await verifyOwnerSnapshot({ client: originals[owner], owner, snapshot, historicalCourses, key, keyId });
      const env = { INFINI_SERVICE_NAME: owner, INFINI_SERVICE_BIND_HOST: '127.0.0.1', INFINI_SERVICE_PORT: '0', INFINI_PUBLIC_ORIGIN: 'http://127.0.0.1', INFINI_INTERNAL_TOKEN: serviceToken,
        INFINI_DB_HOST: configs[owner].host, INFINI_DB_PORT: String(configs[owner].port), INFINI_DB_NAME: configs[owner].database,
        INFINI_DB_USER: configs[owner].user, INFINI_DB_PASSWORD: configs[owner].password, INFINI_DB_ALLOW_INSECURE_LOOPBACK: '1' };
      const loaded = loadOwnerProcessConfig(env);
      const observed = (await originals[owner].query('SELECT current_database() AS db,current_user AS role,current_schema() AS schema')).rows[0];
      const privilege = (await originals[owner].query('SELECT rolsuper OR rolcreatedb OR rolcreaterole AS privileged FROM pg_roles WHERE rolname=current_user')).rows[0];
      if (loaded.pg.database !== observed.db || loaded.pg.user !== observed.role || observed.schema !== 'public' || privilege.privileged) fail('OWNER_SERVICE_DATABASE_MISMATCH');
      await originals[owner].query('CREATE TABLE migration_write_watermarks(watermark uuid PRIMARY KEY,owner text NOT NULL,record_id text NOT NULL)');
      restoreConfigs[owner] = await makeDatabase(`${owner}_restore`, configs[owner]); restores[owner] = await connect(restoreConfigs[owner]);
    }
    report.migration = { fullSource: true, fieldReadback: true, resourceReadback: true, referenceClaims: true, serviceConfigurationVerified: true,
      historyPolicy: manifest.historyPreservation?.policy || null, historyArchivedRecords: manifest.historyPreservation?.archivedRecords || 0,
      historyApprovalManifestSha256: manifest.audit.approvalManifestSha256,
      distinctDatabases: new Set(Object.values(configs).map(c => c.database)).size, distinctRoles: new Set(Object.values(configs).map(c => c.user)).size };
    const watermark = randomUUID();
    for (const owner of OWNERS) await businessWrite(originals[owner], owner, watermark);
    const probeBytes = Buffer.from(`synthetic asset write ${watermark}`), probePath = `rehearsal-${watermark}`;
    await writeFile(path.join(output, probePath), probeBytes, { mode: 0o600, flag: 'wx' });
    const before = {}, snapshots = {};
    // Freeze all five databases before exporting any snapshot: same acknowledged watermark.
    for (const owner of OWNERS) {
      const c = originals[owner]; await c.query('BEGIN'); locked.push(c);
      for (const row of (await c.query("SELECT tablename FROM pg_tables WHERE schemaname='public' ORDER BY tablename")).rows) await c.query(`LOCK TABLE public.${sqlId(row.tablename)} IN SHARE MODE`);
      snapshots[owner] = (await c.query('SELECT pg_export_snapshot() AS id')).rows[0].id;
      before[owner] = await fingerprint(c);
    }
    const archives = [];
    const resourceBackup = path.join(output, 'resources-backup'), resourceRestore = path.join(output, 'resources-restored');
    await copyResources(snapshot, resourceManifest, resourceRoot, resourceBackup);
    await writeFile(path.join(output, 'resource-manifest.json'), JSON.stringify(resourceManifest, null, 2), { mode: 0o600, flag: 'wx' });
    for (const owner of OWNERS) {
      const relative = `${owner}.dump`, archive = path.join(output, relative);
      await pgCommand(pgDump, configs[owner], ['--format=custom','--no-owner','--no-acl','--snapshot',snapshots[owner],'--file',archive]);
      await chmod(archive, 0o600);
      const check = await checkedFile(output, relative); archives.push({ owner, path: relative, ...check });
      await pgCommand(pgRestore, restoreConfigs[owner], ['--dbname',restoreConfigs[owner].database,'--single-transaction','--exit-on-error','--no-owner','--no-acl',archive]);
      if (before[owner] !== await fingerprint(restores[owner])) fail('RESTORE_FULL_DATABASE_READBACK_MISMATCH');
      if (!(await restores[owner].query('SELECT 1 FROM migration_write_watermarks WHERE watermark=$1 AND owner=$2', [watermark, owner])).rowCount) fail('ACKNOWLEDGED_WRITE_NOT_RESTORED');
    }
    for (const c of locked.splice(0)) await c.query('COMMIT');
    const afterWatermark = randomUUID();
    for (const owner of OWNERS) {
      const id = await businessWrite(restores[owner], owner, afterWatermark);
      const reopened = await connect(restoreConfigs[owner]);
      if ((await reopened.query('SELECT record_id FROM migration_write_watermarks WHERE watermark=$1', [afterWatermark])).rows[0]?.record_id !== id) fail('POST_RESTORE_WRITE_NOT_DURABLE');
    }
    const finalResources = await copyResources(snapshot, resourceManifest, resourceBackup, resourceRestore);
    await verifyResourceManifest({ snapshot, manifest: resourceManifest, root: resourceRoot });
    await copyFile(path.join(output, probePath), path.join(resourceBackup, probePath), constants.COPYFILE_EXCL);
    await copyFile(path.join(resourceBackup, probePath), path.join(resourceRestore, probePath), constants.COPYFILE_EXCL);
    if ((await checkedFile(resourceRestore, probePath)).sha256 !== digest(probeBytes)) fail('RESTORED_WRITE_PROBE_RESOURCE_MISMATCH');
    if ((await checkedFile(output, probePath)).sha256 !== digest(probeBytes)) fail('WRITE_PROBE_RESOURCE_MISMATCH');
    report.backupRestore = { domains: [...OWNERS], restored: true, isolated: true, fieldReadback: true, resourceReadback: finalResources.verified,
      consistentCut: true, encryptionKeysAvailable: true, archives, writeWatermark: watermark,
      resourceBackupPath: 'resources-backup', resourceRestorePath: 'resources-restored', resourceManifestPath: 'resource-manifest.json',
      acknowledgedBusinessWritesRestored: [...OWNERS], postRestoreBusinessWritesDurable: [...OWNERS],
      writeProbeScope: 'explicit isolated typed SQL writes; authenticated application workflows are a separate HTTP suite',
      fullDatabaseFingerprints: before, probeAssetSha256: digest(probeBytes), legacyJsonRestorable: false };
    report.execution = 'passed';
  } catch (error) {
    report.execution = 'failed'; report.error = /^[A-Z_]+$/.test(error.message) ? error.message : 'POSTGRES_ACCEPTANCE_FAILED';
  } finally {
    const remaining = { databases: [], roles: [] };
    for (const c of locked) { try { await c.query('ROLLBACK'); } catch { /* Closing releases owned transaction locks. */ } }
    const closed = await Promise.allSettled(clients.map(c => c.end()));
    for (const database of databases.reverse()) {
      try { await control.query(`DROP DATABASE ${sqlId(database)}`); } catch { remaining.databases.push(database); }
    }
    for (const role of roles.reverse()) {
      try { await control.query(`DROP ROLE ${sqlId(role)}`); } catch { remaining.roles.push(role); }
    }
    report.cleanup = closed.every(r => r.status === 'fulfilled') && !remaining.databases.length && !remaining.roles.length ? 'passed' : 'failed';
    if (report.cleanup === 'failed') { report.execution = 'failed'; report.cleanupRemaining = remaining; }
    await control.end();
  }
  await writeFile(path.join(output, 'report.json'), JSON.stringify(report, null, 2), { mode: 0o600, flag: 'wx' });
  return { ...report, artifactDirectory: output };
}

// Server-local execution only. This process never downloads JSON or switches services.
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    if (process.argv.length !== 4 || process.argv[2] !== 'rehearse') fail('USAGE_REHEARSE_INPUT_JSON');
    const input = JSON.parse(await readFile(process.argv[3], 'utf8'));
    const env = process.env;
    if (!/^[a-f0-9]{64}$/i.test(env.INFINI_PRESERVATION_KEY_HEX ?? '') || !env.INFINI_PRESERVATION_KEY_ID) fail('EXPLICIT_PRESERVATION_KEY_REQUIRED');
    const result = await runPostgresAcceptance({ ...input,
      snapshot: JSON.parse(await readFile(input.snapshotPath, 'utf8')),
      resourceManifest: JSON.parse(await readFile(input.resourceManifestPath, 'utf8')),
      ...(input.exceptionManifestPath ? { exceptionManifest: JSON.parse(await readFile(input.exceptionManifestPath, 'utf8')) } : {}),
      ...(input.historicalCoursesPath ? { historicalCourses: JSON.parse(await readFile(input.historicalCoursesPath, 'utf8')) } : {}),
      key: Buffer.from(env.INFINI_PRESERVATION_KEY_HEX, 'hex'), keyId: env.INFINI_PRESERVATION_KEY_ID,
      allowCreate: env.INFINI_POSTGRES_TEST_ALLOW_CREATE === '1',
      adminConfig: { host: env.INFINI_POSTGRES_HOST, port: Number(env.INFINI_POSTGRES_PORT), user: env.INFINI_POSTGRES_USER,
        password: env.INFINI_POSTGRES_PASSWORD, database: env.INFINI_POSTGRES_DATABASE || 'postgres' } });
    console.log(JSON.stringify(result, null, 2)); process.exitCode = result.execution === 'passed' ? 0 : 1;
  } catch { console.error('PostgreSQL acceptance failed before execution. Check explicit local inputs; no source values are logged.'); process.exitCode = 2; }
}
