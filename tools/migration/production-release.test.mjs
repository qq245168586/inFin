import test from "node:test";
import assert from "node:assert/strict";
import { maintenanceConfiguration, validateReleaseArguments, assertRollbackSnapshot, assertDataRoot } from "./production-release.mjs";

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
