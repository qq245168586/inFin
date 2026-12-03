import { DOMAINS, OWNERS } from './schema-manifest.mjs';
import { digest } from './schema-manifest.mjs';
import { HOST_PREFLIGHT_SCOPE, REMAINING_HOST_GATES, validateHostConfig } from '../host-preflight.mjs';

const requireThat = (ok, message) => { if (!ok) throw new Error(message); };
const exact = (items, expected) => Array.isArray(items) && items.length === expected.length && new Set(items).size === items.length && expected.every(item => items.includes(item));
export const PRODUCERS = Object.freeze({
  'postgres-regressions': 'tools/migration/verify-postgres.sh',
  'owner-e2e': 'tools/migration/postgres-services-e2e.mjs',
  'migration-readback': 'tools/migration/postgres-acceptance.mjs',
  'backup-restore': 'tools/migration/postgres-acceptance.mjs',
  'host-preflight': 'tools/migration/host-preflight.mjs',
});

/** GitHub REST run JSON downloaded by the existing CI/release operator, not a new attestation. */
export function validateCiRun(run, approved) {
  requireThat(/^[a-f0-9]{40}$/.test(approved.commit) && /^[^/\s]+\/[^/\s]+$/.test(approved.repository), 'Explicit approved commit/repository required');
  requireThat(/^[1-9][0-9]*$/.test(String(approved.runId)) && /^[1-9][0-9]*$/.test(String(approved.runAttempt)), 'Explicit CI run ID/attempt required');
  requireThat(run?.head_sha === approved.commit && String(run.id) === String(approved.runId)
    && String(run.run_attempt) === String(approved.runAttempt) && run.repository?.full_name === approved.repository,
  'CI run identity/commit mismatch');
  requireThat(run.status === 'completed' && run.conclusion === 'success' && run.path === '.github/workflows/postgres.yml', 'Successful PostgreSQL workflow run required');
}

export function validateReceipt(receipt, approved, sourceFiles) {
  requireThat(receipt?.schemaVersion === 1 && receipt.commit === approved.commit && receipt.exitCode === 0,
    'Report not produced successfully from approved commit');
  requireThat(receipt.run?.repository === approved.repository && String(receipt.run.id) === String(approved.runId)
    && String(receipt.run.attempt) === String(approved.runAttempt), 'Report CI run/attempt mismatch');
  requireThat(typeof receipt.producer?.path === 'string' && sourceFiles.some(file => file.path === receipt.producer.path
    && file.sha256 === receipt.producer.sha256), 'Report producer does not match committed source manifest');
  if (PRODUCERS[receipt.kind]) requireThat(receipt.producer.path === PRODUCERS[receipt.kind], 'Wrong gate producer');
  else requireThat(receipt.producer.path.startsWith('tools/migration/') && !receipt.producer.path.includes('/postgres-deployment/'),
    'Host/import/restore gate requires an actual external implementation, not this plan generator');
  requireThat(/^[a-f0-9]{64}$/.test(receipt.report?.sha256), 'Report content hash required');
  if (receipt.kind === 'host-preflight') requireThat(receipt.execution?.location === 'target-host'
    && /^[A-Za-z0-9_.-]{1,80}$/.test(receipt.execution.targetId) && /^[a-f0-9]{64}$/.test(receipt.execution.hostnameSha256)
    && /^[a-f0-9]{64}$/.test(receipt.execution.policySha256), 'Host report requires explicit target-host execution, not a GitHub runner claim');
}

/** Accept native producer reports. Never turn an earlier rehearsal into final acceptance. */
export function normalizeReport(kind, raw) {
  if (kind === 'host-preflight') {
    requireThat(raw?.schemaVersion === 1 && raw.kind === kind && raw.scope === HOST_PREFLIGHT_SCOPE && raw.readOnly === true
      && raw.finalAcceptance === false && raw.ok === true && raw.execution?.location === 'target-host'
      && raw.execution.hostIdentityAuthenticated === false && /^[a-f0-9]{64}$/.test(raw.execution.hostnameSha256)
      && raw.producer?.path === PRODUCERS[kind] && /^[a-f0-9]{64}$/.test(raw.producer.sha256), 'Invalid native read-only host capability report');
    const policy = validateHostConfig(raw.policy);
    requireThat(raw.policySha256 === digest(JSON.stringify(policy)) && raw.execution.targetId === policy.targetId, 'Host policy/target mismatch');
    const required = ['actual-linux-os', 'actual-systemd-manager', 'available-cpu-memory', 'observed-listeners-and-unoccupied-candidate-ports',
      'systemd-unit-and-new-directory-conflicts', 'node-version-and-register-hooks', 'postgres-binaries-socket-owner-and-read-only-server',
      'ffmpeg-real-seekable-mp4-jpeg-and-playlist-rejection', ...policy.diskPaths.map((_, index) => `disk-space-${index}`),
      ...policy.requiredPaths.map(item => `file-access-${item.name}`)];
    requireThat(Array.isArray(raw.assertions) && exact(raw.assertions.map(item => item.name), required)
      && raw.assertions.every(item => item.status === 'passed'), 'Host capability checks failed or missing');
    const details = raw.details;
    requireThat(details?.serviceStateChanged === false && details.credentialContentsRead === false && details.portsReserved === false
      && details.observedOnly === true && details.accessContext === 'invoking-user-only'
      && details.os?.id === policy.expectedOs.id && details.os.versionId.split('.')[0] === policy.expectedOs.major
      && details.systemdManager === 'systemd-pid-1', 'Host capability boundaries missing');
    requireThat(details.resources?.cpuCount >= policy.minimums.cpuCount
      && details.resources.totalBytes >= policy.minimums.totalMemoryMiB * 1024 ** 2
      && details.resources.availableBytes >= policy.minimums.availableMemoryMiB * 1024 ** 2
      && Array.isArray(details.disks) && details.disks.length === policy.diskPaths.length
      && details.disks.every((disk, i) => disk.path === policy.diskPaths[i] && disk.availableBytes >= policy.minimums.diskAvailableMiB * 1024 ** 2), 'Host capacity evidence incomplete');
    requireThat(details.ports?.existing?.length === policy.existingPorts.length && details.ports?.candidate?.length === policy.candidatePorts.length
      && details.ports.existing.every((row, i) => row.port === policy.existingPorts[i].port && row.listening === true)
      && details.ports.candidate.every((row, i) => row.port === policy.candidatePorts[i].port && row.listening === false)
      && details.ports.postgresTcpListening === false && details.conflicts?.paths?.length === 0
      && details.paths?.length === policy.requiredPaths.length, 'Host port/file conflicts or missing access evidence');
    requireThat(details.node?.registerHooks === true && /^[a-f0-9]{64}$/.test(details.node.binarySha256)
      && Math.floor(details.postgres?.serverVersionNum / 10000) === 17 && details.postgres.readOnlyTransaction === true
      && details.postgres.runtimeRoleIsolationVerified === false && details.postgres.port === policy.postgres.port,
    'Actual Node/PostgreSQL capability evidence incomplete');
    const identity = details.postgres.probeIdentity;
    if (policy.postgres.osUser !== undefined) requireThat(raw.execution.invokingUid === 0 && raw.execution.invokingEuid === 0
      && identity?.mode === 'explicit-runuser' && identity.invokingUid === 0 && identity.invokingEuid === 0
      && identity.osUser === policy.postgres.osUser && Number.isSafeInteger(identity.resolvedOsUid) && identity.resolvedOsUid > 0
      && identity.resolvedOsUid === details.postgres.socketOwnerUid && identity.databaseUser === policy.postgres.user
      && identity.evidence === 'allowlisted-runuser-target-uid', 'Explicit PostgreSQL probe identity missing or invalid');
    else if (identity !== undefined) requireThat(identity.mode === 'direct' && identity.osUser === null
      && identity.invokingUid === raw.execution.invokingUid && identity.invokingEuid === raw.execution.invokingEuid
      && identity.resolvedOsUid === raw.execution.invokingEuid && identity.databaseUser === policy.postgres.user
      && identity.evidence === 'invoking-effective-uid', 'Direct PostgreSQL probe identity mismatch');
    const ffmpeg = details.ffmpeg;
    requireThat(ffmpeg?.localInput === 'dev-fd' && ['tailMoovSeek', 'faststart', 'jpegEncode', 'playlistRejected'].every(key => ffmpeg[key] === true)
      && ffmpeg.protocols?.includes('file') && ffmpeg.libraries?.libavcodec && /^[a-f0-9]{64}$/.test(ffmpeg.binarySha256)
      && ffmpeg.runtimeSandboxVerified === false && exact(raw.remainingGates, REMAINING_HOST_GATES), 'FFmpeg capability or remaining host gates missing');
    // A successful capability probe cannot satisfy runtime/TLS/ACL/write-state release gates.
    return { scope: raw.scope, targetId: policy.targetId, capabilityPreflight: true, releaseReady: false,
      capabilities: details, remainingGates: [...raw.remainingGates] };
  }
  if (['migration-readback', 'backup-restore'].includes(kind) && raw?.execution !== undefined) {
    requireThat(raw.schemaVersion === 1 && raw.backend === 'postgresql' && raw.topology === 'five-databases'
      && exact(raw.domains, DOMAINS) && raw.execution === 'passed' && raw.cleanup === 'passed', 'Five-database acceptance/cleanup incomplete');
    requireThat(/^[a-f0-9]{64}$/.test(raw.sourceSnapshotSha256) && raw.sourceHashEncoding === 'JSON.stringify(parsedSnapshot)'
      && typeof raw.productionEligible === 'boolean' && typeof raw.sourceProvenanceAuthenticated === 'boolean'
      && Array.isArray(raw.remainingGates) && raw.remainingGates.every(item => typeof item === 'string' && item.length), 'Acceptance provenance/gates missing');
    const migration = raw.migration;
    requireThat(migration && ['fullSource', 'fieldReadback', 'resourceReadback', 'referenceClaims', 'serviceConfigurationVerified']
      .every(field => migration[field] === true) && migration.distinctDatabases === 5 && migration.distinctRoles === 5, 'Five-domain migration readback incomplete');
    const common = { sourceSha256: raw.sourceSnapshotSha256, sourceHashEncoding: raw.sourceHashEncoding,
      productionEligible: raw.productionEligible, sourceProvenanceAuthenticated: raw.sourceProvenanceAuthenticated,
      remainingGates: [...raw.remainingGates] };
    if (kind === 'migration-readback') return { ...migration, ...common, topology: raw.topology, domains: [...raw.domains] };
    const backup = raw.backupRestore;
    requireThat(backup && ['restored', 'isolated', 'fieldReadback', 'resourceReadback', 'consistentCut', 'encryptionKeysAvailable']
      .every(field => backup[field] === true) && exact(backup.domains, DOMAINS)
      && exact(backup.acknowledgedBusinessWritesRestored, DOMAINS) && exact(backup.postRestoreBusinessWritesDurable, DOMAINS), 'Restore/business-write proof incomplete');
    requireThat(exact(Object.keys(backup.fullDatabaseFingerprints || {}), DOMAINS)
      && Object.values(backup.fullDatabaseFingerprints).every(hash => /^[a-f0-9]{64}$/.test(hash)), 'Full database fingerprints missing');
    requireThat(Array.isArray(backup.archives) && exact(backup.archives.map(item => item.owner), DOMAINS)
      && backup.archives.every(item => Number.isSafeInteger(item.sizeBytes) && item.sizeBytes > 0 && /^[a-f0-9]{64}$/.test(item.sha256)
        && typeof item.path === 'string' && !item.path.startsWith('/') && !item.path.split(/[\\/]/).includes('..'))
      && typeof backup.writeWatermark === 'string' && backup.writeWatermark.length > 0, 'Restore archives/watermark missing');
    requireThat(['resourceBackupPath', 'resourceRestorePath', 'resourceManifestPath'].every(field => typeof backup[field] === 'string'
      && backup[field].length && !backup[field].startsWith('/') && !backup[field].split(/[\\/]/).includes('..'))
      && backup.resourceBackupPath !== backup.resourceRestorePath && /^[a-f0-9]{64}$/.test(backup.probeAssetSha256), 'Restored resource trees/probe missing');
    // Native proof deliberately does not claim compatibility with an approved release artifact.
    return { ...backup, ...common, compatibleArtifact: backup.compatibleArtifact === true, legacyJsonRestorable: backup.legacyJsonRestorable === true };
  }
  if (kind === 'postgres-regressions') {
    requireThat(raw?.scope === 'postgres-service-regressions' && raw.finalAcceptance === false
      && Number.isSafeInteger(raw.passed) && raw.passed > 0, 'Invalid verify-postgres summary');
    return raw;
  }
  if (kind === 'owner-e2e') {
    requireThat(raw?.schemaVersion === 1 && raw.scope === 'compiled-independent-services-http-mqtt'
      && raw.fixtureHandlers === false && raw.dataBackend === 'PostgreSQL' && raw.ok === true
      && raw.execution === 'completed' && raw.cleanup?.ok === true && raw.errors?.length === 0,
    'Independent process E2E did not complete');
    requireThat(raw.topology?.owners === 7 && raw.topology.gateway === 1 && raw.topology.solePublisher === 1
      && raw.topology.databases === 5 && raw.topology.runtimeRoles === 5 && raw.topology.broker === 'authenticated-mosquitto', 'E2E topology mismatch');
    requireThat(Array.isArray(raw.assertions) && raw.assertions.length > 0 && raw.assertions.every(item => item.status === 'passed')
      && new Set(raw.assertions.map(item => item.name)).size === raw.assertions.length, 'E2E failures/skips/duplicate assertions');
    const names = new Set(raw.assertions.map(item => item.name));
    for (const name of ['fresh-compiled-dist', 'five-isolated-postgres-domains', 'authenticated-broker-acl',
      ...OWNERS.map(owner => `independent-${owner}-process-ready`), 'independent-gateway-process-ready', 'independent-sole-publisher-ready',
      'schedule-create-and-tv-bundle', 'asset-http-upload-and-range', 'playback-session-and-real-publisher-session-control',
      'device-heartbeat-clear-install-real-dispatch-receipts', 'failed-dependency-is-503-not-session-expiry',
      'restart-all-new-processes-retains-sessions-and-data', 'json-store-never-loaded-and-shared-pg-alive']) requireThat(names.has(name), `Missing actual E2E assertion: ${name}`);
    return raw; // finalAcceptance=false is honest: migration/restore remain separate gates.
  }
  if (kind === 'migration-readback') {
    requireThat(raw?.schemaVersion === 1 && raw.backend === 'postgresql' && raw.state === 'committed' && raw.committed === true,
      'Import did not commit/read back');
    requireThat(raw.topology === 'five-databases', 'Current single-database-five-schemas importer cannot satisfy five-database release');
    requireThat(raw.mode === 'empty-only' && raw.audit?.eligible === true && exact(Object.keys(raw.domains || {}), DOMAINS)
      && Object.values(raw.domains).every(domain => domain.readback === 'all-source-fields-verified'
        && domain.originalIds === 'verified' && domain.unknownFields === 'verified'), 'Incomplete source-field readback');
    requireThat(raw.sourceProvenanceAuthenticated === true && raw.resourceBytesVerified === true && raw.productionEligible === true
      && raw.referenceReservationBackfill?.state === 'verified' && Array.isArray(raw.remainingGates) && raw.remainingGates.length === 0,
    'Source/resource/reference migration evidence incomplete');
    return { topology: raw.topology, domains: Object.keys(raw.domains), fullSource: true, fieldReadback: true,
      productionEligible: raw.productionEligible, sourceProvenanceAuthenticated: raw.sourceProvenanceAuthenticated,
      resourceReadback: true, referenceClaims: true, remainingGates: [], sourceSha256: raw.sourceSha256, sourceHashEncoding: raw.sourceHashEncoding };
  }
  // These producers are still owned by deployment/import/restore tasks. Their
  // committed implementation and native report are mandatory; no manual pass flags.
  requireThat(raw?.schemaVersion === 1 && raw.kind === kind && raw.ok === true && Array.isArray(raw.assertions)
    && raw.assertions.length > 0 && raw.assertions.every(item => item.status === 'passed')
    && raw.details && typeof raw.details === 'object', `Missing actual ${kind} implementation/report`);
  return raw.details;
}
