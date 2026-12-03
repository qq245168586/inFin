import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createHash } from "node:crypto";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import test from "node:test";
import { buildArtifact, verifyArtifact, SOURCE_INPUTS } from "./release-artifact.mjs";
import * as artifact from "./release-artifact.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
const digest = file => createHash("sha256").update(fs.readFileSync(file)).digest("hex");
const runtimeHelpers = ["runtime-preflight.mjs", "preserve-runtime-config.mjs", "release-recovery.mjs", "production-host.mjs", "production-release.mjs"]
  .map(name => "tools/migration/" + name);
const verificationHelpers = ["verify-postgres.sh", "backend-ci.test.mjs", "postgres-services-e2e.test.mjs",
  "postgres-acceptance.test.mjs", "postgres-business-e2e.test.mjs", "host-preflight.test.mjs"]
  .map(name => "tools/migration/" + name);

function command(program, args, options = {}) {
  const result = spawnSync(program, args, {encoding:"utf8", ...options});
  assert.equal(result.status, 0, result.stderr || result.error?.message);
  return result.stdout.trim();
}

function fixture(t, gateSuffix = "") {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "infini-artifact-test-"));
  t.after(() => fs.rmSync(root, {recursive:true, force:true}));
  const repo = path.join(root, "repo"), bin = path.join(root, "bin");
  fs.mkdirSync(repo); fs.mkdirSync(bin);
  const put = (name, body, mode = 0o644) => {
    const target = path.join(repo, name);
    fs.mkdirSync(path.dirname(target), {recursive:true});
    fs.writeFileSync(target, body, {mode});
  };
  for (const input of SOURCE_INPUTS) {
    if (path.extname(input)) put(input, input.endsWith("package.json") ? '{"packageManager":"pnpm@10.11.0"}' : "fixture\n");
    else put(input + "/fixture.txt", "committed fixture\n");
  }
  for (const name of ["release-artifact.mjs", "workbench-deploy-server.sh"]) {
    put("tools/migration/" + name, fs.readFileSync(path.join(here, name)), 0o755);
  }
  put("tools/migration/apply-json-release.sh", "#!/bin/sh\necho must-not-apply >&2\nexit 91\n", 0o755);
  put("tools/migration/check-idle.mjs", "// committed fixture idle gate\n");
  for (const name of runtimeHelpers) put(name, "// committed runtime helper: " + name + "\n");
  for (const name of verificationHelpers) put(name, "# committed verification fixture\n");
  put("apps/mqtt-client/src/server.js", "// committed fixture MQTT runtime\n");
  put("tools/migration/verify-backend.sh", `#!/bin/sh
set -eu
root="$(cd "$(dirname "$0")/../.." && pwd)"
FIXTURE_LOG=${JSON.stringify(path.join(root, "commands.log"))}
test -f "$root/apps/server/src/fixture.txt"
test ! -e "$root/apps/server/storage"
test ! -e "$root/apps/server/dist/stale.js"
printf 'gate\\n' >> "$FIXTURE_LOG"
mkdir -p "$root/apps/server/dist"
printf '// compiled fixture\\n' > "$root/apps/server/dist/main.js"
${gateSuffix}
`, 0o755);
  put(".gitignore", "*.ignored\nnode_modules/\ndist/\nstorage/\noutputs/\ncoverage/\nallure-results/\n");
  put("README.md", "Committed fixture checkout\n");
  const git = (...args) => command("git", ["-c", "core.hooksPath=/dev/null", "-c", "commit.gpgSign=false", "-C", repo, ...args]);
  git("init", "-q");
  git("add", ".");
  git("-c", "user.name=Artifact Fixture", "-c", "user.email=fixture@example.invalid", "commit", "-qm", "Synthetic final commit");
  const commit = git("rev-parse", "HEAD");
  fs.writeFileSync(path.join(bin, "pnpm"), `#!/bin/sh
set -eu
FIXTURE_LOG=${JSON.stringify(path.join(root, "commands.log"))}
if [ "$1" = --version ]; then printf '10.11.0\\n'; exit 0; fi
printf 'install %s\\n' "$*" >> "$FIXTURE_LOG"
`, {mode:0o755});
  const env = {...process.env, PATH:bin + path.delimiter + process.env.PATH, FIXTURE_LOG:path.join(root, "commands.log")};
  const archive = path.join(root, "final.tgz");
  return {repo, root, archive, commit, env, git, put,
    build:() => buildArtifact({repo, archive, expectedCommit:commit, env}),
    verify:() => verifyArtifact({repo, archive, expectedCommit:commit, expectedSha256:digest(archive)})};
}

function rewriteArchive(f, mutation) {
  command("python3", ["-c", `
import io, sys, tarfile
p, mutation = sys.argv[1:]
with tarfile.open(p, "r:gz") as archive:
    members = [(member, archive.extractfile(member).read()) for member in archive]
with tarfile.open(p + ".rewrite", "w:gz") as archive:
    for member, data in members:
        if member.name == "apps/server/dist/main.js":
            if mutation == "traversal": member.name = "../escaped"
            elif mutation == "absolute": member.name = "/tmp/escaped"
            elif mutation == "backslash": member.name = "..\\\\escaped"
            elif mutation in ("symlink", "hardlink"):
                member.type = tarfile.SYMTYPE if mutation == "symlink" else tarfile.LNKTYPE
                member.linkname = "../../escaped"; data = b""
            elif mutation == "bytes": data = b"tampered runtime"
            member.size = len(data)
        if mutation == "apply" and member.name == "tools/migration/apply-json-release.sh":
            data = b"tampered installer"; member.size = len(data)
        archive.addfile(member, io.BytesIO(data))
        if mutation == "duplicate" and member.name == "apps/server/dist/main.js":
            archive.addfile(member, io.BytesIO(data))
    if mutation == "extra":
        member = tarfile.TarInfo("apps/server/storage/db.json"); member.size = 2
        archive.addfile(member, io.BytesIO(b"{}"))
import os
os.replace(p + ".rewrite", p)
`, f.archive, mutation]);
  const sidecar = f.archive + ".provenance.json";
  const proof = JSON.parse(fs.readFileSync(sidecar, "utf8"));
  proof.archiveSha256 = digest(f.archive);
  fs.writeFileSync(sidecar, JSON.stringify(proof));
}

test("final full commit builds from clean allowlist, reruns the gate, and binds both manifests and installer", t => {
  const f = fixture(t);
  fs.mkdirSync(path.join(f.repo, "apps/server/dist"));
  fs.writeFileSync(path.join(f.repo, "apps/server/dist/stale.js"), "not committed");
  fs.mkdirSync(path.join(f.repo, "apps/server/storage"));
  fs.writeFileSync(path.join(f.repo, "apps/server/storage/db.json"), "not a release input");
  f.build();
  const result = f.verify();
  assert.equal(result.provenance.commit, f.commit);
  assert.equal(result.provenance.kind, "infini-json-runtime");
  assert.equal(result.provenance.archiveSha256, digest(f.archive));
  assert.equal(result.provenance.applyScriptSha256, digest(path.join(f.repo, "tools/migration/apply-json-release.sh")));
  for (const name of runtimeHelpers) {
    const source = result.provenance.sourceFiles.find(entry => entry.path === name);
    assert.ok(source, "Required helper is bound to source commit: " + name);
    assert.deepEqual(result.provenance.files.find(entry => entry.path === name), source);
  }
  assert.ok(result.provenance.files.some(entry => entry.path === "apps/server/dist/main.js"));
  assert.ok(!result.provenance.files.some(entry => /storage|stale|node_modules/.test(entry.path)));
  assert.ok(!result.provenance.files.some(entry => entry.path.startsWith("apps/websimulator/")));
  assert.equal(result.provenance.build.gate.path, "tools/migration/verify-backend.sh");
  assert.equal(result.provenance.build.gate.exitCode, 0);
  const operations = fs.readFileSync(f.env.FIXTURE_LOG, "utf8").trim().split("\n");
  assert.equal(operations.length, 3);
  assert.ok(operations.slice(0,2).every(line => line.includes("install --frozen-lockfile")));
  assert.equal(operations[2], "gate");
});

test("clean build forwards only explicit PG/test tools, preserves empty password, and forces CI", () => {
  assert.equal(typeof artifact.cleanBuildEnv, "function");
  const allowed = { PATH:"/trusted/bin", HOME:"/test/home", TMPDIR:"/test/tmp", LANG:"C", LC_ALL:"C", TZ:"UTC", PNPM_HOME:"/pnpm",
    INFINI_POSTGRES_HOST:"/test/socket", INFINI_POSTGRES_PORT:"55437", INFINI_POSTGRES_USER:"postgres",
    INFINI_POSTGRES_PASSWORD:"", INFINI_POSTGRES_DATABASE:"postgres", INFINI_POSTGRES_TEST_ALLOW_CREATE:"1",
    INFINI_POSTGRES_REPORT_DIR:"/test/report", INFINI_PG_DUMP_PATH:"/tools/pg_dump", INFINI_PG_RESTORE_PATH:"/tools/pg_restore",
    INFINI_MOSQUITTO_BIN:"/tools/mosquitto", INFINI_TEST_MOSQUITTO_BIN:"/tools/mosquitto",
    INFINI_MOSQUITTO_PASSWD_BIN:"/tools/mosquitto_passwd", INFINI_TEST_MOSQUITTO_PASSWD_BIN:"/tools/mosquitto_passwd",
    INFINI_TEST_FFMPEG:"/tools/ffmpeg", INFINI_TEST_NGINX:"/tools/nginx" };
  const denied = Object.fromEntries(["NODE_OPTIONS", "NODE_PATH", "LD_PRELOAD", "DYLD_INSERT_LIBRARIES", "PGPASSWORD", "PGHOST", "PGSERVICE",
    "INFINI_MYSQL_PASSWORD", "INFINI_DATA_ROOT", "INFINI_DB_PASSWORD", "MQTT_PASSWORD", "INFINI_INTERNAL_SERVICE_TOKEN",
    "INFINI_POSTGRES_UNREVIEWED", "INFINI_MIGRATION_TEST_BUNDLE", "INFINI_PRESERVATION_KEY_HEX", "HTTPS_PROXY", "FIXTURE_LOG"].map(key => [key, "must-not-leak"]));
  const input = Object.freeze({ ...allowed, ...denied, CI:"false" });
  assert.deepEqual(artifact.cleanBuildEnv(input), { ...allowed, CI:"true" });
  assert.equal(input.CI, "false");
  assert.deepEqual(artifact.cleanBuildEnv({}), { CI:"true" });
});

test("clean artifact gate receives PG and tool values, but no caller secrets or bundle override", t => {
  const f = fixture(t, `test "$INFINI_POSTGRES_HOST" = /test/socket
test "\${INFINI_POSTGRES_PASSWORD+x}" = x
test -z "$INFINI_POSTGRES_PASSWORD"
test "$INFINI_POSTGRES_TEST_ALLOW_CREATE" = 1
test "$INFINI_PG_DUMP_PATH" = /tools/pg_dump
test "$INFINI_TEST_MOSQUITTO_PASSWD_BIN" = /tools/mosquitto_passwd
test "$INFINI_TEST_NGINX" = /tools/nginx
test "$CI" = true
test -z "\${MQTT_PASSWORD+x}\${INFINI_MIGRATION_TEST_BUNDLE+x}\${INFINI_MYSQL_HOST+x}"`);
  Object.assign(f.env, { INFINI_POSTGRES_HOST:"/test/socket", INFINI_POSTGRES_PASSWORD:"", INFINI_POSTGRES_TEST_ALLOW_CREATE:"1",
    INFINI_PG_DUMP_PATH:"/tools/pg_dump", INFINI_TEST_MOSQUITTO_PASSWD_BIN:"/tools/mosquitto_passwd", INFINI_TEST_NGINX:"/tools/nginx",
    MQTT_PASSWORD:"NEVER_IN_ARTIFACT", INFINI_MIGRATION_TEST_BUNDLE:"/wrong/source", INFINI_MYSQL_HOST:"wrong-db" });
  f.build();
  const proof = f.verify().provenance;
  assert.equal(proof.kind, "infini-json-runtime");
  assert.doesNotMatch(JSON.stringify(proof), /NEVER_IN_ARTIFACT|\/test\/socket|\/wrong\/source/);
});

for (const helper of verificationHelpers) {
  test(`requires committed verification helper ${helper} before dependency installation`, t => {
    const f = fixture(t);
    f.git("rm", helper);
    f.git("-c", "user.name=Artifact Fixture", "-c", "user.email=fixture@example.invalid", "commit", "-qm", "Missing verification helper");
    assert.throws(() => buildArtifact({ ...f, expectedCommit:f.git("rev-parse", "HEAD") }), /Missing committed verification input/);
    assert.equal(fs.existsSync(f.env.FIXTURE_LOG), false);
    assert.equal(fs.existsSync(f.archive), false);
  });
}

for (const helper of runtimeHelpers) {
  test(`requires committed runtime helper ${helper} before installing or running the gate`, t => {
    const f = fixture(t);
    f.git("rm", helper);
    f.git("-c", "user.name=Artifact Fixture", "-c", "user.email=fixture@example.invalid", "commit", "-qm", "Missing runtime helper");
    const commit = f.git("rev-parse", "HEAD");
    assert.throws(() => buildArtifact({...f, expectedCommit:commit}), /Missing committed runtime helper/);
    assert.ok(!fs.existsSync(f.env.FIXTURE_LOG));
    assert.ok(!fs.existsSync(f.archive));
  });
}

test("ignored gate outputs do not dirty source or enter the artifact", t => {
  const outputs = ["outputs/test-results", "apps/server/outputs", "apps/server/coverage", "apps/server/allure-results",
    "apps/mqtt-client/outputs", "apps/websimulator/outputs/contract-cache", "apps/server/node_modules/.vite"];
  const f = fixture(t, outputs.map(name => `mkdir -p "$root/${name}"\nprintf 'gate output' > "$root/${name}/result.json"`).join("\n"));
  for (const name of outputs) f.put(name + "/previous.json", "ignored checkout output");
  f.build();
  const proof = f.verify().provenance;
  for (const entry of [...proof.sourceFiles, ...proof.files]) {
    assert.ok(!/(?:^|\/)(?:outputs|coverage|allure-results|node_modules)(?:\/|$)/.test(entry.path), entry.path);
  }
});

test("abbreviated or wrong expected commits never build", t => {
  const f = fixture(t);
  for (const commit of [f.commit.slice(0,7), "f".repeat(40), "HEAD", "--help"]) {
    assert.throws(() => buildArtifact({...f, expectedCommit:commit}), /commit|SHA|HEAD/i);
  }
  assert.ok(!fs.existsSync(f.archive));
  assert.ok(!fs.existsSync(f.env.FIXTURE_LOG));
});

for (const change of ["unstaged", "staged", "untracked", "ignored", "assume-unchanged"]) {
  test(`rejects ${change} source without running a build`, t => {
    const f = fixture(t), source = "apps/server/src/fixture.txt";
    if (change === "assume-unchanged") f.git("update-index", "--assume-unchanged", source);
    f.put(change === "untracked" ? "apps/server/src/new.ts" : change === "ignored" ? "apps/server/src/new.ignored" : source, "dirty");
    if (change === "staged") f.git("add", source);
    assert.throws(f.build, /dirty|untracked|modified|match/i);
    assert.ok(!fs.existsSync(f.archive));
    assert.ok(!fs.existsSync(f.env.FIXTURE_LOG));
  });
}

test("requires a clean final checkout, including changes outside backend inputs", t => {
  const f = fixture(t);
  f.put("README.md", "uncommitted checkout\n");
  assert.throws(f.build, /dirty|untracked|modified/i);
  assert.ok(!fs.existsSync(f.env.FIXTURE_LOG));
});

test("rejects committed source symlinks", t => {
  const f = fixture(t);
  fs.symlinkSync("../../../../outside", path.join(f.repo, "apps/server/src/link"));
  f.git("add", ".");
  f.git("-c", "user.name=Artifact Fixture", "-c", "user.email=fixture@example.invalid", "commit", "-qm", "Invalid linked input");
  assert.throws(() => buildArtifact({...f, expectedCommit:f.git("rev-parse", "HEAD")}), /regular|symlink|mode/i);
});

for (const suffix of ["exit 17", 'printf changed > "$root/apps/mqtt-client/src/server.js"']) {
  test("failed gate or modified build inputs cannot produce provenance", t => {
    const f = fixture(t, suffix);
    assert.throws(f.build, /gate|failed|modified|match/i);
    assert.ok(!fs.existsSync(f.archive));
    assert.ok(!fs.existsSync(f.archive + ".provenance.json"));
  });
}

test("verification rejects wrong SHA, missing or edited provenance and tampered archive", t => {
  const f = fixture(t); f.build();
  assert.throws(() => verifyArtifact({...f, expectedCommit:"f".repeat(40), expectedSha256:digest(f.archive)}), /commit/i);
  assert.throws(() => verifyArtifact({...f, expectedCommit:f.commit, expectedSha256:"0".repeat(64)}), /hash|digest|SHA-256/i);
  const sidecar = f.archive + ".provenance.json", proof = fs.readFileSync(sidecar);
  fs.unlinkSync(sidecar);
  assert.throws(f.verify, /ENOENT|provenance/i);
  fs.writeFileSync(sidecar, JSON.stringify({...JSON.parse(proof), applyScriptSha256:"0".repeat(64)}));
  assert.throws(f.verify, /manifest|provenance|apply/i);
  fs.writeFileSync(sidecar, proof);
  const approved = digest(f.archive);
  fs.appendFileSync(f.archive, "tampered");
  assert.throws(() => verifyArtifact({...f, expectedCommit:f.commit, expectedSha256:approved}), /hash|digest|SHA-256/i);
});

for (const mutation of ["traversal", "absolute", "backslash", "symlink", "hardlink", "duplicate", "extra", "bytes", "apply"]) {
  test(`rejects ${mutation} archive even when the supplied archive hash matches`, t => {
    const f = fixture(t); f.build(); rewriteArchive(f, mutation);
    assert.throws(f.verify, /archive|manifest|path|link|duplicate|allowlist|hash|file/i);
    assert.ok(!fs.existsSync(path.join(f.root, "escaped")));
  });
}

test("existing outputs are never overwritten", t => {
  const f = fixture(t);
  fs.writeFileSync(f.archive + ".provenance.json", "preserve");
  assert.throws(f.build, /exist/i);
  assert.equal(fs.readFileSync(f.archive + ".provenance.json", "utf8"), "preserve");
  assert.ok(!fs.existsSync(f.env.FIXTURE_LOG));
});

test("package CLI requires an explicit final commit and emits its paired provenance", t => {
  const f = fixture(t), entry = path.join(f.repo, "tools/migration/workbench-deploy-server.sh");
  const missing = spawnSync("bash", [entry, "--package-only", f.archive], {encoding:"utf8", env:f.env});
  assert.notEqual(missing.status, 0);
  assert.match(missing.stderr, /expected-commit/);
  assert.ok(!fs.existsSync(f.archive));
  const valid = spawnSync("bash", [entry, "--package-only", f.archive, "--expected-commit", f.commit], {encoding:"utf8", env:f.env});
  assert.equal(valid.status, 0, valid.stderr);
  assert.match(valid.stdout, /Verified runtime artifact/);
  assert.equal(f.verify().provenance.commit, f.commit);
});

test("deploy CLI rejects invalid artifacts before reporting verified or delegating apply", t => {
  const f = fixture(t); f.build();
  const result = spawnSync("bash", [path.join(f.repo, "tools/migration/workbench-deploy-server.sh"),
    "--deploy-artifact", f.archive, "--expected-commit", f.commit, "--expected-sha256", "0".repeat(64)], {
    encoding:"utf8", env:f.env, timeout:10000
  });
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /SHA-256/);
  assert.doesNotMatch(result.stderr, /Artifact verified|must-not-apply/);
});

test("deploy-artifact verifies without rebuilding and remains fail-closed even with override variables", t => {
  const f = fixture(t); f.build();
  const before = fs.readFileSync(f.env.FIXTURE_LOG, "utf8");
  const result = spawnSync("bash", [path.join(f.repo, "tools/migration/workbench-deploy-server.sh"),
    "--deploy-artifact", f.archive, "--expected-commit", f.commit, "--expected-sha256", digest(f.archive)], {
    encoding:"utf8", env:{...f.env, INFINI_RELEASE_APPROVAL_READY:"true", INFINI_ALLOW_DEPLOY:"1"}, timeout:10000
  });
  assert.equal(result.status, 1, result.stderr);
  assert.match(result.stderr, /Artifact verified/);
  assert.match(result.stderr, /Production release blocked/);
  assert.doesNotMatch(result.stderr, /must-not-apply/);
  assert.equal(fs.readFileSync(f.env.FIXTURE_LOG, "utf8"), before);
});
