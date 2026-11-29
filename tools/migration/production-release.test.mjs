import test from "node:test";
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { maintenanceConfiguration, validateReleaseArguments, assertRollbackSnapshot, assertDataRoot, assertBackupParent, assertMaintenanceReady, readFreshHttps } from "./production-release.mjs";

test("self HTTPS probes never reuse proxy sockets or follow redirects and cap response bytes", async () => {
  const mock = (size, status) => (_url, options, callback) => {
    assert.equal(options.agent, false);
    assert.equal(options.headers.Connection, "close");
    assert.notEqual(options.rejectUnauthorized, false);
    const request = new EventEmitter();
    request.destroy = error => request.emit("error", error);
    request.end = () => { const response = new EventEmitter(); response.statusCode = status; callback(response); response.emit("data", Buffer.alloc(size)); response.emit("end"); };
    return request;
  };
  assert.equal((await readFreshHttps("https://fixture.invalid", {}, mock(0, 302))).status, 302);
  await assert.rejects(readFreshHttps("https://fixture.invalid", {}, mock(1024*1024+1, 200)), /HTTPS_PROBE_TOO_LARGE/);
});

test("backup parent must be private before maintenance or stopping writers", () => {
  const directory = { isDirectory: () => true, uid: 0, mode: 0o700 };
  assert.doesNotThrow(() => assertBackupParent("/backup", () => directory, value => value));
  for (const changes of [{mode:0o755}, {uid:1000}, {isDirectory:()=>false}]) {
    assert.throws(() => assertBackupParent("/backup", () => ({...directory,...changes}), value => value), /BACKUP_PARENT/);
  }
  assert.throws(() => assertBackupParent("/backup", () => directory, () => "/elsewhere"), /BACKUP_PARENT/);
});

test("maintenance verification waits for a fresh proxy response and fails closed", async () => {
  const statuses = [200, 502, 503];
  let calls = 0;
  await assertMaintenanceReady(async () => { calls++; return statuses.shift(); }, async () => {});
  assert.equal(calls, 3);
  await assert.rejects(assertMaintenanceReady(async () => 200, async () => {}), /EXTERNAL_WRITES_NOT_FENCED/);
  await assert.rejects(assertMaintenanceReady(async () => {throw Error("network");}, async () => {}), /EXTERNAL_WRITES_NOT_FENCED/);
});

test("maintenance touches only the two Infini API locations", () => {
  const input = 'location /api/ { proxy_pass http://tmy; }\nlocation = /infini/api/ops/mqtt/stream {\n proxy_pass http://127.0.0.1:3100/api/ops/mqtt/stream;\n}\nlocation ^~ /infini/api/ {\n proxy_pass http://127.0.0.1:3100/api/;\n}\n';
  const generation = "a".repeat(64);
  const output = maintenanceConfiguration(input, generation);
  assert.ok(output.startsWith('location /api/ { proxy_pass http://tmy; }\n'));
  assert.equal(output.split('if (-f /var/lib/infini/deploy-maintenance.flag)').length, 3);
  assert.equal(output.split(`proxy_set_header X-Infini-Release ${generation};`).length, 3);
  assert.equal(maintenanceConfiguration(output, generation), output);
  assert.throws(() => maintenanceConfiguration('location /api/ { }', generation));
  assert.throws(() => maintenanceConfiguration(input + input, generation));
  assert.throws(() => maintenanceConfiguration(output, "b".repeat(64)));
  assert.throws(() => maintenanceConfiguration(input, ""));
});

test("candidate and installed processes require the explicit canonical production data root", () => {
  const canonical = value => value === "/var/lib/infini-link" ? "/var/lib/infini" : value;
  assert.doesNotThrow(() => assertDataRoot({INFINI_DATA_ROOT:"/var/lib/infini"},"/var/lib/infini",canonical));
  assert.throws(() => assertDataRoot({},"/var/lib/infini",canonical));
  assert.throws(() => assertDataRoot({INFINI_DATA_ROOT:"relative"},"/var/lib/infini",canonical));
  assert.throws(() => assertDataRoot({INFINI_DATA_ROOT:"/tmp/empty"},"/var/lib/infini",canonical));
});

test("old runtime may not rewrite or discard latest business data before rollback", () => {
  assert.doesNotThrow(() => assertRollbackSnapshot('{"courses":[{"id":1}],"users":[]}', '{"users":[], "courses":[{"id":1}]}'));
  assert.throws(() => assertRollbackSnapshot('{"courses":[{"id":1}]}', '{"courses":[]}'), /ROLLBACK_DATA_REWRITTEN/);
  assert.throws(() => assertRollbackSnapshot('{"courses":[],"newField":1}', '{"courses":[]}'), /ROLLBACK_DATA_REWRITTEN/);
});

test("release requires explicit final hashes and a bounded operator identifier", () => {
  const args = ["--apply", "r20261129", "a".repeat(40), "/var/tmp/infini-runtime.tgz", "b".repeat(64)];
  assert.equal(validateReleaseArguments(args).releaseId, "r20261129");
  for (const bad of [[], ["--apply"], ["--apply", "../escape", ...args.slice(2)],
    ["--apply", args[1], "main", ...args.slice(3)], ["--apply", args[1], args[2], "/etc/passwd", args[4]]]) {
    assert.throws(() => validateReleaseArguments(bad));
  }
});
