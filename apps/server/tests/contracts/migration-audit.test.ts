import { mkdtemp, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import { auditSnapshot, historyEvidence, assessRehearsal, loadBackupEvidence } from "../../scripts/migration/audit-snapshot.mjs";

function baseline() {
  return {
    media: [], appPackages: [], coursePackages: [{ id: 1, courseIds: [7] }], actionTypes: [], lessonTypes: [],
    actions: [], courses: [{ id: 7, coursePackageId: 1, script: { metadata: { id: "seven" } } }], templates: [],
    schedules: [{ id: 1, courseId: 7, coursePackageId: 1 }], tvScreens: [], playbackSessions: [],
    venues: [{ id: "v", accountNamespace: "site", coursePackageIds: [1], activeCoursePackageId: 1 }],
    users: [{ id: 1, username: "operator", venueId: "v", coursePackageIds: [1] }],
    authSessions: [{ id: 4, userId: 1 }]
  };
}

const cutoff = Date.parse("2026-01-01T00:00:00Z");
function manifestFor(source: unknown, approvals: object[]) {
  return {schemaVersion:1, purpose:"offline-rehearsal", cutoff:new Date(cutoff).toISOString(),
    snapshotSha256:createHash("sha256").update(JSON.stringify(source)).digest("hex"),
    approvals:approvals.map(entry => ({...entry, approvedBy:"fixture-reviewer", reason:"Reviewed fixture exception"}))};
}
const nameApproval = {kind:"duplicate.actions.packageName", packageId:1, nameKey:"same", sourceIds:[1,2]};

describe("MS-MIGRATE-01 read-only source inventory", () => {
  it("counts original records and ordered package relationships without normalizing source", () => {
    const source = baseline();
    const before = JSON.stringify(source);
    const report = auditSnapshot(source);
    expect(report.valid).toBe(true);
    expect(report.counts.courses).toBe(1);
    expect(report.edges["coursePackages.courseIds"]).toBe(1);
    expect(JSON.stringify(source)).toBe(before);
  });

  it("rejects unexplained collections, orphan references, duplicate scoped names and broken scripts", () => {
    const source: any = baseline();
    source.unknownCollection = [];
    source.schedules[0].courseId = 999;
    source.actionTypes = [{id: 1, name: "TRAIN", coursePackageIds:[1]}, {id: 2, name: "train", coursePackageIds:[1]}];
    source.courses[0].script = "invalid";
    const report = auditSnapshot(source);
    expect(report.valid).toBe(false);
    expect(report.issues).toMatchObject({"unknown.collection":1, "orphan.schedules.courseId":1,
      "duplicate.actionTypes.packageName":1, "invalid.courses.script":1});
  });

  it("blocks malformed/ambiguous identities and never emits row values or credentials", () => {
    const source: any = baseline();
    source.authSessions.push({id:4, userId:23, accessToken:"secret-example", passwordPlain:"private-example"});
    source.tvScreens = [{deviceId:"TV-1", accountNamespace:"site",screenNumber:1},{deviceId:"TV-2",accountNamespace:"site",screenNumber:1}];
    const report = auditSnapshot(source);
    expect(report.issues).toMatchObject({"duplicate.authSessions.id":1, "orphan.authSessions.userId":1, "duplicate.tvScreens.venueSlot":1});
    expect(JSON.stringify(report)).not.toMatch(/secret-example|private-example|TV-1|operator/);
  });
});


it("requires both per-schedule approval and archived identity evidence for past deleted courses", () => {
  const source: any = baseline();
  source.schedules = [{id: 8, courseId: 404, courseName: "Past", version: "V1", beginTime: "2020-03-31T00:00:00Z"}];
  source.actions = [{id:1, name:"same", coursePackageIds:[1]}, {id:2, name:"same", coursePackageIds:[1]}];
  const proof = historyEvidence([{id: 404, name: "Past", version: "V1"}]);
  const time = Date.parse("2026-01-01T00:00:00Z");
  const raw = auditSnapshot(source);
  expect(raw.valid).toBe(false);
  expect(assessRehearsal(source, undefined, time).eligible).toBe(false);
  expect(assessRehearsal(source, proof, time).eligible).toBe(false);
  const approvals = [nameApproval, {kind:"orphan.schedules.courseId", sourceId:8}];
  const manifest = manifestFor(source, approvals);
  const report = assessRehearsal(source, proof, time, manifest);
  expect(report).toMatchObject({eligible:true, valid:false, issues:raw.issues, preserved:raw.issues});
  expect(assessRehearsal(source, new Set(), time, manifest).eligible).toBe(false);
  expect(assessRehearsal(source, proof, time, manifestFor(source, [nameApproval])).eligible).toBe(false);
  for (const edits of [{beginTime:"2026-01-01T00:00:00Z"}, {beginTime:"2020-01-01T00:00:00"}, {beginTime:"2020-02-30T00:00:00Z"},
    {beginTime:"garbled"}, {courseName:"Other"}, {version:"V2"}, {courseId:405}]) {
    const changed = {...source, schedules:[{...source.schedules[0], ...edits}]};
    expect(assessRehearsal(changed, proof, time, manifestFor(changed, approvals)).eligible).toBe(false);
  }
  expect(assessRehearsal({...source,unknown:[]}, proof, time).eligible).toBe(false);
});

it("never waives name conflicts merely because historical evidence is a Set", () => {
  const source: any = baseline();
  source.actions = [{id:1,name:"same",coursePackageIds:[1]}, {id:2,name:"same",coursePackageIds:[1]}];
  for (const proof of [undefined, new Set(), historyEvidence([{id:99,name:"Unrelated",version:"v1"}])]) {
    expect(assessRehearsal(source, proof, cutoff).eligible).toBe(false);
  }
  const manifest = manifestFor(source, [nameApproval]);
  expect(assessRehearsal(source, undefined, cutoff, manifest).eligible).toBe(true);
  for (const approval of [{...nameApproval, sourceIds:[1,3]}, {...nameApproval, packageId:2},
    {...nameApproval, nameKey:"different"}]) {
    expect(assessRehearsal(source, undefined, cutoff, manifestFor(source,[approval])).eligible).toBe(false);
  }
  source.actions.push({id:3,name:"same",coursePackageIds:[1]});
  expect(assessRehearsal(source, undefined, cutoff, manifest).eligible).toBe(false);
  expect(assessRehearsal(source, undefined, cutoff, manifestFor(source,[nameApproval])).eligible).toBe(false);
});

it("requires a separate exact approval for every collection and package conflict", () => {
  const source: any = baseline();
  source.coursePackages.push({id:2,courseIds:[]});
  source.actions = [{id:1,name:"same",coursePackageIds:[1,2]}, {id:2,name:"same",coursePackageIds:[1,2]}];
  source.actionTypes = [{id:10,name:"TYPE.mp4",coursePackageIds:[1]}, {id:11,name:"type",coursePackageIds:[1]}];
  source.lessonTypes = [{id:20,name:"TYPE",coursePackageIds:[2]}, {id:21,name:"type",coursePackageIds:[2]}];
  const approvals = [nameApproval, {...nameApproval,packageId:2},
    {kind:"duplicate.actionTypes.packageName",packageId:1,nameKey:"type",sourceIds:[10,11]},
    {kind:"duplicate.lessonTypes.packageName",packageId:2,nameKey:"type",sourceIds:[20,21]}];
  expect(assessRehearsal(source, undefined, cutoff, manifestFor(source,approvals)).eligible).toBe(true);
  for (let i = 0; i < approvals.length; i++) {
    expect(assessRehearsal(source, undefined, cutoff,
      manifestFor(source,approvals.filter((_,index) => index !== i))).eligible).toBe(false);
  }
});

it("rejects stale, malformed, duplicate, unused or unaudited approval manifests without leaking contents", () => {
  const source: any = baseline();
  source.actions = [{id:1,name:"same",coursePackageIds:[1]}, {id:2,name:"same",coursePackageIds:[1]}];
  const manifest = manifestFor(source,[nameApproval]);
  for (const invalid of [null, {}, {...manifest,schemaVersion:2}, {...manifest,purpose:"production"},
    {...manifest,snapshotSha256:"0".repeat(64)}, {...manifest,cutoff:"garbled"},
    {...manifest,cutoff:"2026-01-01T00:00:00"}, {...manifest,approvals:[]},
    {...manifest,approvals:[manifest.approvals[0],manifest.approvals[0]]},
    {...manifest,approvals:[{...manifest.approvals[0],approvedBy:""}]},
    {...manifest,approvals:[{...manifest.approvals[0],reason:""}]},
    {...manifest,approvals:[{...manifest.approvals[0],unexpected:"private-marker"}]},
    manifestFor(source,[nameApproval,{kind:"orphan.schedules.courseId",sourceId:123}])]) {
    const report = assessRehearsal(source, undefined, cutoff, invalid);
    expect(report.eligible).toBe(false);
    expect(JSON.stringify(report)).not.toMatch(/private-marker|fixture-reviewer|Reviewed fixture/);
  }
  expect(assessRehearsal(source, undefined, cutoff + 1, manifest).eligible).toBe(false);
});

it("requires active packages to be bound and never repairs source values", () => {
  const source: any = baseline();
  source.coursePackages.push({id:2,courseIds:[]});
  for (const bound of [[1], [], null, undefined]) {
    source.venues[0].coursePackageIds = bound;
    source.venues[0].activeCoursePackageId = 2;
    const before = JSON.stringify(source);
    expect(auditSnapshot(source).issues).toMatchObject({"unbound.venues.activeCoursePackageId":1});
    expect(JSON.stringify(source)).toBe(before);
  }
  source.venues[0].coursePackageIds = [2,1];
  expect(auditSnapshot(source).valid).toBe(true);
  for (const active of [null, "", undefined]) {
    source.venues[0].coursePackageIds = [];
    source.venues[0].activeCoursePackageId = active;
    expect(auditSnapshot(source).valid).toBe(true);
  }
});

it.each(["PREVIEW", "SCHEDULED", "RUNNING", "PAUSED"])("blocks dangling %s sessions even with per-reference approvals", state => {
  const source: any = baseline();
  source.playbackSessions = [{id:"ps", state, accountNamespace:"missing", scheduleId:"999",courseId:999,
    endedAtMs:1,terminatedAtMs:1}];
  const approvals = ["accountNamespace","scheduleId","courseId"].map(field =>
    ({kind:"orphan.playbackSessions." + field, sourceId:"ps"}));
  const report = assessRehearsal(source, undefined, cutoff, manifestFor(source,approvals));
  expect(report.eligible).toBe(false);
  expect(report.issues).toMatchObject({"orphan.playbackSessions.accountNamespace":1,
    "orphan.playbackSessions.scheduleId":1,"orphan.playbackSessions.courseId":1});
});

it("validates live session references, missing values, ambiguous namespaces and course identity", () => {
  const source: any = baseline();
  const session = {id:"ps",state:"RUNNING",accountNamespace:" SITE ",scheduleId:"1",courseId:7};
  source.playbackSessions = [session];
  expect(auditSnapshot(source).valid).toBe(true);
  for (const field of ["accountNamespace","scheduleId","courseId"]) {
    source.playbackSessions = [{...session,[field]:null}];
    expect(auditSnapshot(source).valid).toBe(false);
  }
  source.playbackSessions = [{...session,state:"UNKNOWN"}];
  expect(auditSnapshot(source).issues).toMatchObject({"invalid.playbackSessions.state":1});
  source.playbackSessions = [session];
  source.courses.push({id:8,script:{}});
  source.playbackSessions = [{...session,courseId:8}];
  expect(auditSnapshot(source).issues).toMatchObject({"mismatch.playbackSessions.courseId":1});
  source.playbackSessions = [session];
  source.venues.push({...source.venues[0],id:"other"});
  expect(auditSnapshot(source).valid).toBe(false);
});

it.each(["ENDED", "TERMINATED"])("preserves %s orphans only with past terminal time and individual approvals", state => {
  const source: any = baseline();
  const endField = state === "ENDED" ? "endedAtMs" : "terminatedAtMs";
  const session = {id:"ps",state,accountNamespace:"deleted",scheduleId:"999",courseId:999,[endField]:1};
  source.playbackSessions = [session];
  const approvals = ["accountNamespace","scheduleId","courseId"].map(field =>
    ({kind:"orphan.playbackSessions." + field,sourceId:"ps"}));
  expect(assessRehearsal(source, new Set(), cutoff).eligible).toBe(false);
  expect(assessRehearsal(source, undefined, cutoff, manifestFor(source,approvals)).eligible).toBe(true);
  expect(assessRehearsal(source, undefined, cutoff, manifestFor(source,approvals.slice(1))).eligible).toBe(false);
  for (const end of [undefined,0,-1,"1",cutoff,cutoff+1]) {
    source.playbackSessions = [{...session,[endField]:end}];
    expect(assessRehearsal(source, undefined, cutoff, manifestFor(source,approvals)).eligible).toBe(false);
  }
  source.playbackSessions = [{...session,[endField]:undefined,endTime:"2020-01-01T00:00:00Z"}];
  expect(assessRehearsal(source, undefined, cutoff, manifestFor(source,approvals)).eligible).toBe(true);
});

it("always labels eligibility as offline-only, including clean snapshots and approved exceptions", () => {
  expect(assessRehearsal(baseline())).toMatchObject({eligible:true,purpose:"offline-rehearsal",productionEligible:false});
  expect(assessRehearsal(baseline()).productionBlockers).toEqual(expect.arrayContaining([
    "source-provenance-unverified","resource-integrity-unverified","business-mysql-repository-unverified"]));
});

it("rejects invalid or future cutoffs instead of aging future records into approved history", () => {
  const source: any = baseline();
  source.playbackSessions = [{id:"ps",state:"ENDED",endedAtMs:Date.parse("2099-01-01T00:00:00Z"),
    accountNamespace:"site",scheduleId:"999",courseId:7}];
  const future = Date.parse("2100-01-01T00:00:00Z");
  const manifest = {...manifestFor(source,[{kind:"orphan.playbackSessions.scheduleId",sourceId:"ps"}]),
    cutoff:new Date(future).toISOString()};
  expect(assessRehearsal(source, undefined, future, manifest).eligible).toBe(false);
  for (const invalid of [NaN, Infinity, -1, future]) {
    expect(assessRehearsal(baseline(), undefined, invalid).eligible).toBe(false);
  }
});


it("reads backup evidence from database backups only and rejects missing or malformed files", async () => {
  const directory = await mkdtemp(path.join(tmpdir(),"infini-history-proof-"));
  try {
    await writeFile(path.join(directory,"unrelated.json"), JSON.stringify({courses:[{id:2,name:"Other",version:"1"}]}));
    await expect(loadBackupEvidence(directory)).rejects.toThrow(/No database backups/);
    const courses = [{id:1,name:"Original",version:"1"}];
    await writeFile(path.join(directory,"db.autosave.20200101-001.json"), JSON.stringify({courses}));
    expect(await loadBackupEvidence(directory)).toEqual(historyEvidence(courses));
    await writeFile(path.join(directory,"db.autosave.bad.json"), "{}");
    await expect(loadBackupEvidence(directory)).rejects.toThrow(/Invalid historical backup/);
  } finally { await rm(directory,{recursive:true,force:true}); }
});
