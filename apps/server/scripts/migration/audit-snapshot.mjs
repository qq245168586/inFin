import { createHash } from "node:crypto";
import path from "node:path";
import fs from "node:fs";
import { pathToFileURL } from "node:url";

export const collections = ["media", "appPackages", "coursePackages", "actionTypes", "lessonTypes", "actions",
  "courses", "templates", "schedules", "tvScreens", "playbackSessions", "venues", "users", "authSessions"];
export const links = [
  ["coursePackages", "courseIds", "courses", "many"],
  ["actions", "typeIds", "actionTypes", "many"], ["actions", "coursePackageIds", "coursePackages", "many"],
  ["actionTypes", "coursePackageIds", "coursePackages", "many"], ["lessonTypes", "coursePackageIds", "coursePackages", "many"],
  ["courses", "coursePackageId", "coursePackages", "one"], ["courses", "typeIds", "lessonTypes", "many"],
  ["templates", "coursePackageIds", "coursePackages", "many"], ["templates", "typeIds", "lessonTypes", "many"],
  ["schedules", "courseId", "courses", "required"], ["schedules", "coursePackageId", "coursePackages", "one"],
  ["venues", "coursePackageIds", "coursePackages", "many"], ["venues", "activeCoursePackageId", "coursePackages", "one"],
  ["users", "venueId", "venues", "one"], ["users", "coursePackageIds", "coursePackages", "many"],
  ["authSessions", "userId", "users", "required"]
];

export function key(id) {
  return typeof id === "string" && id.trim() || (Number.isSafeInteger(id) ? String(id) : "");
}
function isRecord(value) { return value !== null && typeof value === "object" && !Array.isArray(value); }
const digest = value => createHash("sha256").update(JSON.stringify(value)).digest("hex");
const namespace = value => typeof value === "string" ? value.trim().toLowerCase() : "";
export const rehearsalScope = Object.freeze({purpose:"offline-rehearsal", productionEligible:false,
  productionBlockers:Object.freeze(["source-provenance-unverified", "resource-integrity-unverified", "business-mysql-repository-unverified"])});

function zonedTime(value) {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?(?:Z|[+-]\d{2}:\d{2})$/.test(value)) return NaN;
  // Date.parse silently normalizes dates such as February 30; do not approve repaired history.
  const local = new Date(value.slice(0,19) + "Z");
  if (!Number.isFinite(local.getTime()) || local.toISOString().slice(0,19) !== value.slice(0,19)) return NaN;
  return Date.parse(value);
}

function terminalTime(row) {
  const value = row[row.state === "ENDED" ? "endedAtMs" : "terminatedAtMs"];
  if (value !== undefined && value !== null && value !== 0) return Number.isSafeInteger(value) && value > 0 ? value : NaN;
  return zonedTime(row.endTime);
}

export function auditSnapshot(source) {
  return inspectSnapshot(source, Date.now()).audit;
}

function inspectSnapshot(source, cutoff) {
  const counts = {}, edges = {}, issues = {};
  const exceptions = [];
  function issue(name) { issues[name] = (issues[name] || 0) + 1; }
  function report() { return {audit:{...rehearsalScope, valid: Object.keys(issues).length === 0, counts, edges, issues}, exceptions}; }
  if (!Number.isFinite(cutoff) || cutoff <= 0 || cutoff > Date.now()) issue("invalid.auditCutoff");
  if (!isRecord(source)) { issue("invalid.document"); return report(); }
  for (const name of Object.keys(source)) if (!collections.includes(name)) issue("unknown.collection");
  const rows = {}, ids = {};
  for (const name of collections) {
    ids[name] = new Set();
    if (!Array.isArray(source[name])) issue("missing." + name);
    const values = Array.isArray(source[name]) ? source[name] : [];
    counts[name] = values.length;
    rows[name] = values.filter(item => {
      if (isRecord(item)) return true;
      issue("invalid." + name + ".row");
      return false;
    });
    for (const row of rows[name]) {
      const field = name === "tvScreens" ? "deviceId" : "id";
      const id = key(row[field]);
      if (!id) issue("missing." + name + "." + field);
      else if (ids[name].has(id)) issue("duplicate." + name + "." + field);
      else ids[name].add(id);
    }
  }
  for (const [name, field, target, kind] of links) {
    const edge = name + "." + field;
    edges[edge] = 0;
    for (const row of rows[name]) {
      const value = row[field];
      if (value == null || value === "") {
        if (kind === "required") issue("missing." + edge);
        continue;
      }
      if (kind === "many" && !Array.isArray(value)) { issue("invalid." + edge); continue; }
      const seen = new Set();
      for (const ref of kind === "many" ? value : [value]) {
        edges[edge]++;
        const id = key(ref);
        if (!ids[target].has(id)) issue("orphan." + edge);
        if (seen.has(id)) issue("duplicate." + edge);
        seen.add(id);
      }
    }
  }
  for (const name of ["actionTypes", "lessonTypes", "actions"]) {
    const groups = new Map();
    for (const row of rows[name]) {
      let normalized = String(row.name ?? "").trim().toLowerCase();
      if (name !== "actions") normalized = normalized.replace(/(?:\s*\.(?:mp4|mov|m4v|webm|avi|mkv|mpeg|mpg|wmv))+$/i, "").trim();
      if (!Array.isArray(row.coursePackageIds)) continue;
      for (const id of row.coursePackageIds) {
        const pair = JSON.stringify([key(id),normalized]);
        if (!groups.has(pair)) groups.set(pair, {kind:"duplicate." + name + ".packageName", packageId:id,
          nameKey:normalized, sourceIds:[]});
        groups.get(pair).sourceIds.push(row.id);
      }
    }
    for (const identity of groups.values()) {
      if (identity.sourceIds.length < 2) continue;
      const count = identity.sourceIds.length - 1;
      issues[identity.kind] = (issues[identity.kind] || 0) + count;
      exceptions.push({identity, count});
    }
  }
  for (const row of rows.schedules) {
    const fingerprint = versionFingerprint(row.courseId, row.courseName, row.version);
    if (!ids.courses.has(key(row.courseId)) && fingerprint && zonedTime(row.beginTime) < cutoff) {
      exceptions.push({identity:{kind:"orphan.schedules.courseId",sourceId:row.id}, count:1, fingerprint});
    }
  }
  const namespaces = new Map();
  for (const venue of rows.venues) {
    const active = venue.activeCoursePackageId;
    if (active != null && active !== "" && (!Array.isArray(venue.coursePackageIds) ||
        !venue.coursePackageIds.some(id => key(id) === key(active)))) issue("unbound.venues.activeCoursePackageId");
    const ns = namespace(venue.accountNamespace);
    if (ns) {
      if (namespaces.has(ns)) issue("duplicate.venues.accountNamespace");
      namespaces.set(ns, (namespaces.get(ns) || 0) + 1);
    }
  }
  const schedules = new Map(rows.schedules.map(row => [key(row.id),row]));
  for (const field of ["accountNamespace", "scheduleId", "courseId"]) edges["playbackSessions." + field] = 0;
  for (const session of rows.playbackSessions) {
    const terminal = ["ENDED", "TERMINATED"].includes(session.state);
    const end = terminalTime(session);
    const historical = terminal && end > 0 && end < cutoff;
    if (!terminal && !["PREVIEW", "SCHEDULED", "RUNNING", "PAUSED"].includes(session.state)) issue("invalid.playbackSessions.state");
    if (terminal && !historical) issue("invalid.playbackSessions.terminalTime");
    for (const field of ["accountNamespace", "scheduleId", "courseId"]) {
      const ref = field === "accountNamespace" ? namespace(session[field]) : key(session[field]);
      const edge = "playbackSessions." + field;
      if (!ref) { issue("missing." + edge); continue; }
      edges[edge]++;
      const exists = field === "accountNamespace" ? namespaces.has(ref) : ids[field === "scheduleId" ? "schedules" : "courses"].has(ref);
      if (!exists) {
        const kind = "orphan." + edge;
        issue(kind);
        // Terminal snapshots stay in extras, never become live FK targets or active sessions.
        if (historical) exceptions.push({identity:{kind,sourceId:session.id},count:1});
      }
    }
    const schedule = schedules.get(key(session.scheduleId));
    if (schedule && key(schedule.courseId) !== key(session.courseId)) issue("mismatch.playbackSessions.courseId");
  }
  for (const row of rows.courses) {
    if (!isRecord(row.script)) issue("invalid.courses.script");
  }
  const slots = new Set();
  for (const device of rows.tvScreens) {
    if (!device.accountNamespace || !Number(device.screenNumber)) continue;
    const slot = JSON.stringify([String(device.accountNamespace).trim().toLowerCase(),Number(device.screenNumber)]);
    if (slots.has(slot)) issue("duplicate.tvScreens.venueSlot");
    slots.add(slot);
  }
  return report();
}

// A deleted course may have several published versions. Matching the id alone cannot verify a schedule.
export function versionFingerprint(id, name, version) {
  if (!key(id) || typeof name !== "string" || !name.trim() ||
      !(typeof version === "string" && version.trim() || Number.isFinite(version))) return null;
  return createHash("sha256").update(JSON.stringify([key(id), name, version])).digest("hex");
}

export function historyEvidence(courses, seen = new Set()) {
  for (const course of courses) {
    const fingerprint = versionFingerprint(course?.id, course?.name, course?.version);
    if (fingerprint) seen.add(fingerprint);
  }
  return seen;
}

export async function loadBackupEvidence(directory) {
  const seen = new Set();
  let files = 0;
  for (const entry of await fs.promises.readdir(directory, {withFileTypes:true})) {
    if (!entry.isFile() || !/^db\..+\.json$/.test(entry.name)) continue;
    const snapshot = JSON.parse(await fs.promises.readFile(path.join(directory,entry.name), "utf8"));
    if (!Array.isArray(snapshot?.courses)) throw new Error("Invalid historical backup");
    historyEvidence(snapshot.courses, seen);
    files++;
  }
  if (!files) throw new Error("No database backups found");
  return seen;
}

// Exception manifests are human review records, NOT authenticated source manifests.
// {schemaVersion:1, purpose:"offline-rehearsal", snapshotSha256, cutoff:<zoned ISO>, approvals:[]}
// Every approval has approvedBy/reason and exactly one identity:
// - {kind:"duplicate.<collection>.packageName", packageId, nameKey, sourceIds:[all IDs in source order]}
// - {kind:"orphan.schedules.courseId", sourceId} plus archived id/name/version evidence
// - {kind:"orphan.playbackSessions.<field>", sourceId} for past ENDED/TERMINATED rows only
// No wildcards, automatic approval generation, or production eligibility are supported.
export function assessRehearsal(source, proof, cutoff = Date.now(), manifest) {
  const {audit, exceptions} = inspectSnapshot(source, cutoff);
  const preserved = {};
  let manifestValid = true;
  if (manifest !== undefined) {
    const keys = ["schemaVersion","purpose","snapshotSha256","cutoff","approvals"];
    manifestValid = isRecord(manifest) && Object.keys(manifest).length === keys.length && keys.every(field => Object.hasOwn(manifest,field)) &&
      manifest.schemaVersion === 1 && manifest.purpose === "offline-rehearsal" && manifest.snapshotSha256 === digest(source) &&
      Number.isFinite(cutoff) && zonedTime(manifest.cutoff) === cutoff && Array.isArray(manifest.approvals);
    if (manifestValid) {
      const used = new Set();
      for (const approval of manifest.approvals) {
        const index = exceptions.findIndex(({identity, fingerprint}) => isRecord(approval) &&
          Object.keys(approval).length === Object.keys(identity).length + 2 &&
          Object.hasOwn(approval,"approvedBy") && Object.hasOwn(approval,"reason") &&
          typeof approval.approvedBy === "string" && !!approval.approvedBy.trim() &&
          typeof approval.reason === "string" && !!approval.reason.trim() &&
          Object.entries(identity).every(([field,value]) => Object.hasOwn(approval,field) && JSON.stringify(approval[field]) === JSON.stringify(value)) &&
          (!fingerprint || proof instanceof Set && proof.has(fingerprint)));
        if (index < 0 || used.has(index)) { manifestValid = false; break; }
        used.add(index);
        const {identity, count} = exceptions[index];
        preserved[identity.kind] = (preserved[identity.kind] || 0) + count;
      }
    }
    if (!manifestValid) {
      audit.issues["invalid.exceptionManifest"] = 1;
      audit.valid = false;
      for (const kind of Object.keys(preserved)) delete preserved[kind];
    }
  }
  const eligible = manifestValid && Object.entries(audit.issues).every(([kind, count]) => preserved[kind] === count);
  return {...audit, preserved, eligible, approvalManifestSha256:manifestValid && manifest !== undefined ? digest(manifest) : null};
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    if (process.argv.length !== 3) throw new Error("expected one snapshot");
    const report = auditSnapshot(JSON.parse(fs.readFileSync(process.argv[2], "utf8")));
    console.log(JSON.stringify(report, null, 2));
    process.exitCode = report.valid ? 0 : 1;
  } catch {
    console.error("Cannot audit snapshot. Supply one readable JSON file.");
    process.exitCode = 2;
  }
}
