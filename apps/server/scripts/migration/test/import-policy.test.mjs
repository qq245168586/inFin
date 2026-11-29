import assert from "node:assert/strict";
import { test } from "node:test";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { collections } from "../audit-snapshot.mjs";
import { importSnapshot } from "../mysql-rehearsal.mjs";

test("production purpose and invalid approvals fail before touching a database", async () => {
  const source = Object.fromEntries(collections.map(name => [name,[]]));
  let calls = 0;
  const db = {query:async () => { calls++; throw new Error("Database must not be touched"); }};
  await assert.rejects(importSnapshot(db,source,{purpose:"production"}), /offline/i);
  await assert.rejects(importSnapshot(db,source,{manifest:{}}), /audit/i);
  await assert.rejects(importSnapshot(db,source,{manifest:null}), /audit/i);
  assert.equal(calls,0);
});

test("CLI dry-run is offline-only and unapproved exceptions fail before any connection", () => {
  const file = fileURLToPath(new URL("../mysql-rehearsal.mjs",import.meta.url));
  const source = Object.fromEntries(collections.map(name => [name,[]]));
  const run = (...args) => spawnSync(process.execPath,[file,"/dev/stdin",...args], {
    input:JSON.stringify(source),encoding:"utf8",
    env:{...process.env,INFINI_MYSQL_SOCKET:"/nonexistent-rehearsal-test.sock"}
  });
  const clean = run();
  assert.equal(clean.status,0);
  assert.deepEqual(JSON.parse(clean.stdout).productionEligible,false);
  assert.equal(JSON.parse(clean.stdout).purpose,"offline-rehearsal");
  const production = run("--production");
  assert.equal(production.status,2);
  assert.match(production.stderr,/production migration unavailable/);
  source.coursePackages.push({id:1});
  source.actions.push({id:1,name:"private-fixture-name",coursePackageIds:[1]},
    {id:2,name:"private-fixture-name",coursePackageIds:[1]});
  const denied = run("--apply");
  assert.equal(denied.status,1);
  assert.equal(JSON.parse(denied.stdout).eligible,false);
  assert.equal(denied.stderr,"");
  assert.doesNotMatch(denied.stdout,/private-fixture-name/);
});

test("legacy ledgers without approval binding require a new database before any DDL", async () => {
  const source = Object.fromEntries(collections.map(name => [name,[]]));
  const queries = [];
  const db = {
    query:async sql => {
      queries.push(sql);
      if (sql.startsWith("SELECT DATABASE")) return [[{dbName:"infini_rehearsal_legacy_fixture"}]];
      if (sql === "SHOW TABLES") return [[{name:"migration_ledger"}]];
      if (sql === "SHOW COLUMNS FROM migration_ledger") return [[{Field:"id"},{Field:"snapshot_hash"},{Field:"collection_order"}]];
      throw new Error("Unexpected SQL; no DDL allowed");
    },
    execute:async sql => sql.includes("GET_LOCK") ? [[{locked:1}]] : [[]],
    rollback:async () => {}
  };
  await assert.rejects(importSnapshot(db,source), /new isolated rehearsal database/i);
  assert.ok(queries.every(sql => /^(SELECT|SHOW)\b/.test(sql)));
});
