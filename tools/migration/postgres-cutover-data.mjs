import fs from 'node:fs/promises';
import path from 'node:path';
import { randomBytes, createHash } from 'node:crypto';
import { prepareApprovedSource } from './postgres-approved-source.mjs';
import { executePersistentImport } from './postgres-persist.mjs';
import { executeDomainDelivery } from './postgres-deliver-domains.mjs';

// Consumes only a frozen local copy; originals and previous SQL imports are never changed.
try {
  if (process.argv.length !== 3) throw Error('INPUT_REQUIRED');
  const input = JSON.parse(await fs.readFile(process.argv[2], 'utf8'));
  const bytes = await fs.readFile(input.snapshotPath);
  if (createHash('sha256').update(bytes).digest('hex') !== input.expectedRawSha256) throw Error('FROZEN_SOURCE_MISMATCH');
  const snapshot = JSON.parse(bytes);
  const prepared = prepareApprovedSource(snapshot, { cutoff: input.cutoff,
    expectedSourceSha256: createHash('sha256').update(JSON.stringify(snapshot)).digest('hex'),
    approvedBy: input.approvedBy, reason: input.reason, omitAnomalousHistory: true, preserveSameNameActions: true });
  const root = input.artifactDirectory;
  await fs.mkdir(root, { mode: 0o700 });
  await fs.writeFile(path.join(root, 'selection.json'), JSON.stringify(prepared.receipt), { flag: 'wx', mode: 0o600 });
  const stageDir = path.join(root, 'stage'), domainDir = path.join(root, 'domains');
  await fs.mkdir(stageDir, { mode: 0o700 }); await fs.mkdir(domainDir, { mode: 0o700 });
  const key = randomBytes(32), keyId = `cutover-${randomBytes(12).toString('hex')}`;
  const common = { snapshot: prepared.selectedSource, expectedSourceSha256: prepared.manifest.sourceSha256,
    cutoff: input.cutoff, exceptionManifest: prepared.exceptionManifest, historyPolicy: 'terminal-snapshot-v3',
    admin: input.admin, key, keyId, allowCreate: input.allowCreate };
  const stage = await executePersistentImport({ ...common, database: `infini_import_${randomBytes(12).toString('hex')}`, artifactDirectory: stageDir });
  const credentials = JSON.parse(await fs.readFile(stage.credentialsPath));
  const delivered = await executeDomainDelivery({ ...common, source: credentials.connection,
    targets: stage.targets, artifactDirectory: domainDir, pgDump: input.pgDump, pgRestore: input.pgRestore });
  await fs.writeFile(path.join(root, 'data-receipt.json'), JSON.stringify({ state: delivered.state,
    sourceRawSha256: input.expectedRawSha256, sourceSha256: prepared.manifest.sourceSha256,
    fullFieldReadback: delivered.fullFieldReadback, domains: delivered.domains, apiCutover: false }), { flag: 'wx', mode: 0o600 });
  console.log(JSON.stringify({ state: delivered.state, fullFieldReadback: delivered.fullFieldReadback, apiCutover: false }));
} catch {
  console.error('CUTOVER_DATA_FAILED_INSPECT_PRIVATE_RECEIPTS'); process.exitCode = 1;
}
