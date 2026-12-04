import { randomBytes } from 'node:crypto';
import { constants } from 'node:fs';
import { lstat, open, rename } from 'node:fs/promises';
import { createRequire } from 'node:module';
import path from 'node:path';
import { OWNERS, buildManifest, initializeTargetSchemas, importSnapshot,
  backfillImportedReferences, verifyImportedSnapshot } from './postgres-import.mjs';

const require = createRequire(new URL('../../apps/server/package.json', import.meta.url));
class PersistFailure extends Error {
  constructor(code, receiptPath) { super(code); this.code = code; this.safeCode = code; if (receiptPath) this.receiptPath = receiptPath; }
}
const fail = code => { throw new PersistFailure(code); };
const quote = value => `"${value}"`;

function validate(options) {
  if (!options || options.allowCreate !== true) fail('EXPLICIT_CREATE_PERMISSION_REQUIRED');
  const { database, admin, key, keyId, cutoff, expectedSourceSha256 } = options;
  if (typeof database !== 'string' || database.length > 63
    || !/^infini_import_(?:[a-z][a-z0-9_]{0,15}_)?[a-f0-9]{16,32}$/.test(database)) fail('NEW_UNIQUE_IMPORT_DATABASE_REQUIRED');
  if (!admin || Object.keys(admin).some(k => !['host', 'port', 'user', 'password', 'database'].includes(k))
    || typeof admin.host !== 'string' || !(['127.0.0.1', '::1'].includes(admin.host)
      || path.isAbsolute(admin.host) && path.normalize(admin.host) === admin.host && !admin.host.includes('\0'))
    || !Number.isInteger(admin.port) || admin.port < 1 || admin.port > 65535
    || typeof admin.user !== 'string' || !admin.user.trim() || admin.user.includes('\0')
    || typeof admin.password !== 'string' || admin.database !== 'postgres') fail('EXPLICIT_LOCAL_ADMIN_CONFIG_REQUIRED');
  if (!(key instanceof Uint8Array) || key.byteLength !== 32 || typeof keyId !== 'string' || !keyId.trim()) fail('EXPLICIT_PRESERVATION_KEY_REQUIRED');
  if (!Number.isSafeInteger(cutoff) || cutoff <= 0 || cutoff > Date.now()) fail('EXPLICIT_VALID_CUTOFF_REQUIRED');
  let manifest;
  try { manifest = buildManifest(options.snapshot, options); }
  catch { fail('SOURCE_MANIFEST_REJECTED'); }
  if (!/^[a-f0-9]{64}$/.test(expectedSourceSha256 || '') || manifest.sourceSha256 !== expectedSourceSha256) fail('SOURCE_DIGEST_CONFIRMATION_REQUIRED');
  if (!manifest.audit.eligible) fail('SOURCE_AUDIT_REJECTED');
  return manifest;
}

async function privateDirectory(directory) {
  if (typeof directory !== 'string' || !path.isAbsolute(directory) || path.resolve(directory) !== directory) fail('ABSOLUTE_NORMALIZED_ARTIFACT_DIRECTORY_REQUIRED');
  let current = path.parse(directory).root;
  for (const part of directory.slice(current.length).split(path.sep).filter(Boolean)) {
    current = path.join(current, part);
    const info = await lstat(current);
    if (info.isSymbolicLink()) fail('SYMLINK_FORBIDDEN');
  }
  const info = await lstat(directory);
  if (!info.isDirectory() || (info.mode & 0o777) !== 0o700 || info.uid !== process.getuid()) fail('PRIVATE_ARTIFACT_DIRECTORY_REQUIRED');
}

async function syncDirectory(directory) {
  const fd = await open(directory, constants.O_RDONLY | constants.O_NOFOLLOW);
  try { await fd.sync(); } finally { await fd.close(); }
}
async function writeNew(file, data) {
  const fd = await open(file, constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | constants.O_NOFOLLOW, 0o600);
  try { await fd.chmod(0o600); await fd.writeFile(JSON.stringify(data, null, 2) + '\n'); await fd.sync(); }
  finally { await fd.close(); }
  await syncDirectory(path.dirname(file));
}

/** Persistent offline stage only. No DROP, cleanup, retry, service startup or cutover.
 * The optional second argument is a unit-test seam; production callers omit it. */
export async function executePersistentImport(options, dependencies = {}) {
  // Freeze inputs before the first await; caller changes cannot redirect later phases.
  const input = structuredClone(options);
  const manifest = validate(input);
  const { database, artifactDirectory, expectedSourceSha256, key, keyId, cutoff,
    historicalCourses = [], exceptionManifest, historyPolicy } = input;
  await privateDirectory(artifactDirectory);
  const credentialsPath = path.join(artifactDirectory, 'credentials.json');
  const receiptPath = path.join(artifactDirectory, 'receipt.json');
  for (const file of [credentialsPath, receiptPath]) {
    try { await lstat(file); fail('ARTIFACT_ALREADY_USED'); }
    catch (error) { if (error.code !== 'ENOENT') throw error; }
  }
  try { await writeNew(path.join(artifactDirectory, 'persist.lock'), { database, sourceSha256: expectedSourceSha256 }); }
  catch (error) { if (error.code === 'EEXIST') fail('ARTIFACT_ALREADY_USED'); throw new PersistFailure('PRIVATE_ARTIFACT_WRITE_FAILED'); }
  const owner = `infini_import_owner_${randomBytes(12).toString('hex')}`;
  const password = randomBytes(32).toString('hex');
  const targets = Object.fromEntries(OWNERS.map(name => [name, `import_${name}`]));
  const connection = { host: input.admin.host, port: input.admin.port, database, user: owner, password };
  const receipt = { schemaVersion: 1, state: 'prepared', phase: 'prepared', database, owner, targets,
    sourceSha256: expectedSourceSha256, sourceHashEncoding: 'JSON.stringify(parsedSnapshot)', cutoff,
    keyId, credentialsPath, delivery: 'persistent-five-schema-stage', runtimeReady: false,
    productionEligible: false, autoCutover: false, automaticCleanup: false, automaticRetry: false,
    sourceImportCommitted: false, roleCreation: 'not-attempted', databaseCreation: 'not-attempted',
    createdAt: new Date().toISOString(), sourceCounts: Object.fromEntries(Object.entries(input.snapshot).map(([name, rows]) => [name, rows.length])),
    historyEvidenceSha256: manifest.history.evidenceSha256,
    remainingGates: ['independent-owner-database-delivery', 'resource-byte-integrity', 'backup-restore-verification', 'runtime-configuration', 'production-authorization'],
    recovery: 'Retain this directory and key. Inspect creation states and actual owner before any manual recovery. Do not rerun or drop automatically.' };
  try {
    await writeNew(credentialsPath, { schemaVersion: 1, connection, keyId, keyBase64: Buffer.from(key).toString('base64'),
      sourceSha256: expectedSourceSha256, targets, maintenance: { host: input.admin.host, port: input.admin.port, user: input.admin.user, database: 'postgres' } });
    await writeNew(receiptPath, receipt);
  } catch { throw new PersistFailure('PRIVATE_ARTIFACT_WRITE_FAILED'); }

  const save = async () => {
    await privateDirectory(artifactDirectory);
    receipt.updatedAt = new Date().toISOString();
    const pending = path.join(artifactDirectory, `.receipt-${randomBytes(8).toString('hex')}.pending`);
    await writeNew(pending, receipt);
    await rename(pending, receiptPath);
    await syncDirectory(artifactDirectory);
  };
  const phase = async value => { receipt.phase = value; await save(); };
  const clients = [];
  const createClient = dependencies.createClient ?? (config => new (require('pg').Client)(config));
  const connect = async config => {
    const client = createClient({ ...config, ssl: false, options: '', application_name: 'infini-persistent-import',
      connectionTimeoutMillis: 5000, query_timeout: 120000, statement_timeout: 120000 });
    clients.push(client); await client.connect(); return client;
  };
  const disconnect = async client => { await client.end(); clients.splice(clients.indexOf(client), 1); };
  const source = { targets, snapshot: input.snapshot, expectedSourceSha256, key, keyId, cutoff, historicalCourses, exceptionManifest, historyPolicy };
  try {
    await phase('target-preflight');
    const admin = await connect(input.admin);
    const version = Number((await admin.query('SHOW server_version_num')).rows[0].server_version_num);
    if (version < 170000 || version >= 180000) fail('POSTGRES_17_REQUIRED');
    if ((await admin.query('SELECT oid FROM pg_database WHERE datname=$1', [database])).rows.length
      || (await admin.query('SELECT oid FROM pg_roles WHERE rolname=$1', [owner])).rows.length) fail('TARGET_ALREADY_EXISTS');
    await admin.query("SET password_encryption = 'scram-sha-256'");
    receipt.roleCreation = 'attempting'; await phase('create-owner');
    await admin.query(`CREATE ROLE ${quote(owner)} NOLOGIN PASSWORD '${password}' NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOREPLICATION NOBYPASSRLS`);
    receipt.roleCreation = 'created'; await save();
    receipt.databaseCreation = 'attempting'; await phase('create-database');
    await admin.query(`CREATE DATABASE ${quote(database)} OWNER ${quote(owner)} TEMPLATE template0 ALLOW_CONNECTIONS false`);
    receipt.databaseCreation = 'created'; await save();
    await phase('restrict-database');
    await admin.query(`REVOKE ALL ON DATABASE ${quote(database)} FROM PUBLIC`);
    await admin.query(`GRANT CONNECT ON DATABASE ${quote(database)} TO ${quote(owner)}`);
    await admin.query(`ALTER DATABASE ${quote(database)} ALLOW_CONNECTIONS true`);
    await admin.query(`ALTER ROLE ${quote(owner)} LOGIN`);
    await disconnect(admin);

    await phase('owner-connect');
    const client = await connect(connection);
    const identity = (await client.query(`SELECT current_database() AS database, current_user AS username,
      r.rolsuper,r.rolcreatedb,r.rolcreaterole,r.rolreplication,r.rolbypassrls,d.datdba=r.oid AS owns_database
      FROM pg_roles r JOIN pg_database d ON d.datname=current_database() WHERE r.rolname=current_user`)).rows[0];
    if (!identity || identity.database !== database || identity.username !== owner || identity.owns_database !== true
      || ['rolsuper', 'rolcreatedb', 'rolcreaterole', 'rolreplication', 'rolbypassrls'].some(k => identity[k] !== false)) fail('TARGET_OWNER_CHECK_FAILED');
    await client.query('REVOKE ALL ON SCHEMA public FROM PUBLIC');
    await phase('initialize-schemas');
    await (dependencies.initializeTargetSchemas ?? initializeTargetSchemas)(client, targets, { confirmCreate: true });
    await phase('atomic-source-import');
    const imported = await (dependencies.importSnapshot ?? importSnapshot)({ ...source, client, mode: 'empty-only' });
    if (imported.committed !== true) fail('SOURCE_IMPORT_NOT_COMMITTED');
    receipt.sourceImportCommitted = true; await save();
    await phase('reference-backfill');
    const backfill = await (dependencies.backfillImportedReferences ?? backfillImportedReferences)({ client, targets, expectedSourceSha256, confirmOffline: true });
    if (backfill.state !== 'verified') fail('REFERENCE_BACKFILL_NOT_VERIFIED');
    receipt.referenceBackfillVerified = true; await save();
    await disconnect(client);
    await phase('schema-readback');
    const reader = await connect(connection);
    const verified = await (dependencies.verifyImportedSnapshot ?? verifyImportedSnapshot)({ ...source, client: reader });
    if (verified.verified !== true || verified.fullFieldReadback !== true) fail('SCHEMA_READBACK_NOT_VERIFIED');
    await disconnect(reader);
    receipt.fullFieldReadback = true; receipt.state = 'succeeded'; await phase('complete');
    return { state: receipt.state, delivery: receipt.delivery, database, owner, targets, credentialsPath, receiptPath,
      sourceSha256: expectedSourceSha256, fullFieldReadback: true, runtimeReady: false, productionEligible: false, autoCutover: false };
  } catch (error) {
    receipt.state = 'failed';
    // Driver/importer errors may embed row values or credentials. Never attach them.
    receipt.safeCode = error instanceof PersistFailure ? error.code : `PERSIST_${receipt.phase.toUpperCase().replaceAll('-', '_')}_FAILED`;
    try { await save(); }
    catch { throw new PersistFailure('FAILED_RECEIPT_UPDATE_FAILED_INSPECT_PREVIOUS_RECEIPT', receiptPath); }
    throw new PersistFailure(receipt.safeCode, receiptPath);
  } finally {
    for (const client of clients) { try { await client.end(); } catch { /* Retain target even when disconnect is uncertain. */ } }
  }
}
