import { readFile, writeFile } from 'node:fs/promises';
import { randomBytes } from 'node:crypto';
import path from 'node:path';
import { prepareApprovedSource } from './postgres-approved-source.mjs';
import { executePersistentImport } from './postgres-persist.mjs';

// Operator supplies only local paths and explicit target config; never loads production env.
try {
  if (process.argv.length !== 3) throw Error('INPUT_REQUIRED');
  const input = JSON.parse(await readFile(process.argv[2], 'utf8'));
  const snapshot = JSON.parse(await readFile(input.snapshotPath, 'utf8'));
  const prepared = prepareApprovedSource(snapshot, input.selection);
  await writeFile(path.join(input.artifactDirectory, 'selection.json'), JSON.stringify(prepared.receipt), { flag: 'wx', mode: 0o600 });
  const key = randomBytes(32), keyId = `import-${randomBytes(12).toString('hex')}`;
  await writeFile(path.join(input.artifactDirectory, 'preservation-key.json'), JSON.stringify({ keyId, keyHex: key.toString('hex') }), { flag: 'wx', mode: 0o600 });
  const report = await executePersistentImport({ snapshot: prepared.selectedSource,
    expectedSourceSha256: prepared.manifest.sourceSha256, cutoff: input.selection.cutoff,
    exceptionManifest: prepared.exceptionManifest, historyPolicy: 'terminal-snapshot-v3',
    admin: input.admin, database: input.database, artifactDirectory: input.artifactDirectory,
    key, keyId, allowCreate: input.allowCreate });
  console.log(JSON.stringify({ execution: report.state, database: report.database,
    counts: Object.fromEntries(Object.entries(prepared.selectedSource).map(([k,v]) => [k,v.length])),
    productionCutover: false, receiptPath: path.join(input.artifactDirectory, 'receipt.json') }));
} catch (e) {
  console.error(/^[A-Z_]+$/.test(e.message) ? e.message : 'IMPORT_FAILED_CHECK_PRIVATE_RECEIPT');
  process.exitCode = 1;
}
