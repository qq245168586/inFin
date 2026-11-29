import assert from "node:assert/strict";
import { createHash, randomBytes } from "node:crypto";
import { test } from "node:test";
import mysql from "mysql2/promise";
import { historyEvidence } from "../audit-snapshot.mjs";
import { importSnapshot, readSnapshot } from "../mysql-rehearsal.mjs";

test("MySQL 8 offline import, verified replay, write conflict and zero writes on invalid source", async () => {
  const connection = await mysql.createConnection({
    database: process.env.INFINI_REHEARSAL_DB,
    socketPath: process.env.INFINI_MYSQL_SOCKET || undefined,
    host: process.env.INFINI_MYSQL_HOST || "127.0.0.1",
    port: Number(process.env.INFINI_MYSQL_PORT || 3306),
    user: process.env.INFINI_MYSQL_USER, password: process.env.INFINI_MYSQL_PASSWORD
  });
  try {
    const source = { schedules: [{id: 4, courseId: "7", coursePackageId: 1, beginTime: "2026-10-01T00:00:00Z"}],
      media: [], appPackages: [], coursePackages: [{id: 1, courseIds: [7,9]}], actionTypes: [], lessonTypes: [],
      actions: [], courses: [{id: 7, name: "中文 / Русский", script: {z: 0, a: {zero: 0}}, typeIds: [], extra: null},
        {name: "Two", id: 9, script: {}, coursePackageId: null}], templates: [], tvScreens: [{deviceId: "TV-case"}],
      playbackSessions: [], venues: [], users: [], authSessions: [] };
    await assert.rejects(importSnapshot(connection, {...source, schedules: [{id: 4,courseId: 888}]}), /audit/i);
    assert.equal((await connection.query("SHOW TABLES"))[0].length, 0);
    const keyHex = randomBytes(32).toString("hex");
    const proof = historyEvidence([{id: 11, name: "Expired course", version: "v1"}]);
    const testPassword = randomBytes(24).toString("hex");
    source.users.push({id: 1, username: "fixture", passwordPlain: testPassword});
    source.users.push({id: 2, username: "other-fixture"});
    source.authSessions.push({id: 55, userId: 1, accessToken: testPassword});
    source.tvScreens[0].pairToken = testPassword;
    source.actions.push({id: 1, name: "Legacy", coursePackageIds: [1]}, {id: 2, name: "Legacy", coursePackageIds: [1]});
    source.schedules.push({id: 5, courseId: 11, courseName: "Expired course", version: "v1", beginTime: "2019-01-01T01:00:00Z"});
    source.coursePackages.push({id:"2",courseIds:[9,7]});
    source.actions[0].coursePackageIds = ["2",1];
    source.actionTypes.push({id:21,name:"Type",coursePackageIds:[1,"2"]});
    source.lessonTypes.push({id:31,name:"Lesson",coursePackageIds:["2",1]});
    source.actions[0].typeIds = [21];
    source.courses[0].typeIds = [31];
    source.courses[0].coursePackageId = 1;
    source.templates.push({id:"template-1",name:"Warmup",kind:"warmup",coursePackageIds:["2",1],typeIds:[31],script:{steps:[]}});
    source.venues.push({id:"venue-1",accountNamespace:"site",coursePackageIds:["2",1],activeCoursePackageId:"2"});
    source.users[0].coursePackageIds = [1,"2"];
    source.playbackSessions.push({id:"session-old",state:"TERMINATED",accountNamespace:"deleted-site",
      scheduleId:"999",courseId:999,terminatedAtMs:1,lastCommandId:"original-command"});
    source.playbackSessions.push({id:"session-live",state:"RUNNING",accountNamespace:"site",scheduleId:"4",courseId:7});
    const manifest = {schemaVersion:1,purpose:"offline-rehearsal",cutoff:"2026-01-01T00:00:00Z",
      snapshotSha256:createHash("sha256").update(JSON.stringify(source)).digest("hex"),
      approvals:[{kind:"duplicate.actions.packageName",packageId:1,nameKey:"legacy",sourceIds:[1,2]},
        {kind:"orphan.schedules.courseId",sourceId:5},
        ...["accountNamespace","scheduleId","courseId"].map(field => ({kind:"orphan.playbackSessions."+field,sourceId:"session-old"}))]
        .map(entry => ({...entry,approvedBy:"fixture-reviewer",reason:"Reviewed offline fixture"}))};
    const options = {proof, keyHex, manifest};
    await assert.rejects(importSnapshot(connection, source, {keyHex}), /audit/i);
    await assert.rejects(importSnapshot(connection, source, {proof: new Set(), keyHex}), /audit/i);
    await assert.rejects(importSnapshot(connection, source, {proof, keyHex}), /audit/i);
    await assert.rejects(importSnapshot(connection, source, {...options, purpose:"production"}), /offline/i);
    await assert.rejects(importSnapshot(connection, source, {...options, keyHex: ""}), /key/i);
    for (const bad of [
      {...source,venues:[{...source.venues[0],coursePackageIds:[1]}]},
      {...source,playbackSessions:[{...source.playbackSessions[0],state:"RUNNING"}]}
    ]) {
      const updatedManifest = {...manifest,snapshotSha256:createHash("sha256").update(JSON.stringify(bad)).digest("hex")};
      await assert.rejects(importSnapshot(connection, bad, {...options,manifest:updatedManifest}), /audit/i);
    }
    assert.equal((await connection.query("SHOW TABLES"))[0].length, 0);
    const result = await importSnapshot(connection, source, options);
    assert.equal(result.reused, false);
    assert.deepEqual(result.issues, {"orphan.schedules.courseId":1, "duplicate.actions.packageName":1,
      "orphan.playbackSessions.accountNamespace":1,"orphan.playbackSessions.scheduleId":1,"orphan.playbackSessions.courseId":1});
    assert.equal(result.productionEligible, false);
    assert.equal(result.purpose, "offline-rehearsal");
    assert.equal(result.approvalManifestSha256, createHash("sha256").update(JSON.stringify(manifest)).digest("hex"));
    assert.equal(JSON.stringify(await readSnapshot(connection, options)), JSON.stringify(source));
    assert.equal((await importSnapshot(connection, source, options)).reused, true);
    const changedApproval = {...manifest,approvals:manifest.approvals.map(entry => ({...entry,reason:"Different review"}))};
    await assert.rejects(importSnapshot(connection, source, {...options,manifest:changedApproval}), /approval/i);
    for (const [relation, owner, expected] of [
      ["actions_course_package_ids","1",["2",1]], ["action_types_course_package_ids","21",[1,"2"]],
      ["lesson_types_course_package_ids","31",["2",1]], ["templates_course_package_ids","template-1",["2",1]],
      ["venues_course_package_ids","venue-1",["2",1]], ["users_course_package_ids","1",[1,"2"]]
    ]) {
      const [rows] = await connection.query("SELECT ordinal,value_text FROM " + relation + " WHERE owner_id=? ORDER BY ordinal",[owner]);
      assert.deepEqual(rows.map(row => row.ordinal),[0,1]);
      assert.deepEqual(rows.map(row => JSON.parse(row.value_text)),expected);
    }
    const [[{n: historical}]] = await connection.query("SELECT COUNT(*) AS n FROM historical_schedule_courses");
    const [[{n: live}]] = await connection.query("SELECT COUNT(*) AS n FROM courses WHERE external_id = '11'");
    assert.equal(historical, 1); assert.equal(live, 0);
    for (const table of ["users", "auth_sessions", "tv_screens"]) {
      const [[row]] = await connection.query("SELECT extras FROM " + table);
      assert.ok(!row.extras.includes(testPassword));
    }
    await assert.rejects(readSnapshot(connection, {keyHex: randomBytes(32).toString("hex")}), /decrypt/i);
    const [protectedRows] = await connection.query("SELECT external_id, extras FROM users ORDER BY source_order");
    await connection.execute("UPDATE users SET extras=? WHERE external_id=?", [protectedRows[0].extras,protectedRows[1].external_id]);
    await assert.rejects(readSnapshot(connection, options), /decrypt/i);
    await connection.execute("UPDATE users SET extras=? WHERE external_id=?", [protectedRows[1].extras,protectedRows[1].external_id]);
    const [[identity]] = await connection.query("SELECT external_id FROM historical_course_versions");
    await assert.rejects(connection.query("DELETE FROM historical_course_versions WHERE external_id=?", [identity.external_id]), {code:"ER_ROW_IS_REFERENCED_2"});
    const [refs] = await connection.query("SELECT COUNT(*) AS n FROM course_packages_course_ids");
    assert.equal(refs[0].n, 4);
    const [[original]] = await connection.query("SELECT extras FROM course_packages WHERE external_id='1'");
    await connection.query("UPDATE course_packages SET extras=? WHERE external_id='1'", [JSON.stringify({extraMutated:12})]);
    await assert.rejects(importSnapshot(connection, source, options), /differ/i);
    await connection.execute("UPDATE course_packages SET extras=? WHERE external_id='1'", [original.extras]);
    await connection.query("UPDATE courses SET name = 'Edited' WHERE external_id = '7'");
    await assert.rejects(importSnapshot(connection, source, options), /differ/i);
    assert.equal((await readSnapshot(connection, options)).courses[0].name, "Edited");
  } finally {
    await connection.end();
  }
});
