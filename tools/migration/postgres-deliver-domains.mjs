import { randomBytes, createHash } from 'node:crypto';
import { constants } from 'node:fs';
import { lstat, open, rename } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import path from 'node:path';
import { OWNERS, buildManifest, verifyOwnerSnapshot } from './postgres-import.mjs';

const require = createRequire(new URL('../../apps/server/package.json', import.meta.url));
const execute = promisify(execFile);
class DeliveryFailure extends Error {
  constructor(code, receiptPath) { super(code); this.code = code; this.safeCode = code; this.receiptPath = receiptPath; }
}
const fail = code => { throw new DeliveryFailure(code); };
const id = value => `"${value}"`;
const hash = value => createHash('sha256').update(JSON.stringify(value)).digest('hex');

function connection(config, maintenance = false) {
  if (!config || Object.keys(config).some(k => !['host', 'port', 'database', 'user', 'password'].includes(k))
    || typeof config.host !== 'string' || !(config.host === '127.0.0.1' || config.host === '::1'
      || path.isAbsolute(config.host) && path.normalize(config.host) === config.host && !config.host.includes('\0'))
    || !Number.isInteger(config.port) || config.port < 1 || config.port > 65535
    || typeof config.user !== 'string' || !config.user.trim() || config.user.includes('\0')
    || typeof config.password !== 'string' || config.password.includes('\0')
    || (maintenance ? config.database !== 'postgres' : !/^infini_import_(?:[a-z][a-z0-9_]{0,15}_)?[a-f0-9]{16,32}$/.test(config.database ?? '')))
    fail('EXPLICIT_LOCAL_CONNECTION_REQUIRED');
}

function validate(input) {
  if (input?.allowCreate !== true) fail('EXPLICIT_CREATE_PERMISSION_REQUIRED');
  connection(input.admin, true); connection(input.source);
  if (!input.targets || Object.keys(input.targets).sort().join() !== [...OWNERS].sort().join()
    || OWNERS.some(o => input.targets[o] !== `import_${o}`)) fail('PERSISTENT_FIVE_SCHEMAS_REQUIRED');
  if (!(input.key instanceof Uint8Array) || input.key.length !== 32 || typeof input.keyId !== 'string' || !input.keyId.trim()) fail('PRESERVATION_KEY_REQUIRED');
  if (!Number.isSafeInteger(input.cutoff) || input.cutoff <= 0 || input.cutoff > Date.now()) fail('VALID_CUTOFF_REQUIRED');
  let manifest;
  try { manifest = buildManifest(input.snapshot, input); } catch { fail('SOURCE_MANIFEST_REJECTED'); }
  if (!manifest.audit.eligible || !/^[a-f0-9]{64}$/.test(input.expectedSourceSha256 ?? '')
    || manifest.sourceSha256 !== input.expectedSourceSha256) fail('SOURCE_DIGEST_OR_AUDIT_REJECTED');
  for (const binary of [input.pgDump ?? 'pg_dump', input.pgRestore ?? 'pg_restore']) {
    if (typeof binary !== 'string' || !binary || binary.includes('\0')) fail('INVALID_POSTGRES_BINARY');
  }
}

async function privateDirectory(directory) {
  if (typeof directory !== 'string' || !path.isAbsolute(directory) || path.resolve(directory) !== directory) fail('PRIVATE_ARTIFACT_DIRECTORY_REQUIRED');
  let current = path.parse(directory).root;
  for (const part of directory.slice(current.length).split(path.sep).filter(Boolean)) {
    current = path.join(current, part);
    if ((await lstat(current)).isSymbolicLink()) fail('SYMLINK_FORBIDDEN');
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
  try { await fd.chmod(0o600); await fd.writeFile(data); await fd.sync(); } finally { await fd.close(); }
  await syncDirectory(path.dirname(file));
}
async function pgCommand(binary, config, args, { readOnly = false } = {}) {
  return execute(binary, args, { timeout: 120000, maxBuffer: 1024 * 1024,
    env: { PATH: process.env.PATH, LC_ALL: 'C', PGHOST: config.host, PGPORT: String(config.port),
      PGUSER: config.user, PGPASSWORD: config.password, PGDATABASE: config.database,
      PGCONNECT_TIMEOUT: '5', PGSSLMODE: 'disable',
      PGOPTIONS: readOnly ? '-c default_transaction_read_only=on' : '' } });
}

/** Offline persistent delivery only. Dependencies are for isolated unit tests.
 * No source DDL/DML, automatic deletion, retry, or service configuration changes. */
export async function executeDomainDelivery(options, dependencies = {}) {
  const input = structuredClone(options);
  validate(input);
  const { artifactDirectory, expectedSourceSha256, key, keyId, snapshot, historicalCourses = [] } = input;
  await privateDirectory(artifactDirectory);
  const credentialsPath = path.join(artifactDirectory, 'credentials.json');
  const receiptPath = path.join(artifactDirectory, 'receipt.json');
  for (const name of ['credentials.json', 'receipt.json', 'delivery.lock', ...OWNERS.map(o => `${o}.dump`)]) {
    try { await lstat(path.join(artifactDirectory, name)); fail('ARTIFACT_ALREADY_USED'); }
    catch (error) { if (error.code !== 'ENOENT') throw error; }
  }
  try { await writeNew(path.join(artifactDirectory, 'delivery.lock'), '{}\n'); }
  catch { fail('ARTIFACT_LOCK_FAILED'); }
  const domains = Object.fromEntries(OWNERS.map(owner => {
    const suffix = randomBytes(12).toString('hex');
    return [owner, { database: `infini_${owner}_${suffix}`, ddlOwner: `infini_ddl_${owner}_${suffix}`,
      user: `infini_run_${owner}_${suffix}`, password: randomBytes(32).toString('hex') }];
  }));
  const runtime = Object.fromEntries(OWNERS.map(o => [o, { host: input.admin.host, port: input.admin.port,
    database: domains[o].database, user: domains[o].user, password: domains[o].password }]));
  const receipt = { schemaVersion: 1, state: 'prepared', phase: 'prepared', delivery: 'persistent-five-databases',
    source: { host: input.source.host, port: input.source.port, database: input.source.database, targets: input.targets },
    sourceSha256: expectedSourceSha256, historyEvidenceSha256: hash(historicalCourses), keyId,
    domains: Object.fromEntries(OWNERS.map(o => [o, { database: domains[o].database, ddlOwner: domains[o].ddlOwner,
      runtimeUser: domains[o].user, roleCreation: 'not-attempted', databaseCreation: 'not-attempted', fullFieldReadback: false }])),
    credentialsPath, runtimeReady: false, productionEligible: false, autoCutover: false, automaticCleanup: false,
    automaticRetry: false, createdAt: new Date().toISOString(),
    remainingGates: ['resource-byte-integrity', 'backup-restore-verification', 'runtime-configuration', 'production-authorization'],
    recovery: 'Retain credentials, key, dumps and all new databases/roles. Inspect attempting states manually. Never rerun this directory or drop automatically.' };
  const serialize = value => JSON.stringify(value, null, 2) + '\n';
  try {
    await writeNew(credentialsPath, serialize({ schemaVersion: 1, runtime, keyId, keyBase64: Buffer.from(key).toString('base64'),
      sourceSha256: expectedSourceSha256, ddlOwners: Object.fromEntries(OWNERS.map(o => [o, domains[o].ddlOwner])) }));
    await writeNew(receiptPath, serialize(receipt));
  } catch { throw new DeliveryFailure('PRIVATE_ARTIFACT_WRITE_FAILED', receiptPath); }
  const save = async () => {
    await privateDirectory(artifactDirectory);
    receipt.updatedAt = new Date().toISOString();
    const pending = path.join(artifactDirectory, `.receipt-${randomBytes(8).toString('hex')}.pending`);
    await writeNew(pending, serialize(receipt)); await rename(pending, receiptPath); await syncDirectory(artifactDirectory);
  };
  const phase = async value => { receipt.phase = value; await save(); };
  const clients = [];
  const connect = async (config, readOnly = false) => {
    const client = (dependencies.createClient ?? (c => new (require('pg').Client)(c)))({ ...config, ssl: false,
      options: readOnly ? '-c default_transaction_read_only=on' : '', application_name: 'infini-domain-delivery',
      connectionTimeoutMillis: 5000, query_timeout: 120000, statement_timeout: 120000 });
    clients.push(client); await client.connect(); return client;
  };
  const command = dependencies.pgCommand ?? pgCommand;
  try {
    await phase('preflight');
    const admin = await connect(input.admin), source = await connect(input.source, true);
    for (const client of [admin, source]) {
      const version = Number((await client.query('SHOW server_version_num')).rows[0]?.server_version_num);
      if (!(version >= 170000 && version < 180000)) fail('POSTGRES_17_REQUIRED');
    }
    for (const binary of [input.pgDump ?? 'pg_dump', input.pgRestore ?? 'pg_restore']) {
      if (!/PostgreSQL\) 17\./.test((await command(binary, input.admin, ['--version'])).stdout)) fail('POSTGRES_17_BINARIES_REQUIRED');
    }
    for (const domain of Object.values(domains)) {
      if ((await admin.query('SELECT oid FROM pg_database WHERE datname=$1', [domain.database])).rows.length
        || (await admin.query('SELECT oid FROM pg_roles WHERE rolname=ANY($1::text[])', [[domain.ddlOwner, domain.user]])).rows.length) fail('TARGET_ALREADY_EXISTS');
    }
    await phase('source-snapshot');
    await source.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
    for (const owner of OWNERS) {
      const rows = (await source.query(`SELECT source_sha256,report FROM ${id(input.targets[owner])}.migration_receipt`)).rows;
      if (rows.length !== 1 || rows[0].source_sha256 !== expectedSourceSha256
        || rows[0].report?.committed !== true || rows[0].report?.history?.evidenceSha256 !== hash(historicalCourses)) fail('SOURCE_RECEIPT_MISMATCH');
    }
    const snapshotId = (await source.query('SELECT pg_export_snapshot() AS id')).rows[0]?.id;
    if (typeof snapshotId !== 'string' || !/^[0-9A-Fa-f-]+$/.test(snapshotId)) fail('SOURCE_SNAPSHOT_FAILED');
    receipt.consistentSourceSnapshot = true; await save();
    // All archives share the same MVCC snapshot; this connection stays open until every dump completes.
    for (const owner of OWNERS) {
      await phase(`dump-${owner}`);
      const archive = path.join(artifactDirectory, `${owner}.dump`);
      await writeNew(archive, '');
      await command(input.pgDump ?? 'pg_dump', input.source, ['--format=custom', '--no-owner', '--no-acl',
        '--strict-names', '--schema', input.targets[owner], '--snapshot', snapshotId, '--file', archive], { readOnly: true });
      const fd = await open(archive, constants.O_RDONLY | constants.O_NOFOLLOW);
      try { await fd.sync(); } finally { await fd.close(); }
    }
    await source.query('COMMIT');
    await admin.query("SET password_encryption = 'scram-sha-256'");
    for (const owner of OWNERS) {
      const domain = domains[owner], status = receipt.domains[owner];
      status.roleCreation = 'attempting'; await phase(`create-roles-${owner}`);
      await admin.query(`CREATE ROLE ${id(domain.ddlOwner)} NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOREPLICATION NOBYPASSRLS`);
      await admin.query(`CREATE ROLE ${id(domain.user)} LOGIN PASSWORD '${domain.password}' NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOREPLICATION NOBYPASSRLS`);
      status.roleCreation = 'created'; status.databaseCreation = 'attempting'; await phase(`create-database-${owner}`);
      await admin.query(`CREATE DATABASE ${id(domain.database)} OWNER ${id(domain.ddlOwner)} TEMPLATE template0 ALLOW_CONNECTIONS false`);
      status.databaseCreation = 'created'; await phase(`restrict-database-${owner}`);
      await admin.query(`REVOKE ALL ON DATABASE ${id(domain.database)} FROM PUBLIC`);
      await admin.query(`GRANT CONNECT ON DATABASE ${id(domain.database)} TO ${id(domain.user)}`);
      await admin.query(`ALTER DATABASE ${id(domain.database)} ALLOW_CONNECTIONS true`);
      const targetConfig = { ...input.admin, database: domain.database };
      const ddl = await connect(targetConfig);
      await ddl.query(`SET ROLE ${id(domain.ddlOwner)}`);
      await ddl.query('REVOKE ALL ON SCHEMA public FROM PUBLIC');
      // Preserve even the empty template schema: no DROP is needed for remapping.
      await ddl.query('ALTER SCHEMA public RENAME TO delivery_empty_public');
      await phase(`restore-${owner}`);
      await command(input.pgRestore ?? 'pg_restore', targetConfig, ['--dbname', domain.database, '--role', domain.ddlOwner,
        '--single-transaction', '--exit-on-error', '--no-owner', '--no-acl', path.join(artifactDirectory, `${owner}.dump`)]);
      await ddl.query(`ALTER SCHEMA ${id(input.targets[owner])} RENAME TO public`);
      await ddl.query('REVOKE ALL ON SCHEMA public FROM PUBLIC');
      await ddl.query('REVOKE ALL ON ALL TABLES IN SCHEMA public FROM PUBLIC');
      await ddl.query('REVOKE ALL ON ALL SEQUENCES IN SCHEMA public FROM PUBLIC');
      await ddl.query('REVOKE ALL ON ALL FUNCTIONS IN SCHEMA public FROM PUBLIC');
      await ddl.query(`GRANT USAGE ON SCHEMA public TO ${id(domain.user)}`);
      await ddl.query(`GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO ${id(domain.user)}`);
      await ddl.query(`GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO ${id(domain.user)}`);
      await ddl.query('ALTER DEFAULT PRIVILEGES REVOKE EXECUTE ON FUNCTIONS FROM PUBLIC');
      await phase(`verify-${owner}`);
      // Runtime readback takes SELECT FOR SHARE locks; PG forbids those in READ ONLY.
      // This is a new target database. Source sessions and dumps remain read-only.
      const reader = await connect(runtime[owner]);
      const identity = (await reader.query(`SELECT current_database() AS database,current_user AS username,
        r.rolsuper,r.rolcreatedb,r.rolcreaterole,r.rolreplication,r.rolbypassrls,
        pg_has_role(current_user,$1,'MEMBER') AS owner_member,
        has_database_privilege(current_user,current_database(),'CREATE') AS can_create,
        has_schema_privilege(current_user,'public','CREATE') AS schema_create
        FROM pg_roles r WHERE r.rolname=current_user`, [domain.ddlOwner])).rows[0];
      if (!identity || identity.database !== domain.database || identity.username !== domain.user
        || ['rolsuper','rolcreatedb','rolcreaterole','rolreplication','rolbypassrls','owner_member','can_create','schema_create'].some(k => identity[k] !== false)) fail('RUNTIME_PRIVILEGE_CHECK_FAILED');
      const verified = await (dependencies.verifyOwnerSnapshot ?? verifyOwnerSnapshot)({ client: reader, owner, snapshot, historicalCourses, key, keyId });
      if (verified.owner !== owner || verified.sourceSha256 !== expectedSourceSha256 || verified.fullFieldReadback !== true) fail('OWNER_READBACK_NOT_VERIFIED');
      status.fullFieldReadback = true; await save();
    }
    receipt.state = 'succeeded'; receipt.fullFieldReadback = true; await phase('complete');
    return { state: 'succeeded', receiptPath, credentialsPath, domains: receipt.domains, fullFieldReadback: true,
      runtimeReady: false, productionEligible: false, autoCutover: false };
  } catch (error) {
    receipt.state = 'failed';
    receipt.safeCode = error instanceof DeliveryFailure ? error.code : `DELIVERY_${receipt.phase.toUpperCase().replaceAll('-', '_')}_FAILED`;
    try { await save(); } catch { throw new DeliveryFailure('FAILED_RECEIPT_UPDATE_FAILED_INSPECT_PREVIOUS_RECEIPT', receiptPath); }
    throw new DeliveryFailure(receipt.safeCode, receiptPath);
  } finally {
    for (const client of clients) { try { await client.end(); } catch { /* Retain all artifacts and targets. */ } }
  }
}
