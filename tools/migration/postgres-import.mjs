import { createHash, createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';
import { createRequire } from 'node:module';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { collections, assessRehearsal, historyEvidence } from '../../apps/server/scripts/migration/audit-snapshot.mjs';
import { loadMigrationModule } from './postgres-runtime.mjs';
import { assessPostgresHistory, terminalHistoryTime, verifyHistoryClassification } from './postgres-history-policy.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const require = createRequire(path.join(root, 'apps/server/package.json'));
export const OWNERS = Object.freeze(['platform', 'course', 'coach', 'device', 'asset']);
export const SOURCE_COLLECTIONS = Object.freeze([...collections]);
export const DOMAIN_COLLECTIONS = Object.freeze({
  platform: ['venues', 'users', 'authSessions'],
  course: ['coursePackages', 'actionTypes', 'lessonTypes', 'actions', 'courses', 'templates', 'schedules'],
  coach: ['playbackSessions'], device: ['tvScreens'], asset: ['media', 'appPackages']
});
export const DOMAIN_DDL = Object.freeze({
  platform: ['platform-auth/schema.sql'],
  course: ['course-catalog/001-course-packages.sql', 'course-schedules/001-course-schedules.sql', 'course-content/001-course-content.sql', 'course-catalog/002-course-package-references.sql'],
  coach: ['outbox/001-outbox.sql', 'coach-control/001-coach-control.sql'],
  device: ['outbox/001-outbox.sql', 'device-registry/schema.sql'],
  asset: ['asset-registry/schema.sql']
});
const controls = {
  course_package_order: [{ singleton_id: 1, next_ordinal: '0' }],
  course_schedule_guard: [{ singleton_id: 1, next_ordinal: '0' }],
  content_entity_order: ['actions', 'actionTypes', 'lessonTypes', 'courses', 'templates'].map(entity => ({ entity, next_id: '1', next_ordinal: '0' })),
  asset_registry_generation: [{ singleton: 1, revision: '0' }]
};
const metadataDDL = `
CREATE TABLE migration_receipt (singleton boolean PRIMARY KEY CHECK(singleton), source_sha256 text NOT NULL, report jsonb NOT NULL);
CREATE TABLE migration_source_shapes (collection text NOT NULL, ordinal integer NOT NULL, record_id jsonb NOT NULL, fields jsonb NOT NULL, PRIMARY KEY(collection,ordinal));
CREATE TABLE migration_preserved_fields (collection text NOT NULL, ordinal integer NOT NULL, field text NOT NULL, envelope jsonb NOT NULL, PRIMARY KEY(collection,ordinal,field));
CREATE TABLE migration_playback_history (source_id jsonb PRIMARY KEY, ordinal integer NOT NULL UNIQUE,
  state text NOT NULL CHECK(state IN ('ENDED','TERMINATED')), terminal_at_ms bigint NOT NULL CHECK(terminal_at_ms>0), original_namespace text NOT NULL,
  preservation_policy text NOT NULL, reason_codes jsonb NOT NULL, source_record_sha256 text NOT NULL);
REVOKE ALL ON migration_receipt, migration_source_shapes, migration_preserved_fields, migration_playback_history FROM PUBLIC;`;

export class ImportFailure extends Error {
  constructor(code, report) { super(code); this.code = code; this.report = report; }
}
const fail = code => { throw new ImportFailure(code); };
const json = value => JSON.stringify(value);
function canonical(value) {
  if (Array.isArray(value)) return value.map(canonical);
  if (value && typeof value === 'object') return Object.fromEntries(Object.keys(value).sort().map(k => [k, canonical(value[k])]));
  return value;
}
const equal = (a, b) => json(canonical(a)) === json(canonical(b));
const hash = value => createHash('sha256').update(json(value)).digest('hex');
function identifier(value) {
  if (typeof value !== 'string' || !/^[a-z][a-z0-9_]{0,62}$/.test(value) || value === 'public' || value.startsWith('pg_')) fail('INVALID_TARGET_SCHEMA');
  return `"${value}"`;
}
function targetsChecked(targets) {
  if (!targets || !equal(Object.keys(targets).sort(), [...OWNERS].sort()) || new Set(Object.values(targets)).size !== 5) fail('EXPLICIT_FIVE_DISTINCT_SCHEMAS_REQUIRED');
  OWNERS.forEach(owner => identifier(targets[owner])); return targets;
}
function validateJSON(value, seen = new Set()) {
  if (value === null || ['string', 'boolean'].includes(typeof value) || typeof value === 'number' && Number.isFinite(value)) return;
  if (!value || typeof value !== 'object' || seen.has(value) || !Array.isArray(value) && ![Object.prototype, null].includes(Object.getPrototypeOf(value))) fail('INVALID_SOURCE_JSON');
  seen.add(value);
  for (const child of Object.values(value)) validateJSON(child, seen);
  seen.delete(value);
}

/** Report contains counts/field counts only, never source values, identities or credentials. */
export function buildManifest(snapshot, options = {}) {
  validateJSON(snapshot);
  if (!snapshot || Array.isArray(snapshot) || !equal(Object.keys(snapshot).sort(), [...collections].sort()) || collections.some(k => !Array.isArray(snapshot[k]))) fail('EXPLICIT_FOURTEEN_COLLECTIONS_REQUIRED');
  const cutoff = options.cutoff ?? Date.now();
  const historicalCourses = options.historicalCourses ?? [];
  validateJSON(historicalCourses);
  if (!Array.isArray(historicalCourses)) fail('INVALID_HISTORY_EVIDENCE');
  const { audit, preservation } = assessPostgresHistory(snapshot, historyEvidence(historicalCourses), cutoff, options.exceptionManifest, options.historyPolicy);
  const manifest = {
    schemaVersion: 1, backend: 'postgresql', sourceSha256: hash(snapshot), sourceHashEncoding: 'JSON.stringify(parsedSnapshot)',
    topology: 'single-database-five-schemas', mode: 'empty-only', importOrder: [...OWNERS], auditCutoffMs: cutoff,
    historyPreservation: preservation,
    collectionOrder: Object.values(DOMAIN_COLLECTIONS).flat(),
    sourceProvenanceAuthenticated: false, resourceBytesVerified: false, productionEligible: false,
    autoCutover: false, audit: { eligible: audit.eligible, issues: audit.issues, preserved: audit.preserved,
      approvalManifestSha256: audit.approvalManifestSha256 },
    history: { evidenceRecords: historicalCourses.length, policy: 'preserve-reference-not-live-course', evidenceSha256: hash(historicalCourses) },
    importerLimitations: {
      coach: ['Approved past terminal playback without a venue is encrypted fieldwise in migration_playback_history; never active runtime state.', 'Missing live session fields are rejected, not defaulted.', 'Course-package reservation claims require owner backfill before cutover.'],
      asset: ['Metadata only: media/APK bytes and checksums require independent resource verification.'],
      platform: ['Source null/missing distinctions must survive readback; unsupported normalization fails closed.'],
      course: ['Unknown fields use existing owner extension storage, not a new encrypted credential store.']
    },
    domains: Object.fromEntries(OWNERS.map(owner => [owner, { collections: Object.fromEntries(DOMAIN_COLLECTIONS[owner].map(name => [name, {
      rows: snapshot[name].length, fields: snapshot[name].reduce((n, row) => n + Object.keys(row ?? {}).length, 0)
    }])), originalIds: 'pending', unknownFields: 'pending', credentials: 'pending', readback: 'pending' }]))
  };
  return manifest;
}

/** Explicit DDL phase only. No startup invocation; existing schemas are never changed. */
export async function initializeTargetSchemas(client, targets, { confirmCreate = false } = {}) {
  targetsChecked(targets);
  if (confirmCreate !== true) fail('EXPLICIT_SCHEMA_CREATE_CONFIRMATION_REQUIRED');
  await client.query('BEGIN');
  try {
    for (const owner of OWNERS) {
      const schema = identifier(targets[owner]);
      await client.query(`CREATE SCHEMA ${schema}`);
      await client.query(`SET LOCAL search_path TO ${schema}, pg_catalog`);
      for (const relative of DOMAIN_DDL[owner]) await client.query(await readFile(path.join(root, 'apps/server/src/services', relative), 'utf8'));
      await client.query(metadataDDL);
    }
    await client.query('COMMIT');
  } catch (error) { await client.query('ROLLBACK'); throw error; }
}

function protection(key, keyId) {
  if (!(key instanceof Uint8Array) || key.byteLength !== 32 || typeof keyId !== 'string' || !keyId.trim()) fail('EXPLICIT_PRESERVATION_KEY_REQUIRED');
  const aad = address => Buffer.from(json(['infini-postgres-import-v1', keyId, ...address]));
  return {
    seal(address, value) {
      const iv = randomBytes(12), cipher = createCipheriv('aes-256-gcm', key, iv); cipher.setAAD(aad(address));
      const data = Buffer.concat([cipher.update(json(value), 'utf8'), cipher.final()]);
      return { version: 1, keyId, iv: iv.toString('base64'), tag: cipher.getAuthTag().toString('base64'), data: data.toString('base64') };
    },
    open(address, value) {
      if (value.version !== 1 || value.keyId !== keyId) fail('PRESERVATION_KEY_MISMATCH');
      const decipher = createDecipheriv('aes-256-gcm', key, Buffer.from(value.iv, 'base64')); decipher.setAAD(aad(address)); decipher.setAuthTag(Buffer.from(value.tag, 'base64'));
      return JSON.parse(Buffer.concat([decipher.update(Buffer.from(value.data, 'base64')), decipher.final()]).toString('utf8'));
    }
  };
}

async function lockEmptySchemas(client, targets) {
  for (const owner of OWNERS) {
    const schema = targets[owner];
    await client.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))', [`infini:full-import:${schema}`]);
    const tables = (await client.query(`SELECT tablename FROM pg_tables WHERE schemaname=$1 ORDER BY tablename`, [schema])).rows;
    if (!tables.some(t => t.tablename === 'migration_receipt')) fail('EXPLICIT_DDL_PHASE_REQUIRED');
    for (const { tablename } of tables) {
      const table = `${identifier(schema)}.${identifier(tablename)}`;
      await client.query(`LOCK TABLE ${table} IN ACCESS EXCLUSIVE MODE`);
      if (Object.hasOwn(controls, tablename)) {
        const actual = (await client.query(`SELECT * FROM ${table}`)).rows;
        if (!equal(actual.map(canonical).sort((a,b) => json(a).localeCompare(json(b))), controls[tablename].map(canonical).sort((a,b) => json(a).localeCompare(json(b))))) fail('TARGET_NOT_EMPTY');
      } else if ((await client.query(`SELECT 1 FROM ${table} LIMIT 1`)).rowCount) fail('TARGET_NOT_EMPTY');
    }
  }
}

async function storeShapes(tx, collection, records) {
  for (const [ordinal, record] of records.entries()) await tx.query(
    'INSERT INTO migration_source_shapes(collection,ordinal,record_id,fields) VALUES($1,$2,$3::jsonb,$4::jsonb)',
    [collection, ordinal, json(record[collection === 'tvScreens' ? 'deviceId' : 'id']), json(Object.keys(record))]);
}

/** One borrowed connection/one transaction. Adapters cannot commit or open their own pools. */
export async function importSnapshot({ client, targets, snapshot, expectedSourceSha256, key, keyId,
  mode, historicalCourses = [], exceptionManifest, cutoff, historyPolicy, adapters: injectedAdapters }) {
  targetsChecked(targets);
  if (mode !== 'empty-only') fail('EXPLICIT_EMPTY_ONLY_REQUIRED');
  const source = structuredClone(snapshot);
  const manifest = buildManifest(source, { historicalCourses, exceptionManifest, cutoff, historyPolicy });
  if (expectedSourceSha256 !== manifest.sourceSha256) fail('SOURCE_DIGEST_CONFIRMATION_REQUIRED');
  if (!manifest.audit.eligible) throw new ImportFailure('SOURCE_AUDIT_REJECTED', manifest);
  const codec = protection(key, keyId);
  const adapters = injectedAdapters ?? await loadDomainAdapters({ key, keyId });
  const report = { ...manifest, state: 'not-started', committed: false, rollback: 'not-needed',
    sequenceGapsPossible: true, remainingGates: ['authenticated-source-provenance', 'resource-byte-integrity', 'backup-restore-rehearsal', 'course-package-reference-reservation-backfill', 'independent-owner-database-delivery', 'production-authorization'] };
  await client.query('BEGIN');
  let committing = false;
  try {
    await client.query("SET LOCAL lock_timeout = '5s'");
    await client.query("SET LOCAL statement_timeout = '60s'");
    const version = Number((await client.query('SHOW server_version_num')).rows[0].server_version_num);
    if (version < 170000 || version >= 180000) fail('POSTGRES_17_REQUIRED');
    await lockEmptySchemas(client, targets);
    for (const owner of OWNERS) {
      report.activeDomain = owner;
      const schema = identifier(targets[owner]);
      await client.query(`SET LOCAL search_path TO ${schema}, pg_catalog`);
      const tx = { query: (sql, params) => {
        if (!/^\s*(SELECT|INSERT|UPDATE|DELETE|WITH)\b/i.test(sql)) fail('DOMAIN_TRANSACTION_CONTROL_FORBIDDEN');
        return client.query({ text: sql, values: params ?? [], queryMode: 'extended' });
      } };
      const uow = { transaction: work => work(tx) };
      const adapter = adapters[owner];
      if (!adapter?.import || !adapter?.read) fail('DOMAIN_IMPORTER_UNAVAILABLE');
      await adapter.import({ uow, tx, snapshot: source, codec, cutoff: manifest.auditCutoffMs, preservation: manifest.historyPreservation });
      if (hash(source) !== manifest.sourceSha256) fail('SOURCE_MUTATED_BY_IMPORTER');
      for (const collection of DOMAIN_COLLECTIONS[owner]) await storeShapes(tx, collection, source[collection]);
      if (owner === 'course') {
        // Backup course records are audit evidence, not new active course rows.
        for (const [ordinal, record] of historicalCourses.entries()) for (const [field, value] of Object.entries(record)) {
          await tx.query('INSERT INTO migration_preserved_fields(collection,ordinal,field,envelope) VALUES($1,$2,$3,$4::jsonb)',
            ['historicalCourses', ordinal, field, json(codec.seal(['historicalCourses', ordinal, field], value))]);
        }
        await verifyHistory(tx, codec, historicalCourses);
      }
      const restored = await adapter.read({ uow, tx, codec });
      if (adapter.verifyRuntime) await adapter.verifyRuntime({ uow, tx, snapshot: source, preservation: manifest.historyPreservation });
      for (const collection of DOMAIN_COLLECTIONS[owner]) {
        if (!equal(source[collection], restored[collection])) fail('FULL_FIELD_READBACK_MISMATCH');
      }
      report.domains[owner] = { ...report.domains[owner], originalIds: 'verified', unknownFields: 'verified', credentials: owner === 'platform' || owner === 'device' ? 'verified-preserved' : 'not-applicable', readback: 'all-source-fields-verified' };
    }
    await client.query('SET CONSTRAINTS ALL IMMEDIATE');
    delete report.activeDomain;
    report.state = 'verified';
    for (const owner of OWNERS) await client.query(`INSERT INTO ${identifier(targets[owner])}.migration_receipt VALUES(true,$1,$2::jsonb)`, [manifest.sourceSha256, json({ ...report, state: 'committed', committed: true })]);
    committing = true;
    await client.query('COMMIT');
    report.state = 'committed'; report.committed = true;
    return report;
  } catch (error) {
    report.state = committing ? 'commit-outcome-unknown' : 'failed';
    try { await client.query('ROLLBACK'); report.rollback = committing ? 'commit-outcome-unknown' : 'completed'; }
    catch { report.rollback = 'failed'; }
    // PostgreSQL detail and source row values must never leak into public reports.
    const code = error instanceof ImportFailure ? error.code : 'IMPORT_OR_READBACK_FAILED';
    throw new ImportFailure(code, report);
  }
}

async function shapes(tx, collection) {
  return (await tx.query('SELECT ordinal,record_id,fields FROM migration_source_shapes WHERE collection=$1 ORDER BY ordinal', [collection])).rows;
}
const shape = (fields, value) => Object.fromEntries(fields.filter(field => Object.hasOwn(value, field)).map(field => [field, value[field]]));
const namespace = value => typeof value === 'string' ? value.trim().toLowerCase() : '';
function orphanPlayback(snapshot, session) {
  return !snapshot.venues.some(venue => namespace(venue.accountNamespace) === namespace(session.accountNamespace));
}
function terminalAt(session) {
  return terminalHistoryTime(session);
}
function archivePlayback(snapshot, session, ordinal, preservation) {
  return preservation ? preservation.decisions.some(d => d.ordinal === ordinal && d.approved) : orphanPlayback(snapshot, session);
}

/** Fresh-connection verification. Source values are compared in memory, never logged.
 * Source shape metadata is durable, so readback is not dependent on importer memory. */
export async function verifyImportedSnapshot({ client, targets, snapshot, historicalCourses = [], key, keyId }) {
  targetsChecked(targets); validateJSON(snapshot);
  const codec = protection(key, keyId), adapters = await loadDomainAdapters({ key, keyId });
  await client.query('BEGIN ISOLATION LEVEL REPEATABLE READ');
  try {
    for (const owner of OWNERS) {
      await client.query(`SET LOCAL search_path TO ${identifier(targets[owner])}, pg_catalog`);
      const receipt = (await client.query('SELECT source_sha256,report FROM migration_receipt')).rows;
      if (receipt.length !== 1 || receipt[0].source_sha256 !== hash(snapshot) || receipt[0].report.history.evidenceSha256 !== hash(historicalCourses)) fail('IMPORT_RECEIPT_MISMATCH');
      const tx = { query: (sql, values) => {
        if (!/^\s*SELECT\b/i.test(sql)) fail('READBACK_WRITE_FORBIDDEN');
        return client.query({ text: sql, values: values ?? [], queryMode: 'extended' });
      } };
      const uow = { transaction: work => work(tx) };
      const result = await adapters[owner].read({ tx, uow, codec });
      if (adapters[owner].verifyRuntime) await adapters[owner].verifyRuntime({ tx, uow, snapshot, preservation: receipt[0].report.historyPreservation });
      for (const collection of DOMAIN_COLLECTIONS[owner]) {
        if (!equal(snapshot[collection], result[collection])) fail('FULL_FIELD_READBACK_MISMATCH');
      }
      if (owner === 'course') await verifyHistory(tx, codec, historicalCourses);
    }
    await client.query('COMMIT');
    return { verified: true, collections: collections.length, sourceSha256: hash(snapshot), fullFieldReadback: true };
  } catch (error) {
    await client.query('ROLLBACK');
    throw new ImportFailure(error instanceof ImportFailure ? error.code : 'READBACK_FAILED');
  }
}

async function verifyHistory(tx, codec, historicalCourses) {
  const restored = historicalCourses.map(() => ({}));
  for (const row of (await tx.query("SELECT ordinal,field,envelope FROM migration_preserved_fields WHERE collection='historicalCourses' ORDER BY ordinal,field")).rows) {
    if (!restored[row.ordinal]) fail('HISTORY_READBACK_MISMATCH');
    Object.defineProperty(restored[row.ordinal], row.field, { enumerable: true, value: codec.open(['historicalCourses', row.ordinal, row.field], row.envelope) });
  }
  if (!equal(restored, historicalCourses)) fail('HISTORY_READBACK_MISMATCH');
}

/** Delivered owner database: runtime services use public, not staging search paths. */
export async function verifyOwnerSnapshot({ client, owner, snapshot, historicalCourses = [], key, keyId }) {
  if (!OWNERS.includes(owner)) fail('INVALID_OWNER');
  const codec = protection(key, keyId), adapters = await loadDomainAdapters({ key, keyId });
  await client.query('BEGIN ISOLATION LEVEL REPEATABLE READ');
  try {
    await client.query('SET LOCAL search_path TO public,pg_catalog');
    const receipt = (await client.query('SELECT source_sha256,report FROM migration_receipt')).rows;
    if (receipt.length !== 1 || receipt[0].source_sha256 !== hash(snapshot) || receipt[0].report.history.evidenceSha256 !== hash(historicalCourses)) fail('IMPORT_RECEIPT_MISMATCH');
    const tx = { query: (text, values) => { if (!/^\s*SELECT\b/i.test(text)) fail('READBACK_WRITE_FORBIDDEN'); return client.query({ text, values: values ?? [], queryMode: 'extended' }); } };
    const uow = { transaction: work => work(tx) };
    const value = await adapters[owner].read({ tx, uow, codec });
    if (adapters[owner].verifyRuntime) await adapters[owner].verifyRuntime({ tx, uow, snapshot, preservation: receipt[0].report.historyPreservation });
    for (const collection of DOMAIN_COLLECTIONS[owner]) if (!equal(snapshot[collection], value[collection])) fail('FULL_FIELD_READBACK_MISMATCH');
    if (owner === 'course') await verifyHistory(tx, codec, historicalCourses);
    await client.query('COMMIT');
    return { owner, sourceSha256: hash(snapshot), fullFieldReadback: true };
  } catch (error) { await client.query('ROLLBACK'); throw new ImportFailure(error instanceof ImportFailure ? error.code : 'OWNER_READBACK_FAILED'); }
}

async function sourceModule(relative) {
  return loadMigrationModule(relative);
}

/** Phase two, explicitly AFTER source import commit. Owner protocol reserves remotely
 * before attaching locally; an uncertain outcome retains the deletion guard. It is
 * intentionally not advertised as one atomic transaction or automatic compensation. */
export async function backfillImportedReferences({ client, targets, expectedSourceSha256, confirmOffline = false }) {
  targetsChecked(targets);
  if (confirmOffline !== true || !/^[a-f0-9]{64}$/.test(expectedSourceSha256 ?? '')) fail('EXPLICIT_OFFLINE_BACKFILL_CONFIRMATION_REQUIRED');
  let busy = false;
  const unit = owner => ({ async transaction(work) {
    if (busy) fail('NESTED_MIGRATION_TRANSACTION_FORBIDDEN'); busy = true;
    let committing = false;
    try {
      await client.query('BEGIN');
      await client.query(`SET LOCAL search_path TO ${identifier(targets[owner])}, pg_catalog`);
      const result = await work({ query: (text, values) => client.query({ text, values: values ?? [], queryMode: 'extended' }) });
      committing = true; await client.query('COMMIT'); return result;
    } catch (error) {
      try { await client.query('ROLLBACK'); } catch { committing = true; }
      const failure = new ImportFailure('REFERENCE_TRANSACTION_FAILED');
      failure.outcome = committing ? 'unknown' : 'not-committed'; throw failure;
    } finally { busy = false; }
  } });
  const course = unit('course'), coach = unit('coach');
  const report = { sourceImportCommitted: false, phase: 'reference-reservation-backfill', autoCutover: false,
    productionEligible: false, attached: 0, verifiedBindings: 0, state: 'pending' };
  try {
    for (const owner of OWNERS) await unit(owner).transaction(async tx => {
      const receipts = (await tx.query('SELECT source_sha256 FROM migration_receipt')).rows;
      if (receipts.length !== 1 || receipts[0].source_sha256 !== expectedSourceSha256) fail('IMPORT_RECEIPT_MISMATCH');
    });
    report.sourceImportCommitted = true;
    const { DurableCoursePackageReferences } = await sourceModule('course-catalog/references.ts');
    const { reserveImportedCoachBindings } = await sourceModule('coach-control/references.ts');
    const references = new DurableCoursePackageReferences(course);
    const port = { reserve: async input => { await references.reserveReference(input); },
      release: async (input, reason) => { await references.releaseReference(input, reason); } };
    const venues = await coach.transaction(async tx => (await tx.query('SELECT venue_id FROM coach_venues ORDER BY venue_id')).rows);
    for (const venue of venues) report.attached += await reserveImportedCoachBindings(coach, port, venue.venue_id);
    const bindings = await coach.transaction(async tx => (await tx.query('SELECT venue_id,package_id,reservation_operation_id FROM coach_bindings ORDER BY venue_id,sort_order')).rows);
    for (const binding of bindings) {
      if (!binding.reservation_operation_id) fail('REFERENCE_FENCE_READBACK_FAILED');
      await course.transaction(async tx => {
        const row = (await tx.query('SELECT package_id,state FROM course_package_references WHERE owner_id=$1 AND operation_id=$2', [binding.venue_id, binding.reservation_operation_id])).rows[0];
        if (!row || Number(row.package_id) !== Number(binding.package_id) || !['reserved', 'confirmed'].includes(row.state)) fail('REFERENCE_FENCE_READBACK_FAILED');
      });
      report.verifiedBindings++;
    }
    report.state = 'verified';
    for (const owner of OWNERS) await unit(owner).transaction(tx => tx.query(
      `UPDATE migration_receipt SET report=jsonb_set(jsonb_set(report,'{referenceReservationBackfill}',$1::jsonb),
      '{remainingGates}',(report->'remainingGates') - 'course-package-reference-reservation-backfill') WHERE source_sha256=$2`, [json(report), expectedSourceSha256]));
    return report;
  } catch {
    report.state = 'incomplete'; report.automaticRollback = false; report.reconciliationRequired = true;
    throw new ImportFailure('REFERENCE_BACKFILL_INCOMPLETE', report);
  }
}

/** Uses the real owner importers. No JSON store, HTTP business writes, seed or fake actor. */
export async function loadDomainAdapters({ key, keyId }) {
  const load = sourceModule;
  const platform = { ...await load('platform-auth/postgres-legacy-import.ts'), ...await load('platform-auth/protected-fields.ts') };
  const platformModel = await load('platform-auth/shared.ts');
  const { CoursePackageRepository } = await load('course-catalog/repository.ts');
  const { CourseContentRepository } = await load('course-content/repository.ts');
  const { loadContentTransaction } = await load('course-content/postgres-store.ts');
  const { ScheduleRepository, ScheduleTransaction } = await load('course-schedules/repository.ts');
  const { AssetRegistryRepository } = await load('asset-registry/repository.ts');
  const { decodeRecord, MEDIA_FIELDS, PACKAGE_FIELDS } = await load('asset-registry/record.ts');
  const { PostgresDeviceImporter } = await load('device-registry/import.ts');
  const deviceModel = await load('device-registry/model.ts');
  const { importCoachVenue } = await load('coach-control/import.ts');
  const { SESSION_COLUMNS, readSession, lockVenue } = await load('coach-control/storage.ts');
  const protection = new platform.AesGcmProtectedFields(key, keyId);
  const deviceProtection = new deviceModel.DeviceCredentialProtection(key, keyId);
  // This capability exists only in this explicit offline call, never from an HTTP actor.
  const capability = Object.freeze({});
  const permission = { authorize: async (actor, action) => actor === capability && action === 'import' };
  const noDelete = { withDeletionGuard: async () => fail('MIGRATION_DELETE_FORBIDDEN') };
  return {
    platform: {
      import: ({ uow, snapshot }) => new platform.PostgresLegacySessionImporter(uow, protection).importSnapshot(snapshot),
      async verifyRuntime({ tx, snapshot }) {
        for (const [collection, table] of [['users', 'users'], ['authSessions', 'auth_sessions'], ['venues', 'venues']]) {
          if (Number((await tx.query(`SELECT count(*) AS count FROM ${table}`)).rows[0].count) !== snapshot[collection].length) fail('PLATFORM_RUNTIME_ROW_COUNT_MISMATCH');
        }
        for (const user of snapshot.users) {
          const clients = (await tx.query('SELECT client FROM user_client_grants WHERE user_id=$1 ORDER BY ordinal', [user.id])).rows.map(r => r.client);
          const packages = (await tx.query('SELECT course_package_id FROM user_package_grants WHERE user_id=$1 ORDER BY ordinal', [user.id])).rows.map(r => Number(r.course_package_id));
          const expectedPackages = Array.isArray(user.coursePackageIds) ? [...new Set(user.coursePackageIds.map(Number).filter(n => Number.isFinite(n) && n > 0))] : [];
          const row = (await tx.query('SELECT role,user_type,create_time FROM users WHERE id=$1', [user.id])).rows[0];
          const role = platformModel.trim(user.role) || (['13689547720', 'zhiyou'].includes(platformModel.trim(user.username)) ? 'superadmin' : 'venue');
          if (!equal(clients, platformModel.normalizedClients(user.allowedClients)) || !equal(packages, expectedPackages) || row?.role !== role || row.user_type !== (user.userType ?? null) || row.create_time !== (user.createTime ?? null)) fail('PLATFORM_RUNTIME_GRANTS_MISMATCH');
          const binding = (await tx.query('SELECT venue_id,role FROM user_venue_grants WHERE user_id=$1', [user.id])).rows;
          if (user.venueId ? binding.length !== 1 || binding[0].venue_id !== user.venueId || binding[0].role !== role : binding.length !== 0) fail('PLATFORM_RUNTIME_VENUE_MISMATCH');
        }
        for (const session of snapshot.authSessions) {
          const row = (await tx.query('SELECT kind,client,created_at_ms,expires_at_ms,refresh_expires_at_ms FROM auth_sessions WHERE id=$1', [session.id])).rows[0];
          const browser = session.kind === 'browser';
          if (!row || row.kind !== (browser ? 'browser' : 'bearer') || row.client !== (browser ? session.client ?? session.browserClient : platformModel.legacySessionClient(session.client)) ||
            Number(row.created_at_ms) !== Date.parse(session.createTime) || Number(row.expires_at_ms) !== Date.parse(session.expiresAt) || Number(row.refresh_expires_at_ms) !== Date.parse(session.refreshExpiresAt)) fail('PLATFORM_RUNTIME_SESSION_MISMATCH');
        }
        for (const venue of snapshot.venues) {
          const row = (await tx.query('SELECT account_namespace,theme_config FROM venues WHERE id=$1', [venue.id])).rows[0];
          if (!row || row.account_namespace !== venue.accountNamespace.trim().toLowerCase() || !equal(row.theme_config, venue.themeConfig ?? {})) fail('PLATFORM_RUNTIME_PROFILE_MISMATCH');
        }
      },
      async read({ uow, tx }) {
        const importer = new platform.PostgresLegacySessionImporter(uow, protection);
        const result = {};
        for (const collection of DOMAIN_COLLECTIONS.platform) {
          result[collection] = [];
          for (const meta of await shapes(tx, collection)) {
            const id = meta.record_id;
            const table = collection === 'authSessions' ? 'auth_sessions' : collection;
            const row = (await tx.query(`SELECT * FROM ${table} WHERE id=$1`, [id])).rows[0];
            if (!row) fail('PLATFORM_ROW_MISSING');
            let value;
            if (collection === 'users') {
              const credential = (await tx.query('SELECT * FROM user_credentials WHERE user_id=$1', [id])).rows[0];
              value = { id: Number(row.id), username: row.username, nickname: row.nickname, avatar: row.avatar, gender: row.gender,
                accountNamespace: row.account_namespace, environmentLabel: row.environment_label, role: row.role, venueId: row.venue_id,
                lastLoginTime: row.last_login_time, userType: row.user_type, createTime: row.create_time, passwordDigest: credential?.password_digest };
              if (credential?.password_plain_envelope) value.passwordPlain = protection.open({ entity: 'users', id, field: 'passwordPlain' }, credential.password_plain_envelope);
            } else if (collection === 'venues') value = { id: row.id, name: row.name, createTime: row.create_time, updateTime: row.update_time };
            else value = { id: Number(row.id), userId: Number(row.user_id), browserClient: row.browser_client, browserId: row.browser_id,
              browserTokenHash: row.browser_token_hash, accessToken: row.access_token, refreshToken: row.refresh_token, tokenType: row.token_type };
            value = { ...value, ...await importer.readPreservedFields(collection, id) };
            result[collection].push(shape(meta.fields, value));
          }
        }
        return result;
      }
    },
    course: {
      async import({ uow, snapshot }) {
        const packages = new CoursePackageRepository(uow, noDelete);
        for (const [index, record] of snapshot.coursePackages.entries()) await packages.insertRecord(record, index);
        const content = new CourseContentRepository(uow);
        for (const entity of ['actionTypes', 'lessonTypes', 'actions', 'courses', 'templates']) await content.importRecords(entity, snapshot[entity], snapshot[entity].map((_, i) => i));
        await new ScheduleRepository(uow).importSchedules(snapshot.schedules);
      },
      async read({ tx }) {
        const { state } = await loadContentTransaction(tx, 'read');
        return { ...state, schedules: await new ScheduleTransaction(tx).records() };
      }
    },
    asset: {
      import: ({ uow, snapshot }) => new AssetRegistryRepository(uow).importRecords(snapshot.media, snapshot.appPackages),
      async read({ tx }) { return {
        media: (await tx.query('SELECT * FROM media_assets ORDER BY source_order')).rows.map(r => decodeRecord(r, MEDIA_FIELDS)),
        appPackages: (await tx.query('SELECT * FROM app_packages ORDER BY source_order')).rows.map(r => decodeRecord(r, PACKAGE_FIELDS))
      }; }
    },
    device: {
      import: ({ uow, snapshot }) => new PostgresDeviceImporter(uow, permission, deviceProtection).importSnapshot(capability, snapshot.tvScreens),
      async verifyRuntime({ tx, snapshot }) {
        if (Number((await tx.query('SELECT count(*) AS count FROM device_screens')).rows[0].count) !== snapshot.tvScreens.length) fail('DEVICE_RUNTIME_ROW_COUNT_MISMATCH');
        for (const source of snapshot.tvScreens) {
          const row = (await tx.query('SELECT s.*,c.pair_digest,c.revoked,c.pair_updated_at FROM device_screens s JOIN device_pair_credentials c ON c.screen_id=s.id WHERE device_id=$1', [source.deviceId])).rows[0];
          if (!row || source.id !== undefined && Number(row.id) !== source.id || source.pairToken && !deviceProtection.matches(source.deviceId, source.pairToken, row.pair_digest)) fail('DEVICE_RUNTIME_IDENTITY_MISMATCH');
          const expected = deviceModel.telemetry(deviceModel.emptyRecord(source.deviceId), source, deviceModel.text(source.lastSeenAt));
          Object.assign(expected, { accountNamespace: deviceModel.namespace(source.accountNamespace), screenNumber: Number(source.screenNumber || 0),
            previousAccountNamespace: deviceModel.namespace(source.previousAccountNamespace), previousScreenNumber: deviceModel.numeric(source.previousScreenNumber),
            boundAt: deviceModel.text(source.boundAt), unboundAt: deviceModel.text(source.unboundAt), lastSeenAt: deviceModel.text(source.lastSeenAt), cacheUpdatedAt: deviceModel.text(source.cacheUpdatedAt) });
          for (const [field, column] of Object.entries(deviceModel.fields)) if (!equal(row[column], expected[field])) fail('DEVICE_RUNTIME_FIELD_MISMATCH');
          if (row.revoked !== (!deviceModel.text(source.pairToken) || source.credentialRevoked === true) || row.pair_updated_at !== deviceModel.text(source.pairUpdatedAt)) fail('DEVICE_RUNTIME_CREDENTIAL_MISMATCH');
          if (source.tvScreenID !== undefined && (row.legacy_tv_screen_id !== String(source.tvScreenID) || row.legacy_tv_screen_id_type !== typeof source.tvScreenID)) fail('DEVICE_RUNTIME_IDENTITY_MISMATCH');
        }
      },
      async read({ uow, tx }) {
        const importer = new PostgresDeviceImporter(uow, permission, deviceProtection);
        const tvScreens = [];
        for (const meta of await shapes(tx, 'tvScreens')) tvScreens.push(await importer.readPreservedSnapshot(capability, meta.record_id));
        return { tvScreens };
      }
    },
    coach: {
      async verifyRuntime({ tx, snapshot, preservation }) {
        try { verifyHistoryClassification(snapshot, preservation); } catch { fail('HISTORY_POLICY_READBACK_MISMATCH'); }
        const archived = (await tx.query('SELECT * FROM migration_playback_history ORDER BY ordinal')).rows;
        const orphans = snapshot.playbackSessions.filter((s, ordinal) => archivePlayback(snapshot, s, ordinal, preservation));
        if (archived.length !== orphans.length || archived.some(row => {
          const source = snapshot.playbackSessions[row.ordinal];
          const decision = preservation?.decisions.find(d => d.ordinal === row.ordinal && d.approved);
          return !source || !archivePlayback(snapshot, source, row.ordinal, preservation) || !equal(source.id, row.source_id) || source.state !== row.state ||
            row.source_record_sha256 !== hash(source) || row.preservation_policy !== (preservation?.policy || 'legacy-reviewed-orphan-v1') ||
            !equal(row.reason_codes, decision?.anomalies || ['orphan.playbackSessions.accountNamespace']) ||
            terminalAt(source) !== Number(row.terminal_at_ms) || source.accountNamespace !== row.original_namespace;
        })) fail('HISTORICAL_PLAYBACK_HEADER_MISMATCH');
        if (Number((await tx.query('SELECT count(*) AS count FROM coach_sessions')).rows[0].count) + archived.length !== snapshot.playbackSessions.length ||
          Number((await tx.query('SELECT count(*) AS count FROM coach_venues')).rows[0].count) !== snapshot.venues.length) fail('COACH_RUNTIME_ROW_COUNT_MISMATCH');
        for (const venue of snapshot.venues) {
          const stored = await lockVenue(tx, venue.id);
          const bindings = (await tx.query('SELECT package_id FROM coach_bindings WHERE venue_id=$1 ORDER BY sort_order', [venue.id])).rows.map(r => Number(r.package_id));
          const live = snapshot.playbackSessions.filter(s => s.accountNamespace === venue.accountNamespace && ['PREVIEW','SCHEDULED','RUNNING','PAUSED'].includes(s.state));
          const current = venue.currentSessionId ?? (live.length === 1 ? live[0].id : null);
          if (!equal(bindings, venue.coursePackageIds ?? []) || stored.activeCoursePackageId !== (venue.activeCoursePackageId ?? 0) || stored.currentSessionId !== current) fail('COACH_VENUE_READBACK_MISMATCH');
        }
      },
      async import({ uow, tx, snapshot, codec, cutoff, preservation }) {
        const consumed = new Set();
        for (const [ordinal, source] of snapshot.playbackSessions.entries()) {
          if (!archivePlayback(snapshot, source, ordinal, preservation)) continue;
          const endedAt = terminalAt(source);
          if (!['ENDED','TERMINATED'].includes(source.state) || !Number.isSafeInteger(endedAt) || endedAt <= 0 || endedAt >= cutoff) fail('UNSAFE_ORPHAN_PLAYBACK_HISTORY');
          const decision = preservation?.decisions.find(d => d.ordinal === ordinal && d.approved);
          await tx.query('INSERT INTO migration_playback_history(source_id,ordinal,state,terminal_at_ms,original_namespace,preservation_policy,reason_codes,source_record_sha256) VALUES($1::jsonb,$2,$3,$4,$5,$6,$7::jsonb,$8)',
            [json(source.id), ordinal, source.state, endedAt, source.accountNamespace, preservation?.policy || 'legacy-reviewed-orphan-v1',
              json(decision?.anomalies || ['orphan.playbackSessions.accountNamespace']), hash(source)]);
          for (const [field, value] of Object.entries(source)) await tx.query('INSERT INTO migration_preserved_fields(collection,ordinal,field,envelope) VALUES($1,$2,$3,$4::jsonb)',
            ['orphanPlaybackSessions', ordinal, field, json(codec.seal(['orphanPlaybackSessions', ordinal, field], value))]);
          consumed.add(ordinal);
        }
        for (const venue of snapshot.venues) {
          if (venue.currentCoursePackageId !== undefined && venue.currentCoursePackageId !== (venue.activeCoursePackageId ?? 0)) fail('COACH_CURRENT_PACKAGE_POLICY_REQUIRED');
          const sessions = [];
          for (const [ordinal, source] of snapshot.playbackSessions.entries()) {
            if (consumed.has(ordinal)) continue;
            if (source.accountNamespace !== venue.accountNamespace) continue;
            const schedule = snapshot.schedules.find(s => String(s.id) === source.scheduleId);
            const packageId = source.coursePackageId ?? schedule?.coursePackageId;
            // Do not guess a deleted venue/package or normalize historical runtime state.
            if (!Number.isSafeInteger(packageId) || packageId <= 0 || source.venueId !== undefined && source.venueId !== venue.id) fail('COACH_LEGACY_REFERENCE_ADAPTER_REQUIRED');
            const session = { ...shape([...Object.keys(SESSION_COLUMNS), 'commandLog'], source), venueId: venue.id, coursePackageId: packageId };
            if ([...Object.keys(SESSION_COLUMNS), 'commandLog'].some(k => !Object.hasOwn(session, k))) fail('COACH_LEGACY_DEFAULT_POLICY_REQUIRED');
            sessions.push(session); consumed.add(ordinal);
            for (const [field, value] of Object.entries(source)) if (!Object.hasOwn(SESSION_COLUMNS, field) && field !== 'commandLog') {
              await tx.query('INSERT INTO migration_preserved_fields(collection,ordinal,field,envelope) VALUES($1,$2,$3,$4::jsonb)',
                ['playbackSessions', ordinal, field, json(codec.seal(['playbackSessions', ordinal, field], value))]);
            }
          }
          const live = sessions.filter(s => ['PREVIEW', 'SCHEDULED', 'RUNNING', 'PAUSED'].includes(s.state));
          const current = venue.currentSessionId ?? (live.length === 1 ? live[0].id : null);
          await importCoachVenue(uow, { venue: { venueId: venue.id, venueName: venue.name, accountNamespace: venue.accountNamespace,
            activeCoursePackageId: venue.activeCoursePackageId ?? 0, revision: 0, currentSessionId: current },
            bindings: venue.coursePackageIds ?? [], sessions }, 'empty-only');
          const stored = await lockVenue(tx, venue.id);
          const bindings = (await tx.query('SELECT package_id FROM coach_bindings WHERE venue_id=$1 ORDER BY sort_order', [venue.id])).rows.map(r => Number(r.package_id));
          if (!equal(bindings, venue.coursePackageIds ?? []) || stored.activeCoursePackageId !== (venue.activeCoursePackageId ?? 0) || stored.currentSessionId !== current) fail('COACH_VENUE_READBACK_MISMATCH');
        }
        if (consumed.size !== snapshot.playbackSessions.length) fail('COACH_ORPHAN_HISTORY_ADAPTER_REQUIRED');
      },
      async read({ tx, codec }) {
        const playbackSessions = [];
        for (const meta of await shapes(tx, 'playbackSessions')) {
          const row = (await tx.query('SELECT venue_id FROM coach_sessions WHERE id=$1', [meta.record_id])).rows[0];
          const archive = !row && (await tx.query('SELECT ordinal FROM migration_playback_history WHERE source_id=$1::jsonb AND ordinal=$2', [json(meta.record_id), meta.ordinal])).rows[0];
          if (!row && !archive) fail('COACH_SESSION_MISSING');
          const value = row ? await readSession(tx, row.venue_id, meta.record_id) : {};
          const collection = row ? 'playbackSessions' : 'orphanPlaybackSessions';
          for (const field of (await tx.query('SELECT field,envelope FROM migration_preserved_fields WHERE collection=$1 AND ordinal=$2', [collection, meta.ordinal])).rows) Object.defineProperty(value, field.field, { enumerable: true, value: codec.open([collection, meta.ordinal, field.field], field.envelope) });
          playbackSessions.push(shape(meta.fields, value));
        }
        return { playbackSessions };
      }
    }
  };
}

// CLI is deliberately plan-only. Execution requires a borrowed, explicitly selected PG
// connection plus confirmCreate/empty-only/digest confirmation through the exported API.
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    if (process.argv.length !== 4 || process.argv[2] !== 'manifest') fail('USAGE_MANIFEST_SNAPSHOT_ONLY');
    const report = buildManifest(JSON.parse(await readFile(process.argv[3], 'utf8')));
    console.log(JSON.stringify(report, null, 2)); process.exitCode = report.audit.eligible ? 0 : 1;
  } catch { console.error('Cannot build migration manifest. No database operation was attempted.'); process.exitCode = 2; }
}
