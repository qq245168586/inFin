import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import test from "node:test";

for (const name of ["workbench-deploy-server.sh", "apply-json-release.sh"]) {
test(`${name} exits before building, connecting or changing services`, () => {
  const script = fileURLToPath(new URL(`./${name}`, import.meta.url));
  const result = spawnSync("/bin/bash", [script], {
    encoding: "utf8",
    env: { PATH: "/usr/bin:/bin", HOME: "/nonexistent-release-test", INFINI_INSTANCE_ID: "must-not-connect" },
    timeout: 2000
  });
  assert.equal(result.status, 1);
  assert.match(result.stderr, /Production release blocked/);
  if (name === "workbench-deploy-server.sh") assert.match(result.stderr, /--package-only/);
  assert.equal(result.stdout, "");
  assert.equal(result.error, undefined);
});
}
