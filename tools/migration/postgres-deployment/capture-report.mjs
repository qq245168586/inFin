import { readFile, writeFile, mkdir } from 'node:fs/promises';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';
import { collectSchemas, digest } from './schema-manifest.mjs';
import { templates, PORTS } from './templates.mjs';
import { PRODUCERS, normalizeReport, validateCiRun } from './reports.mjs';
import { probeEnvironment } from '../host-preflight.mjs';

const check = (ok, message) => { if (!ok) throw new Error(message); };
export function ciContext(env, expectedCommit) {
  check(env.CI === 'true' && env.GITHUB_SHA === expectedCommit && /^[a-f0-9]{40}$/.test(expectedCommit), 'Final GitHub CI checkout required');
  check(/^[^/\s]+\/[^/\s]+$/.test(env.GITHUB_REPOSITORY) && /^[1-9][0-9]*$/.test(env.GITHUB_RUN_ID)
    && /^[1-9][0-9]*$/.test(env.GITHUB_RUN_ATTEMPT), 'CI repository/run/attempt required');
  return { repository: env.GITHUB_REPOSITORY, id: env.GITHUB_RUN_ID, attempt: env.GITHUB_RUN_ATTEMPT };
}
export function parseProducerOutput(kind, output) {
  if (kind === 'postgres-regressions') {
    const summaries = output.split('\n').filter(line => line.startsWith('{')).flatMap(line => {
      try { const value = JSON.parse(line); return value.scope === 'postgres-service-regressions' ? [value] : []; } catch { return []; }
    });
    check(summaries.length === 1, 'Exactly one native verify-postgres summary required');
    return summaries[0];
  }
  return JSON.parse(output);
}
function cleanCommit(repo, commit) {
  const git = args => {
    const result = spawnSync('git', ['-C', repo, ...args], { encoding: 'utf8', timeout: 10_000 });
    check(result.status === 0, 'Cannot verify committed report producer'); return result.stdout.trim();
  };
  check(git(['rev-parse', 'HEAD']) === commit && git(['status', '--porcelain', '--untracked-files=all']) === '', 'Report requires clean final commit');
}

/** Called by real scripts with their native result; never manufactures a success report. */
export async function saveProducerResult({ repo, kind, producer, report, exitCode, manifest, out, env = process.env }) {
  const run = ciContext(env, manifest.commit); cleanCommit(repo, manifest.commit);
  check(exitCode === 0, 'Producer did not exit successfully'); normalizeReport(kind, report);
  check(/^tools\/migration\/[a-zA-Z0-9_./-]+\.(mjs|sh)$/.test(producer) && !producer.split('/').includes('..'), 'Invalid producer path');
  if (PRODUCERS[kind]) check(PRODUCERS[kind] === producer, 'Unexpected producer');
  const schemas = await collectSchemas(repo);
  const bytes = JSON.stringify(report, null, 2) + '\n';
  const receipt = { schemaVersion: 1, kind, commit: manifest.commit, run, exitCode, createdAt: new Date().toISOString(),
    artifactSha256: manifest.artifact.sha256, sourceSnapshotSha256: manifest.sourceSnapshotSha256,
    sourceHashEncoding: manifest.sourceHashEncoding, schemaSha256: schemas.sha256,
    templateSha256: digest(JSON.stringify(await templates())), topologySha256: digest(JSON.stringify(manifest.topology)),
    producer: { path: producer, sha256: digest(await readFile(path.join(repo, producer))) },
    report: { path: `${kind}.report.json`, sha256: digest(bytes) } };
  await mkdir(out, { recursive: true, mode: 0o700 });
  await writeFile(path.join(out, receipt.report.path), bytes, { flag: 'wx', mode: 0o600 });
  await writeFile(path.join(out, `${kind}.json`), JSON.stringify(receipt, null, 2) + '\n', { flag: 'wx', mode: 0o600 });
  return receipt;
}

/** Target-host execution references the approved CI build; it is not a CI runner. */
export async function saveHostProducerResult({ repo, report, exitCode, manifest, approved, ciRun, out, now = Date.now() }) {
  validateCiRun(ciRun, approved);
  check(exitCode === 0, 'Host producer did not exit successfully'); normalizeReport('host-preflight', report);
  check(manifest.commit === approved.commit && manifest.artifact?.sha256 === approved.archiveSha256, 'Host report artifact/commit mismatch');
  check(manifest.topology?.targetId === report.execution.targetId, 'Host report target mismatch');
  check(report.policy.candidatePorts.length === Object.keys(PORTS).length && report.policy.candidatePorts.every(item => PORTS[item.name] === item.port),
    'Host candidate ports must match approved service templates');
  check(report.policy.binaries.node === '/usr/bin/node', 'Host Node path must match approved service templates');
  const measured = Date.parse(report.createdAt);
  check(Number.isFinite(measured) && measured <= now && now - measured <= 5 * 60_000, 'Stale host capability observation');
  const producer = PRODUCERS['host-preflight'], producerSha256 = digest(await readFile(path.join(repo, producer)));
  check(report.producer.sha256 === producerSha256, 'Host producer source changed after observation');
  const schemas = await collectSchemas(repo), bytes = JSON.stringify(report, null, 2) + '\n';
  const receipt = { schemaVersion: 1, kind: 'host-preflight', commit: manifest.commit, exitCode: 0,
    run: { repository: approved.repository, id: String(approved.runId), attempt: String(approved.runAttempt) },
    execution: { location: 'target-host', targetId: report.execution.targetId, hostnameSha256: report.execution.hostnameSha256,
      policySha256: report.policySha256 }, createdAt: new Date(now).toISOString(), artifactSha256: manifest.artifact.sha256,
    sourceSnapshotSha256: manifest.sourceSnapshotSha256, sourceHashEncoding: manifest.sourceHashEncoding, schemaSha256: schemas.sha256,
    templateSha256: digest(JSON.stringify(await templates())), topologySha256: digest(JSON.stringify(manifest.topology)),
    producer: { path: producer, sha256: producerSha256 }, report: { path: 'host-preflight.report.json', sha256: digest(bytes) } };
  await mkdir(out, { recursive: true, mode: 0o700 });
  await writeFile(path.join(out, receipt.report.path), bytes, { flag: 'wx', mode: 0o600 });
  await writeFile(path.join(out, 'host-preflight.json'), JSON.stringify(receipt, null, 2) + '\n', { flag: 'wx', mode: 0o600 });
  return receipt;
}

async function main(args) {
  if (args[0] === '--kind' && args[1] === 'host-preflight') {
    check(args.length === 14 && ['--repo', '--manifest', '--out', '--config', '--approved', '--ci-run']
      .every((flag, index) => args[index * 2 + 2] === flag),
    'Usage: --kind host-preflight --repo DIR --manifest FILE --out DIR --config FILE --approved FILE --ci-run FILE');
    const repo = path.resolve(args[3]), manifest = JSON.parse(await readFile(args[5], 'utf8'));
    const approved = JSON.parse(await readFile(args[11], 'utf8')), ciRun = JSON.parse(await readFile(args[13], 'utf8'));
    validateCiRun(ciRun, approved);
    const result = spawnSync(process.execPath, [PRODUCERS['host-preflight'], '--config', path.resolve(args[9])],
      { cwd: repo, env: probeEnvironment(), encoding: 'utf8', timeout: 5 * 60_000, killSignal: 'SIGKILL', maxBuffer: 4 * 1024 * 1024 });
    check(result.status === 0 && !result.error, 'Host capability producer failed; no passing receipt emitted');
    const receipt = await saveHostProducerResult({ repo, manifest, approved, ciRun, out: args[7], report: JSON.parse(result.stdout), exitCode: result.status });
    process.stdout.write(JSON.stringify({ kind: receipt.kind, reportSha256: receipt.report.sha256, execution: 'target-host', releaseReady: false }) + '\n'); return;
  }
  check(args.length === 8 && args[0] === '--kind' && args[2] === '--repo' && args[4] === '--manifest' && args[6] === '--out',
    'Usage: --kind postgres-regressions|owner-e2e --repo DIR --manifest FILE --out DIR');
  const kind = args[1], repo = path.resolve(args[3]);
  check(['postgres-regressions', 'owner-e2e'].includes(kind), 'Only implemented isolated producers can run here');
  const manifest = JSON.parse(await readFile(args[5], 'utf8')); ciContext(process.env, manifest.commit); cleanCommit(repo, manifest.commit);
  check(process.env.INFINI_POSTGRES_HOST && process.env.INFINI_POSTGRES_TEST_ALLOW_CREATE === '1', 'Explicit isolated PostgreSQL test opt-in required');
  const producer = PRODUCERS[kind];
  const result = spawnSync(kind === 'owner-e2e' ? process.execPath : '/bin/bash', [producer], {
    cwd: repo, env: process.env, encoding: 'utf8', timeout: 40 * 60_000, maxBuffer: 64 * 1024 * 1024,
  });
  check(result.status === 0 && !result.error, 'Isolated report producer failed; no passing receipt emitted');
  const report = parseProducerOutput(kind, result.stdout);
  const receipt = await saveProducerResult({ repo, kind, producer, report, exitCode: result.status, manifest, out: args[7] });
  process.stdout.write(JSON.stringify({ kind, reportSha256: receipt.report.sha256, exitCode: 0 }) + '\n');
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main(process.argv.slice(2)).catch(error => { process.stderr.write(`Report capture refused: ${error.message}\n`); process.exitCode = 1; });
}
