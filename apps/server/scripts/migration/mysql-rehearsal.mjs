import { createCipheriv, createDecipheriv, createHash, randomBytes } from "node:crypto";
import { readFile } from "node:fs/promises";
import { readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";
import mysql from "mysql2/promise";
import { assessRehearsal, collections, key, links, loadBackupEvidence, rehearsalScope, versionFingerprint } from "./audit-snapshot.mjs";

const snake = name => name.replace(/[A-Z]/g, c => "_" + c.toLowerCase());
const table = name => "`" + snake(name) + "`";
const hash = value => createHash("sha256").update(JSON.stringify(value)).digest("hex");
const fields = {
  media: ["name"], appPackages: ["platform"], coursePackages: ["name"], actionTypes: ["name"], lessonTypes: ["name"],
  actions: ["name"], courses: ["name","script"], templates: ["name","script"], schedules: ["beginTime"],
  tvScreens: ["accountNamespace"], playbackSessions: ["accountNamespace","state"], venues: ["name","accountNamespace"],
  users: ["username","accountNamespace"], authSessions: ["client"]
};

function relationTable(owner, field) { return table(owner + "_" + field); }
function idField(owner) { return owner === "tvScreens" ? "deviceId" : "id"; }
const protectedExtras = new Set(["users","authSessions","tvScreens"]);
function encryptionKey(hex) {
  if (typeof hex !== "string" || !/^[a-f0-9]{64}$/i.test(hex)) throw new Error("A 32-byte INFINI_REHEARSAL_KEY_HEX is required");
  return Buffer.from(hex, "hex");
}
function encodeExtras(owner, id, extras, keyHex) {
  const text = JSON.stringify(extras);
  if (!protectedExtras.has(owner)) return text;
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", encryptionKey(keyHex), iv);
  cipher.setAAD(Buffer.from(JSON.stringify([owner,id])));
  const ciphertext = Buffer.concat([cipher.update(text,"utf8"),cipher.final()]);
  return ["gcm1",iv.toString("base64"),cipher.getAuthTag().toString("base64"),ciphertext.toString("base64")].join(".");
}
function decodeExtras(owner, id, text, keyHex) {
  if (!protectedExtras.has(owner)) return JSON.parse(text);
  const secret = encryptionKey(keyHex);
  try {
    const [version,iv,tag,ciphertext] = text.split(".");
    if (version !== "gcm1") throw new Error();
    const decipher = createDecipheriv("aes-256-gcm", secret, Buffer.from(iv,"base64"));
    decipher.setAAD(Buffer.from(JSON.stringify([owner,id])));
    decipher.setAuthTag(Buffer.from(tag,"base64"));
    const plaintext = Buffer.concat([decipher.update(Buffer.from(ciphertext,"base64")),decipher.final()]);
    return JSON.parse(plaintext.toString("utf8"));
  } catch {
    throw new Error("Cannot decrypt a protected rehearsal row");
  }
}
function safeError(error) {
  // mysql2 can attach the complete INSERT statement and row literals to the exception.
  if (error.sql !== undefined || error.sqlMessage !== undefined) {
    const code = /^ER_[A-Z0-9_]+$/.test(error.code) ? error.code : "QUERY_FAILED";
    return new Error("Rehearsal database error: " + code);
  }
  return error;
}
async function checkTarget(db) {
  const [[target]] = await db.query("SELECT DATABASE() AS dbName");
  if (!/^infini_rehearsal_[a-z0-9_]+$/.test(target.dbName || "")) throw new Error("Select a dedicated infini_rehearsal_* database");
  return target.dbName;
}

async function prepareTables(db) {
  // DDL auto-commits. The first table reserves this rehearsal schema before any entity DDL.
  const [existing] = await db.query("SHOW TABLES");
  const allowed = new Set(["migration_ledger", "historical_course_versions", "historical_schedule_courses", ...collections.map(snake), ...links.map(([o,f]) => snake(o + "_" + f))]);
  const names = existing.map(row => Object.values(row)[0]);
  if (names.length && (!names.includes("migration_ledger") || names.some(name => !allowed.has(name)))) {
    throw new Error("Rehearsal database has unrecognized tables");
  }
  if (names.includes("migration_ledger")) {
    const [columns] = await db.query("SHOW COLUMNS FROM migration_ledger");
    if (!["approval_hash","policy_version"].every(field => columns.some(column => column.Field === field))) {
      throw new Error("Use a new isolated rehearsal database; legacy approval ledger is unsupported");
    }
  }
  await db.query("CREATE TABLE IF NOT EXISTS migration_ledger (id TINYINT PRIMARY KEY, snapshot_hash CHAR(64) NOT NULL, " +
    "collection_order TEXT NOT NULL, approval_hash CHAR(64) NOT NULL, policy_version TINYINT NOT NULL) ENGINE=InnoDB");
  for (const name of collections) {
    const columns = fields[name].map(field => table(field) + " LONGTEXT NULL");
    await db.query("CREATE TABLE IF NOT EXISTS " + table(name) + " (external_id VARBINARY(512) PRIMARY KEY, " +
      "source_order INT UNSIGNED NOT NULL UNIQUE, id_value TEXT NOT NULL, field_order TEXT NOT NULL, extras LONGTEXT NOT NULL, " +
      columns.join(", ") + ") ENGINE=InnoDB DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin");
  }
  for (const [owner, field, target] of links) {
    await db.query("CREATE TABLE IF NOT EXISTS " + relationTable(owner,field) + " (" +
      "owner_id VARBINARY(512) NOT NULL, ordinal INT UNSIGNED NOT NULL, target_id VARBINARY(512) NOT NULL, value_text TEXT NOT NULL, " +
      "PRIMARY KEY(owner_id, ordinal), FOREIGN KEY(owner_id) REFERENCES " + table(owner) + "(external_id), " +
      "FOREIGN KEY(target_id) REFERENCES " + table(target) + "(external_id)) ENGINE=InnoDB");
  }
  await db.query("CREATE TABLE IF NOT EXISTS historical_course_versions (" +
    "external_id VARBINARY(512) NOT NULL, fingerprint BINARY(64) NOT NULL, PRIMARY KEY(external_id,fingerprint)) ENGINE=InnoDB");
  await db.query("CREATE TABLE IF NOT EXISTS historical_schedule_courses (" +
    "owner_id VARBINARY(512) PRIMARY KEY, target_id VARBINARY(512) NOT NULL, fingerprint BINARY(64) NOT NULL, value_text TEXT NOT NULL, " +
    "FOREIGN KEY(owner_id) REFERENCES schedules(external_id), " +
    "FOREIGN KEY(target_id,fingerprint) REFERENCES historical_course_versions(external_id,fingerprint)) ENGINE=InnoDB");
}

function encodeEntity(name, record, index, keyHex) {
  const extras = {...record};
  const id = record[idField(name)];
  delete extras[idField(name)];
  const projected = fields[name].map(field => {
    const value = record[field];
    if (value == null || (field !== "script" && typeof value !== "string")) return null;
    delete extras[field];
    return field === "script" ? JSON.stringify(value) : value;
  });
  for (const [owner, field, , kind] of links) {
    if (owner !== name || !(field in record)) continue;
    // Keep null/empty string/empty list distinct from a missing field.
    if (kind === "many" ? record[field]?.length : record[field] != null && record[field] !== "") delete extras[field];
  }
  return [key(id), index, JSON.stringify(id), JSON.stringify(Object.keys(record)), encodeExtras(name, key(id), extras, keyHex), ...projected];
}

async function fill(db, source, keyHex) {
  const live = new Set(source.courses.map(course => key(course.id)));
  const historical = new Map();
  for (const name of collections) {
    const columns = ["external_id","source_order","id_value","field_order","extras",...fields[name].map(snake)];
    const rows = source[name].map((record, i) => encodeEntity(name, record, i, keyHex));
    // Bounded by bytes as scripts and embedded metadata may vary substantially in size.
    let batch = [], size = 0;
    const insert = async () => { await db.query("INSERT INTO " + table(name) + " (" + columns.map(table).join(",") + ") VALUES ?", [batch]); };
    for (const row of rows) {
      const bytes = Buffer.byteLength(JSON.stringify(row));
      if (batch.length && size + bytes > 512_000) { await insert(); batch = []; size = 0; }
      batch.push(row); size += bytes;
    }
    if (batch.length) await insert();
  }
  for (const [owner, field, , kind] of links) {
    const rows = [];
    for (const record of source[owner]) {
      const value = record[field];
      if (value == null || value === "") continue;
      if (owner === "schedules" && field === "courseId" && !live.has(key(value))) {
        const fingerprint = versionFingerprint(value,record.courseName,record.version);
        historical.set(key(record.id), {target: key(value), fingerprint, value: JSON.stringify(value)});
        continue;
      }
      const refs = kind === "many" ? value : [value];
      refs.forEach((ref, i) => rows.push([key(record[idField(owner)]),i,key(ref),JSON.stringify(ref)]));
    }
    for (let start = 0; start < rows.length; start += 500) {
      await db.query("INSERT INTO " + relationTable(owner,field) + " (owner_id,ordinal,target_id,value_text) VALUES ?", [rows.slice(start,start+500)]);
    }
  }
  const versions = new Map();
  for (const {target,fingerprint} of historical.values()) versions.set(fingerprint,[target,fingerprint]);
  if (versions.size) {
    await db.query("INSERT INTO historical_course_versions (external_id,fingerprint) VALUES ?", [[...versions.values()]]);
    const refs = [...historical].map(([owner,row]) => [owner,row.target,row.fingerprint,row.value]);
    await db.query("INSERT INTO historical_schedule_courses (owner_id,target_id,fingerprint,value_text) VALUES ?",[refs]);
  }
}

export async function readSnapshot(db, {keyHex = process.env.INFINI_REHEARSAL_KEY_HEX} = {}) {
  try { return await reconstruct(db, keyHex); }
  catch (error) { throw safeError(error); }
}

async function reconstruct(db, keyHex) {
  await checkTarget(db);
  const [[ledger]] = await db.query("SELECT collection_order FROM migration_ledger WHERE id=1");
  if (!ledger) throw new Error("Missing completed rehearsal");
  const data = {};
  const order = JSON.parse(ledger.collection_order);
  if (!Array.isArray(order) || order.length !== collections.length || new Set(order).size !== collections.length ||
      order.some(name => !collections.includes(name))) throw new Error("Target collection order differs");
  for (const name of order) {
    const records = new Map();
    const [entities] = await db.query("SELECT * FROM " + table(name) + " ORDER BY source_order");
    for (const row of entities) {
      if (row.source_order !== records.size) throw new Error("Target row ordering differs");
      const record = Object.assign(Object.create(null), decodeExtras(name,row.external_id.toString(),row.extras,keyHex));
      record[idField(name)] = JSON.parse(row.id_value);
      if (key(record[idField(name)]) !== row.external_id.toString()) throw new Error("Target entity identity differs");
      for (const field of fields[name]) {
        if (row[snake(field)] !== null) record[field] = field === "script" ? JSON.parse(row[snake(field)]) : row[snake(field)];
      }
      records.set(row.external_id.toString(), {record, order: JSON.parse(row.field_order)});
    }
    for (const [owner, field, , kind] of links.filter(link => link[0] === name)) {
      const [edges] = await db.query("SELECT owner_id,ordinal,target_id,value_text FROM " + relationTable(owner,field) + " ORDER BY owner_id,ordinal");
      for (const edge of edges) {
        const {record} = records.get(edge.owner_id.toString());
        const value = JSON.parse(edge.value_text);
        if (key(value) !== edge.target_id.toString()) throw new Error("Target relationship differs");
        if (kind === "many") {
          const list = record[field] ??= [];
          if (!Array.isArray(list) || edge.ordinal !== list.length) throw new Error("Target relationship order differs");
          list.push(value);
        } else {
          if (edge.ordinal || Object.hasOwn(record,field)) throw new Error("Target relationship cardinality differs");
          record[field] = value;
        }
      }
    }
    if (name === "schedules") {
      const [history] = await db.query("SELECT * FROM historical_schedule_courses");
      const fingerprints = new Set();
      for (const edge of history) {
        const {record} = records.get(edge.owner_id.toString());
        const value = JSON.parse(edge.value_text);
        const fingerprint = versionFingerprint(value,record.courseName,record.version);
        if (Object.hasOwn(record,"courseId") || key(value) !== edge.target_id.toString() ||
            fingerprint !== edge.fingerprint.toString()) throw new Error("Historical schedule differs");
        record.courseId = value;
        fingerprints.add(fingerprint);
      }
      const [[{n}]] = await db.query("SELECT COUNT(*) AS n FROM historical_course_versions");
      if (fingerprints.size !== n) throw new Error("Historical course identity count differs");
    }
    data[name] = [...records.values()].map(({record, order: fields}) => {
      if (!Array.isArray(fields) || new Set(fields).size !== fields.length || Object.keys(record).length !== fields.length ||
          fields.some(field => !Object.hasOwn(record,field))) throw new Error("Target field mapping differs");
      return Object.fromEntries(fields.map(field => [field,record[field]]));
    });
  }
  return data;
}

export async function importSnapshot(db, source, {proof, manifest, purpose = "offline-rehearsal", keyHex = process.env.INFINI_REHEARSAL_KEY_HEX} = {}) {
  if (purpose !== "offline-rehearsal") throw new Error("Only offline-rehearsal imports are supported; production migration is unavailable");
  const cutoff = manifest === undefined ? Date.now() : Date.parse(manifest?.cutoff);
  const audit = assessRehearsal(source,proof,cutoff,manifest);
  if (!audit.eligible) throw new Error("Source audit failed: " + Object.keys(audit.issues).join(", "));
  if ([...protectedExtras].some(name => source[name].length)) encryptionKey(keyHex);
  const target = await checkTarget(db);
  const lock = "infini-rehearsal:" + hash(target).slice(0,40);
  const [[{locked}]] = await db.execute("SELECT GET_LOCK(?, 0) AS locked", [lock]);
  if (locked !== 1) throw new Error("Another import owns the rehearsal lock");
  try {
    await prepareTables(db);
    await db.beginTransaction();
    const digest = hash(source);
    const approvalHash = hash(manifest ?? null);
    const [[ledger]] = await db.query("SELECT snapshot_hash, approval_hash, policy_version FROM migration_ledger WHERE id=1 FOR UPDATE");
    if (ledger && ledger.snapshot_hash !== digest) throw new Error("Source differs from existing rehearsal");
    if (ledger && (ledger.approval_hash !== approvalHash || ledger.policy_version !== 2)) throw new Error("Approval or audit policy differs from existing rehearsal");
    if (!ledger) {
      await fill(db,source,keyHex);
      await db.execute("INSERT INTO migration_ledger (id,snapshot_hash,collection_order,approval_hash,policy_version) VALUES (1,?,?,?,2)",
        [digest,JSON.stringify(Object.keys(source)),approvalHash]);
    }
    if (hash(await readSnapshot(db,{keyHex})) !== digest) throw new Error("Target differs from source");
    await db.commit();
    return {...rehearsalScope, reused: !!ledger, sha256: digest, counts: audit.counts, edges: audit.edges,
      issues: audit.issues, preserved: audit.preserved, approvalManifestSha256:audit.approvalManifestSha256};
  } catch (error) {
    await db.rollback();
    throw safeError(error);
  } finally {
    await db.execute("SELECT RELEASE_LOCK(?)", [lock]);
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  let db;
  try {
    const [file, ...args] = process.argv.slice(2);
    let backupDir, manifestFile, apply = false;
    for (let i = 0; i < args.length; i++) {
      if (args[i] === "--apply" && !apply) apply = true;
      else if (args[i] === "--preserve-history" && !backupDir && args[i+1] && !args[i+1].startsWith("--")) backupDir = args[++i];
      else if (args[i] === "--exception-manifest" && !manifestFile && args[i+1] && !args[i+1].startsWith("--")) manifestFile = args[++i];
      else throw new Error("args");
    }
    if (!file || file.startsWith("--")) throw new Error("args");
    // Child-process stdin is a socket on Linux; opening /dev/stdin may return ENXIO.
    const source = JSON.parse(file === "/dev/stdin" || file === "-" ? readFileSync(0, "utf8") : await readFile(file, "utf8"));
    const proof = backupDir ? await loadBackupEvidence(backupDir) : undefined;
    const manifest = manifestFile ? JSON.parse(await readFile(manifestFile, "utf8")) : undefined;
    const cutoff = manifest === undefined ? Date.now() : Date.parse(manifest?.cutoff);
    const audit = assessRehearsal(source, proof, cutoff, manifest);
    if (!audit.eligible || !apply) {
      console.log(JSON.stringify(audit)); process.exitCode = audit.eligible ? 0 : 1;
    } else {
      db = await mysql.createConnection({database:process.env.INFINI_REHEARSAL_DB, socketPath:process.env.INFINI_MYSQL_SOCKET,
        host:process.env.INFINI_MYSQL_HOST || "127.0.0.1", port:Number(process.env.INFINI_MYSQL_PORT || 3306),
        user:process.env.INFINI_MYSQL_USER, password:process.env.INFINI_MYSQL_PASSWORD});
      console.log(JSON.stringify(await importSnapshot(db, source, {proof,manifest})));
    }
  } catch (error) {
    // A driver's message/SQL may include a whole row. Keep credentials and private DTOs out of logs.
    console.error("Offline rehearsal only; production migration unavailable. Rehearsal failed.", error.code ||
      (error.message === "args" ? "Usage: node mysql-rehearsal.mjs snapshot.json [--preserve-history backup-directory] [--exception-manifest approvals.json] [--apply]" : "Check the isolated target, input audit and previous run."));
    process.exitCode = 2;
  } finally { if (db) await db.end(); }
}
