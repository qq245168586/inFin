import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import vm from 'node:vm';
import { buildManifest, SOURCE_COLLECTIONS } from './postgres-import.mjs';
import { sourceAudit } from './postgres-source-audit.mjs';
const cutoff = Date.parse('2026-01-01T00:00:00Z');
const sha = value => createHash('sha256').update(JSON.stringify(value)).digest('hex');
// Synthetic test authorization only; no tool generates real reviewer decisions.
function review(snapshot, kinds = ['mismatch.playbackSessions.courseId']) {
  const row = snapshot.playbackSessions[0], schedule = snapshot.schedules.find(s => String(s.id) === String(row.scheduleId));
  return { schemaVersion: 1, purpose: 'offline-rehearsal', snapshotSha256: sha(snapshot), cutoff: new Date(cutoff).toISOString(), approvals: kinds.map(kind => ({
    kind, sourceId: row.id, ...(kind.startsWith('mismatch.') ? { sourceRecordSha256: sha(row), sessionCourseId: row.courseId, scheduleId: row.scheduleId, scheduleCourseId: schedule.courseId } : {}),
    approvedBy: 'synthetic-test-reviewer', reason: 'Synthetic historical preservation fixture'
  })) };
}
function fixture() {
  const snapshot = Object.fromEntries(SOURCE_COLLECTIONS.map(k => [k, []]));
  snapshot.courses = [{ id: 1, script: {} }, { id: 2, script: {} }];
  snapshot.schedules = [{ id: 7, courseId: 2 }];
  snapshot.venues = [{ id: 'v', accountNamespace: 'venue' }];
  snapshot.playbackSessions = [{ id: 'history', state: 'ENDED', accountNamespace: 'venue', scheduleId: '7', courseId: 1,
    endedAtMs: 2000, terminatedAtMs: 0, createdAtMs: 1000, serverStartAtMs: 1000, updatedAtMs: 2000, unknown: { a: [null, false] } }];
  return snapshot;
}
test('default still blocks mismatch; opt-in terminal policy preserves rather than repairs source', () => {
  const snapshot = fixture(), before = JSON.stringify(snapshot);
  assert.equal(buildManifest(snapshot, { cutoff }).audit.eligible, false);
  assert.equal(buildManifest(snapshot, { cutoff, historyPolicy: 'terminal-snapshot-v1' }).audit.eligible, false);
  const report = buildManifest(snapshot, { cutoff, historyPolicy: 'terminal-snapshot-v1', exceptionManifest: review(snapshot) });
  assert.equal(report.audit.eligible, true);
  assert.equal(report.historyPreservation.archivedRecords, 1);
  assert.equal(report.historyPreservation.approvalsGenerated, false);
  assert.equal(report.audit.issues['mismatch.playbackSessions.courseId'], 1);
  assert.equal(JSON.stringify(snapshot), before);
  const audit = sourceAudit(snapshot, { cutoff });
  assert.ok(audit.reviewItems.some(item => item.identity.kind === 'mismatch.playbackSessions.courseId'));
});
test('active, current-pointed, malformed, contradictory and non-past records remain blocked', () => {
  const mutations = [
    s => { s.playbackSessions[0].state = 'RUNNING'; },
    s => { s.venues[0].currentSessionId = 'history'; },
    s => { s.playbackSessions[0].endedAtMs = cutoff; },
    s => { s.playbackSessions[0].endedAtMs = '2000'; },
    s => { s.playbackSessions[0].createdAtMs = 3000; },
    s => { s.playbackSessions[0].terminatedAtMs = 2000; },
    s => { s.playbackSessions[0].endTime = 'not-a-date'; },
    s => { s.playbackSessions[0].endedAtMs = 0; s.playbackSessions[0].endTime = '2025-02-30T00:00:00Z'; }
  ];
  for (const mutate of mutations) {
    const snapshot = fixture(); mutate(snapshot);
    assert.equal(buildManifest(snapshot, { cutoff, historyPolicy: 'terminal-snapshot-v1', exceptionManifest: review(snapshot) }).audit.eligible, false);
  }
});
test('orphan terminal records can be isolated without fabricating course, schedule, venue or approval', () => {
  const snapshot = fixture(); snapshot.venues = []; snapshot.schedules = []; snapshot.courses = [];
  const kinds = ['accountNamespace','courseId','scheduleId'].map(field => 'orphan.playbackSessions.' + field);
  const report = buildManifest(snapshot, { cutoff, historyPolicy: 'terminal-snapshot-v1', exceptionManifest: review(snapshot, kinds) });
  assert.equal(report.audit.eligible, true);
  assert.equal(report.historyPreservation.archivedRecords, 1);
  assert.equal(report.historyPreservation.preservedIssueCounts['orphan.playbackSessions.accountNamespace'], 1);
  assert.equal(report.historyPreservation.preservedIssueCounts['orphan.playbackSessions.courseId'], 1);
  assert.equal(report.historyPreservation.preservedIssueCounts['orphan.playbackSessions.scheduleId'], 1);
  assert.equal(typeof report.audit.approvalManifestSha256, 'string');
});
test('mismatch approvals bind exact snapshot, record and both sides; wildcards/reuse/partial approval fail', () => {
  for (const mutate of [m => { m.approvals[0].sourceRecordSha256 = '0'.repeat(64); }, m => { m.approvals[0].scheduleCourseId = 1; },
    m => { m.approvals[0].approvedBy = ''; }, m => { m.snapshotSha256 = '0'.repeat(64); }, m => { m.approvals.push(m.approvals[0]); }]) {
    const snapshot = fixture(), manifest = review(snapshot); mutate(manifest);
    assert.equal(buildManifest(snapshot, { cutoff, historyPolicy: 'terminal-snapshot-v1', exceptionManifest: manifest }).audit.eligible, false);
  }
  const snapshot = fixture(); snapshot.courses = [snapshot.courses[1]];
  assert.equal(buildManifest(snapshot, { cutoff, historyPolicy: 'terminal-snapshot-v1', exceptionManifest: review(snapshot) }).audit.eligible, false);
});
test('policy cannot waive deleted schedules, duplicates, malformed IDs or unknown policy names', () => {
  const snapshot = fixture(); snapshot.schedules[0].courseId = 999;
  assert.equal(buildManifest(snapshot, { cutoff, historyPolicy: 'terminal-snapshot-v1' }).audit.eligible, false);
  assert.throws(() => buildManifest(fixture(), { cutoff, historyPolicy: 'allow-all' }), /HISTORY_POLICY/);
  const bad = fixture(); bad.playbackSessions[0].id = '';
  assert.equal(buildManifest(bad, { cutoff, historyPolicy: 'terminal-snapshot-v1' }).audit.eligible, false);
});

// Execute the actual legacy writer/clock functions against synthetic state only.
async function legacyClockFixture(action = 'terminate', tickMs = 7) {
  const require = createRequire(new URL('../../apps/server/package.json', import.meta.url));
  const ts = require('typescript'), snapshot = fixture(), row = snapshot.playbackSessions[0];
  Object.assign(row, { state:'PREVIEW', createdAtMs:1000, createTime:new Date(1000).toISOString(), serverStartAtMs:0,
    endedAtMs:0, terminatedAtMs:0, updatedAtMs:1000, endTime:'', commandLog:[], version:1 });
  let clock = 3000;
  class WriterDate extends Date {
    constructor(...args) { super(args.length ? args[0] : (clock += tickMs)); }
    static now() { return clock; }
  }
  const context = vm.createContext({ exports:{}, Date:WriterDate, Math, Set, Number, String,
    trimText:v=>String(v??'').trim(), safeNumber:(v,f=0)=>Number.isFinite(Number(v))?Number(v):f,
    normalizePlaybackState:v=>v, PLAYBACK_PREVIEW_TTL_MS:7200000,
    normalizeAccountNamespace:v=>v, findPlaybackSessionById:()=>row,
    PLAYBACK_TERMINAL_STATES:new Set(['ENDED','TERMINATED']), persist:()=>{}, serializePlaybackSession:s=>structuredClone(s) });
  for (const [file,names] of [['core.ts',['nowIso','recordPlaybackCommand','getPlaybackSessionDurationMs','calculatePlaybackElapsedMs','materializePlaybackSession']],['tv-store.ts',['updatePlaybackSessionState']]]) {
    const text = await readFile(new URL('../../apps/server/src/data/json-store/'+file,import.meta.url),'utf8');
    const parsed = ts.createSourceFile(file,text,ts.ScriptTarget.Latest,true,ts.ScriptKind.TS);
    for (const name of names) {
      const fn = parsed.statements.find(n=>ts.isFunctionDeclaration(n)&&n.name?.text===name); assert.ok(fn);
      vm.runInContext(ts.transpileModule(fn.getText(parsed),{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.CommonJS}}).outputText,context);
    }
  }
  clock=1000; context.exports.recordPlaybackCommand(row,'preview','synthetic-preview'); clock=3000;
  context.exports.updatePlaybackSessionState(row.id,'start',{commandId:'synthetic-start',startDelayMs:5000},'venue');
  if (action==='auto-end-then-terminate') {
    row.expectedDurationMs=120000; row.duration=2;
    clock=row.serverStartAtMs+120037;
    context.exports.materializePlaybackSession(row);
    const originalEnd=row.endedAtMs, originalIso=row.endTime;
    clock=originalEnd+17003;
    context.exports.updatePlaybackSessionState(row.id,'terminate',{commandId:'synthetic-followup'},'venue');
    assert.equal(row.endedAtMs,originalEnd); assert.equal(row.endTime,originalIso); assert.equal(row.state,'ENDED');
    return JSON.parse(JSON.stringify(snapshot));
  }
  clock = action === 'terminate' ? 4000 : 10000;
  context.exports.updatePlaybackSessionState(row.id,action,{commandId:'synthetic-terminal'},'venue');
  return JSON.parse(JSON.stringify(snapshot));
}

test('actual legacy writer proves countdown cancellation and separately sampled terminal clocks under explicit v2', async () => {
  for (const action of ['terminate','end']) for (const tick of [1,7,37]) {
    const snapshot = await legacyClockFixture(action,tick), original = JSON.stringify(snapshot), row = snapshot.playbackSessions[0];
    const end = row[action==='end'?'endedAtMs':'terminatedAtMs'];
    assert.equal(Date.parse(row.endTime)-end,tick); assert.equal(Date.parse(row.updateTime)-end,2*tick);
    if (action==='terminate') { assert.equal(row.serverStartAtMs-end,5000); assert.equal(row.startDelayMs,6000); }
    assert.equal(buildManifest(snapshot,{cutoff,historyPolicy:'terminal-snapshot-v1',exceptionManifest:review(snapshot)}).audit.eligible,false);
    assert.equal(buildManifest(snapshot,{cutoff,historyPolicy:'terminal-snapshot-v2'}).audit.eligible,false);
    const result = buildManifest(snapshot,{cutoff,historyPolicy:'terminal-snapshot-v2',exceptionManifest:review(snapshot)});
    assert.equal(result.audit.eligible,true); assert.equal(result.historyPreservation.policy,'terminal-snapshot-v2');
    assert.equal(result.historyPreservation.decisions[0].temporalEvidence.terminalSampleDeltaMs,tick);
    const audit = sourceAudit(snapshot,{cutoff,historyPolicy:'terminal-snapshot-v2'});
    assert.equal(audit.historySummary.eligible,1); assert.equal(audit.historySummary.separateClockSamples,1);
    assert.equal(audit.historySummary.countdownCancellations,action==='terminate'?1:0);
    assert.deepEqual(audit.historySummary.terminalSampleDeltaMs,{min:tick,max:tick});
    assert.equal(JSON.stringify(snapshot),original);
  }
});

test('v2 countdown rule is bounded by original writer delay, never an arbitrary future-start tolerance', async () => {
  const mutations = [r=>{r.startDelayMs=3999;},r=>{r.startDelayMs=30001;},r=>{delete r.startDelayMs;},
    r=>{r.serverStartAtMs=r.terminatedAtMs+r.startDelayMs+1;},r=>{r.serverStartAtMs=1.5;},
    r=>{r.createdAtMs=r.serverStartAtMs-r.startDelayMs+1;},r=>{r.state='RUNNING';},
    r=>{r.state='ENDED';r.endedAtMs=r.terminatedAtMs;r.terminatedAtMs=0;}];
  for (const mutate of mutations) {
    const snapshot=await legacyClockFixture();mutate(snapshot.playbackSessions[0]);
    assert.equal(buildManifest(snapshot,{cutoff,historyPolicy:'terminal-snapshot-v2',exceptionManifest:review(snapshot)}).audit.eligible,false);
  }
});

test('v2 separate clock samples require exact writer metadata and recorded chronological bounds', async () => {
  const mutations = [r=>{r.endTime=new Date(r.terminatedAtMs-1).toISOString();},
    r=>{r.endTime=new Date(Date.parse(r.updateTime)+1).toISOString();},r=>{delete r.updateTime;},
    r=>{r.updatedAtMs++;},r=>{r.updateTime=new Date(cutoff).toISOString();},r=>{r.endTime='2025-02-30T00:00:00Z';}];
  for (const mutate of mutations) {
    const snapshot=await legacyClockFixture();mutate(snapshot.playbackSessions[0]);
    assert.equal(buildManifest(snapshot,{cutoff,historyPolicy:'terminal-snapshot-v2',exceptionManifest:review(snapshot)}).audit.eligible,false);
  }
});

test('actual automatic end then later terminal command is reviewable only under explicit v3, without repair', async () => {
  for (const tick of [1,7,37]) {
    const snapshot=await legacyClockFixture('auto-end-then-terminate',tick), row=snapshot.playbackSessions[0], before=JSON.stringify(snapshot);
    assert.equal(row.version,3); assert.equal(row.updatedAtMs-row.endedAtMs,17003);
    assert.deepEqual(row.commandLog.map(c=>[c.action,c.state,c.version,c.resultVersion]),[['preview','PREVIEW',1,1],['start','RUNNING',2,2],['terminate','ENDED',3,3]]);
    assert.equal(buildManifest(snapshot,{cutoff,historyPolicy:'terminal-snapshot-v2',exceptionManifest:review(snapshot)}).audit.eligible,false);
    assert.equal(buildManifest(snapshot,{cutoff,historyPolicy:'terminal-snapshot-v3'}).audit.eligible,false);
    const result=buildManifest(snapshot,{cutoff,historyPolicy:'terminal-snapshot-v3',exceptionManifest:review(snapshot)});
    assert.equal(result.audit.eligible,true); assert.equal(result.historyPreservation.decisions[0].temporalEvidence.automaticEndFollowup,true);
    assert.equal(result.historyPreservation.decisions[0].temporalEvidence.elapsedAtEndMs,120037);
    assert.equal(sourceAudit(snapshot,{cutoff,historyPolicy:'terminal-snapshot-v3'}).historySummary.automaticEndFollowups,1);
    assert.equal(JSON.stringify(snapshot),before);
  }
});

test('v3 rejects illegal duration/pause/current state and tampered or incomplete command evidence', async () => {
  const mutations=[r=>{r.expectedDurationMs=120038;},r=>{r.expectedDurationMs=-1;},r=>{r.expectedDurationMs='120000';},
    r=>{r.expectedDurationMs=0;r.duration=0;},r=>{r.pausedAccumulatedMs=1;},r=>{r.pausedAtMs=1;},
    r=>{r.state='RUNNING';},r=>{r.commandLog.pop();},r=>{r.commandLog.reverse();},
    r=>{r.commandLog[2].commandId=r.commandLog[1].commandId;},r=>{r.lastCommandId='different';},
    r=>{r.commandLog[2].action='resume';},r=>{r.commandLog[2].state='TERMINATED';},r=>{r.commandLog[2].version=4;},
    r=>{r.commandLog[0].resultVersion=2;},r=>{r.version=4;},
    r=>{r.commandLog[2].createdAt=new Date(r.updatedAtMs-1).toISOString();},
    r=>{r.updateTime=new Date(Date.parse(r.commandLog[2].createdAt)-1).toISOString();},
    r=>{r.endTime=new Date(r.updatedAtMs+1).toISOString();},
    r=>{r.commandLog[1].createdAt=new Date(r.serverStartAtMs+1).toISOString();},
    r=>{r.commandLog[0].commandId=' ';},r=>{r.commandLog[2].createdAt='invalid';},
    r=>{r.commandLog[2].resultVersion=2;},r=>{r.startDelayMs=30001;},
    r=>{r.terminatedAtMs=r.endedAtMs;},r=>{r.updateTime=new Date(cutoff).toISOString();}];
  const original=await legacyClockFixture('auto-end-then-terminate');
  for(const mutate of mutations){const snapshot=structuredClone(original);mutate(snapshot.playbackSessions[0]);
    assert.equal(buildManifest(snapshot,{cutoff,historyPolicy:'terminal-snapshot-v3',exceptionManifest:review(snapshot)}).audit.eligible,false);}
  const current=structuredClone(original);current.venues[0].currentSessionId=current.playbackSessions[0].id;
  assert.equal(buildManifest(current,{cutoff,historyPolicy:'terminal-snapshot-v3',exceptionManifest:review(current)}).audit.eligible,false);
});
