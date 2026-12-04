import { readFile, writeFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import { selectPostgresSource, DELETED_COURSE_HISTORY_POLICY } from './postgres-selection.mjs';
import { sourceAudit } from './postgres-source-audit.mjs';
import { auditActionVideos } from './postgres-action-audit.mjs';

/** Keep the selected snapshot in memory; no new JSON runtime/data file is produced. */
export function auditSelectedSource(snapshot, { expectedSourceSha256, cutoff }) {
  const { selectedSource, receipt } = selectPostgresSource(snapshot, {
    policy: DELETED_COURSE_HISTORY_POLICY, expectedSourceSha256, cutoff
  });
  return { selection: receipt,
    actions: auditActionVideos(selectedSource),
    remaining: sourceAudit(selectedSource, { cutoff, historyPolicy: 'terminal-snapshot-v3' }) };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    if (process.argv.length !== 5) throw Error('USAGE');
    const snapshot = JSON.parse(await readFile(process.argv[2], 'utf8'));
    const options = JSON.parse(await readFile(process.argv[3], 'utf8'));
    const report = auditSelectedSource(snapshot, options);
    await writeFile(process.argv[4], JSON.stringify(report, null, 2), { flag: 'wx', mode: 0o600 });
    console.log(JSON.stringify({ counts: report.selection.counts, actions: report.actions.summary,
      remainingIssues: report.remaining.issues, history: report.remaining.historySummary,
      sourceChanged: false, databaseAccessed: false }));
  } catch (error) {
    const code = /^[A-Z_]+$/.test(error.message) ? error.message : 'SELECTED_AUDIT_FAILED';
    console.error(code); process.exitCode = 1;
  }
}
