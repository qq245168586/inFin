import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createHash } from "node:crypto";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { isDeepStrictEqual } from "node:util";

export const SOURCE_INPUTS = [
  ".github/workflows/backend.yml",
  ".github/workflows/postgres.yml",
  "apps/server/package.json", "apps/server/pnpm-lock.yaml", "apps/server/pnpm-workspace.yaml",
  "apps/server/tsconfig.json", "apps/server/vitest.config.mjs", "apps/server/vitest.asset-rehearsal.config.mjs",
  "apps/server/scripts", "apps/server/src", "apps/server/tests", "apps/server/openapi.json",
  "apps/mqtt-client/package.json", "apps/mqtt-client/pnpm-lock.yaml", "apps/mqtt-client/src", "apps/mqtt-client/tests",
  "apps/websimulator/src", "packages/shared/package.json", "packages/shared/src", "packages/shared/tests", "tools/migration"
];
const APPLY = "tools/migration/apply-json-release.sh";
const GATE = "tools/migration/verify-backend.sh";
const BUILDER = "tools/migration/release-artifact.mjs";
const MANIFEST = "release-manifest.json";
// SOURCE_INPUTS includes tools/migration; require these exact files, not merely that directory.
const REQUIRED_RUNTIME_HELPERS = [
  "tools/migration/runtime-preflight.mjs",
  "tools/migration/preserve-runtime-config.mjs",
  "tools/migration/release-recovery.mjs",
  "tools/migration/production-host.mjs",
  "tools/migration/production-release.mjs"
];
const REQUIRED_VERIFICATION_INPUTS = [
  GATE, BUILDER, APPLY, "tools/migration/verify-postgres.sh", "tools/migration/backend-ci.test.mjs",
  "tools/migration/postgres-services-e2e.test.mjs", "tools/migration/postgres-acceptance.test.mjs",
  "tools/migration/postgres-business-e2e.test.mjs", "tools/migration/host-preflight.test.mjs"
];
const RUNTIME_INPUTS = [
  "apps/server/package.json", "apps/server/pnpm-workspace.yaml", "apps/server/pnpm-lock.yaml", "apps/server/dist",
  "apps/mqtt-client/package.json", "apps/mqtt-client/pnpm-lock.yaml", "apps/mqtt-client/src",
  "packages/shared/package.json", "packages/shared/src", "tools/migration/check-idle.mjs", APPLY,
  ...REQUIRED_RUNTIME_HELPERS
];
const INSTALLS = ["server", "mqtt-client"].map(app => ["pnpm", "--dir", "apps/" + app, "install", "--frozen-lockfile"]);
const LIMIT = 128 * 1024 * 1024;
const sha256 = bytes => createHash("sha256").update(bytes).digest("hex");
const matches = (name, roots) => roots.some(root => name === root || name.startsWith(root + "/"));
const order = (a, b) => a.path < b.path ? -1 : a.path > b.path ? 1 : 0;
function demand(condition, message) { if (!condition) throw new Error(message); }

export function cleanBuildEnv(env) {
  const result = {};
  for (const key of ["PATH", "HOME", "TMPDIR", "TMP", "TEMP", "PNPM_HOME", "LANG", "LC_ALL", "TZ",
    "INFINI_POSTGRES_HOST", "INFINI_POSTGRES_PORT", "INFINI_POSTGRES_USER", "INFINI_POSTGRES_PASSWORD",
    "INFINI_POSTGRES_DATABASE", "INFINI_POSTGRES_TEST_ALLOW_CREATE", "INFINI_POSTGRES_REPORT_DIR",
    "INFINI_PG_DUMP_PATH", "INFINI_PG_RESTORE_PATH", "INFINI_MOSQUITTO_BIN", "INFINI_TEST_MOSQUITTO_BIN",
    "INFINI_MOSQUITTO_PASSWD_BIN", "INFINI_TEST_MOSQUITTO_PASSWD_BIN", "INFINI_TEST_FFMPEG", "INFINI_TEST_NGINX"]) {
    if (typeof env[key] === "string") result[key] = env[key];
  }
  return {...result, CI:"true"};
}

function safePath(name) {
  demand(typeof name === "string" && name.length > 0 && !/[\\\x00-\x1f\x7f]/.test(name)
    && !name.startsWith("/") && !/^[A-Za-z]:/.test(name)
    && name.split("/").every(part => part && part !== "." && part !== ".."), "Unsafe archive/source path");
  demand(!name.split("/").some(part => [".git", "node_modules", "storage", "backups"].includes(part)
    || /^\.env(?:\.|$)/.test(part) || part.endsWith(".env")), "Path outside code-only allowlist");
}

function run(program, args, options = {}) {
  const result = spawnSync(program, args, {maxBuffer:LIMIT, timeout:120_000, ...options});
  demand(!result.error && result.status === 0, `${program} gate/build command failed (${result.error?.code || result.status})`);
  return result.stdout;
}
function git(repo, args, input) {
  return run("git", ["-C", repo, ...args], {input, env:{...process.env, GIT_NO_REPLACE_OBJECTS:"1", GIT_OPTIONAL_LOCKS:"0"}});
}
function fullCommit(commit) { demand(typeof commit === "string" && /^[a-f0-9]{40}$/.test(commit), "Expected a full 40-character commit SHA"); }

/** Read exact Git objects, not a tar of a mutable developer checkout. */
function committedSource(repo, commit) {
  fullCommit(commit);
  demand(git(repo, ["rev-parse", commit + "^{commit}"]).toString().trim() === commit, "Expected commit does not resolve exactly");
  const entries = git(repo, ["ls-tree", "-rz", "--full-tree", commit, "--", ...SOURCE_INPUTS]).toString("utf8")
    .split("\0").filter(Boolean).map(row => {
      const match = /^(100644|100755) blob ([a-f0-9]{40})\t([\s\S]+)$/.exec(row);
      demand(match, "Source must contain regular files only; symlinks and gitlinks are forbidden");
      safePath(match[3]);
      demand(matches(match[3], SOURCE_INPUTS), "Source outside allowlist");
      return {path:match[3], mode:match[1] === "100755" ? 0o755 : 0o644, oid:match[2]};
    });
  for (const required of SOURCE_INPUTS) demand(entries.some(e => matches(e.path, [required])), "Missing committed input: " + required);
  for (const required of REQUIRED_RUNTIME_HELPERS) {
    demand(entries.some(entry => entry.path === required), "Missing committed runtime helper: " + required);
  }
  for (const required of REQUIRED_VERIFICATION_INPUTS) {
    demand(entries.some(entry => entry.path === required), "Missing committed verification input: " + required);
  }
  demand(entries.length <= 50000, "Too many source files");
  const objects = git(repo, ["cat-file", "--batch"], entries.map(e => e.oid).join("\n") + "\n");
  let offset = 0;
  for (const entry of entries) {
    const end = objects.indexOf(10, offset);
    const header = objects.subarray(offset, end).toString("ascii").split(" ");
    const size = Number(header[2]);
    demand(end >= offset && header[0] === entry.oid && header[1] === "blob" && Number.isSafeInteger(size)
      && size >= 0 && size <= LIMIT && end + size + 1 < objects.length, "Invalid Git object response");
    entry.bytes = objects.subarray(end + 1, end + 1 + size);
    entry.size = size;
    entry.sha256 = sha256(entry.bytes);
    offset = end + size + 2;
    demand(objects[offset - 1] === 10, "Invalid Git object boundary");
  }
  demand(offset === objects.length, "Unexpected Git object data");
  return entries.sort(order);
}
function manifest(files) { return files.map(({path, mode, size, sha256}) => ({path, mode, size, sha256})).sort(order); }

function assertClean(repo, commit, source) {
  demand(git(repo, ["rev-parse", "HEAD"]).toString().trim() === commit, "HEAD does not match expected commit");
  demand(!git(repo, ["status", "--porcelain=v1", "-z", "--untracked-files=all"]).length,
    "Dirty or untracked checkout; commit the final reviewed source first");
  // Omitting exclude-standard intentionally includes ignored, untracked source files.
  demand(!git(repo, ["ls-files", "--others", "-z", "--", ...SOURCE_INPUTS]).length, "Untracked source inputs (including ignored files)");
  for (const entry of source) {
    const filename = path.join(repo, entry.path), stat = fs.lstatSync(filename);
    demand(stat.isFile() && Boolean(stat.mode & 0o111) === (entry.mode === 0o755)
      && sha256(fs.readFileSync(filename)) === entry.sha256, "Modified source does not match commit: " + entry.path);
  }
}

function collect(root, inputs) {
  const files = [];
  function visit(name) {
    safePath(name);
    const filename = path.join(root, name), stat = fs.lstatSync(filename);
    if (stat.isDirectory()) {
      for (const child of fs.readdirSync(filename).sort()) visit(name + "/" + child);
    } else {
      demand(stat.isFile(), "Runtime/source file is not regular (symlink forbidden): " + name);
      demand(stat.size <= LIMIT, "File exceeds artifact limit");
      files.push({path:name, size:stat.size, mode:stat.mode & 0o111 ? 0o755 : 0o644, sha256:sha256(fs.readFileSync(filename))});
    }
  }
  for (const input of inputs) visit(input);
  return files.sort(order);
}

// Python's standard tar parser handles PAX/GNU metadata. Verification never extracts files.
const TAR_TOOL = String.raw`
import base64, gzip, hashlib, io, json, os, re, stat, sys, tarfile
def safe(name):
    if not name or name.startswith('/') or re.match(r'^[A-Za-z]:', name) or re.search(r'[\\\x00-\x1f\x7f]', name):
        raise ValueError('Unsafe archive path')
    if any(p in ('', '.', '..') for p in name.split('/')): raise ValueError('Unsafe archive path')
def main():
    action, root, target = sys.argv[1:]
    if action == 'create':
        names = json.load(sys.stdin)
        with open(target, 'xb') as output, gzip.GzipFile(filename='', fileobj=output, mode='wb', mtime=0) as zipped:
            with tarfile.open(fileobj=zipped, mode='w', format=tarfile.PAX_FORMAT) as archive:
                for name in names:
                    safe(name)
                    filename = os.path.join(root, name)
                    metadata = os.lstat(filename)
                    if not stat.S_ISREG(metadata.st_mode): raise ValueError('Non-regular archive source')
                    member = tarfile.TarInfo(name)
                    member.size = metadata.st_size
                    member.mode = 0o755 if metadata.st_mode & 0o111 else 0o644
                    with open(filename, 'rb') as content: archive.addfile(member, content)
        return
    if os.path.getsize(target) > 128 * 1024 * 1024: raise ValueError('Archive too large')
    entries, seen, total, envelope, installer = [], set(), 0, None, None
    with tarfile.open(target, 'r|gz') as archive:
        for member in archive:
            safe(member.name)
            if member.name in seen: raise ValueError('Duplicate archive path')
            seen.add(member.name)
            if len(seen) > 50000: raise ValueError('Too many archive entries')
            if not member.isfile() or member.linkname or member.mode not in (0o644, 0o755):
                raise ValueError('Archive links/non-regular files/modes are forbidden')
            total += member.size
            if member.size < 0 or member.size > 128 * 1024 * 1024 or total > 512 * 1024 * 1024:
                raise ValueError('Archive expanded size exceeds limit')
            capture = member.name in ('release-manifest.json', 'tools/migration/apply-json-release.sh')
            if capture and member.size > 8 * 1024 * 1024: raise ValueError('Archive manifest/apply script too large')
            checksum, chunks, count = hashlib.sha256(), [], 0
            content = archive.extractfile(member)
            while True:
                chunk = content.read(65536)
                if not chunk: break
                count += len(chunk); checksum.update(chunk)
                if capture: chunks.append(chunk)
            if count != member.size: raise ValueError('Truncated archive entry')
            entries.append(dict(path=member.name, size=count, mode=member.mode, sha256=checksum.hexdigest()))
            if member.name == 'release-manifest.json': envelope = json.loads(b''.join(chunks))
            if member.name == 'tools/migration/apply-json-release.sh': installer = base64.b64encode(b''.join(chunks)).decode('ascii')
    print(json.dumps(dict(files=entries, envelope=envelope, installer=installer)))
try: main()
except Exception as error:
    print('Archive validation failed: ' + str(error), file=sys.stderr)
    sys.exit(1)
`;

function archiveTool(action, root, archive, names) {
  const result = spawnSync("python3", ["-c", TAR_TOOL, action, root, archive], {
    encoding:"utf8", input:names ? JSON.stringify(names) : undefined, maxBuffer:32 * 1024 * 1024, timeout:120_000
  });
  demand(!result.error && result.status === 0, "Archive validation/create failed: " + (result.error?.code || result.stderr?.trim()));
  return action === "inspect" ? JSON.parse(result.stdout) : undefined;
}

function requiredRuntime(files) {
  for (const name of [...RUNTIME_INPUTS, "apps/server/dist/main.js", "apps/mqtt-client/src/server.js"]) {
    demand(files.some(entry => matches(entry.path, [name])), "Missing runtime file: " + name);
  }
}

export function verifyArtifact({repo, archive, expectedCommit, expectedSha256}) {
  fullCommit(expectedCommit);
  demand(typeof expectedSha256 === "string" && /^[a-f0-9]{64}$/.test(expectedSha256), "Expected a full archive SHA-256");
  archive = path.resolve(archive);
  const stat = fs.lstatSync(archive);
  demand(stat.isFile() && stat.size <= LIMIT, "Archive must be a bounded regular file, not a symlink");
  demand(sha256(fs.readFileSync(archive)) === expectedSha256, "Archive SHA-256 does not match approved digest");
  const sidecar = archive + ".provenance.json", proofStat = fs.lstatSync(sidecar);
  demand(proofStat.isFile() && proofStat.size <= 8 * 1024 * 1024, "Invalid provenance file");
  const provenance = JSON.parse(fs.readFileSync(sidecar, "utf8"));
  demand(provenance.commit === expectedCommit, "Provenance commit mismatch");
  demand(provenance.archiveSha256 === expectedSha256, "Provenance archive hash mismatch");
  const {archiveSha256:_, ...base} = provenance;
  const inspected = archiveTool("inspect", "", archive);
  demand(isDeepStrictEqual(base, inspected.envelope), "Embedded manifest and external provenance differ");
  demand(base.schemaVersion === 1 && base.kind === "infini-json-runtime", "Unsupported artifact manifest");
  const files = inspected.files.filter(entry => entry.path !== MANIFEST).sort(order);
  for (const file of files) {
    safePath(file.path);
    demand(matches(file.path, RUNTIME_INPUTS), "Archive file outside runtime allowlist");
  }
  demand(isDeepStrictEqual(files, base.files), "Archive files do not match manifest hashes/modes/sizes");
  requiredRuntime(files);
  const source = committedSource(repo, expectedCommit), sourceMap = new Map(source.map(entry => [entry.path, entry]));
  demand(isDeepStrictEqual(manifest(source), base.sourceFiles), "Source manifest does not match approved Git commit");
  demand(base.build?.gate?.path === GATE && base.build.gate.exitCode === 0
    && base.build.gate.sha256 === sourceMap.get(GATE)?.sha256
    && base.build.builderSha256 === sourceMap.get(BUILDER)?.sha256
    && base.build.pnpmVersion === "10.11.0" && /^\d+\.\d+\.\d+/.test(base.build.nodeVersion)
    && isDeepStrictEqual(base.build.installCommands, INSTALLS), "Invalid commit-bound build/gate evidence");
  for (const file of files.filter(entry => !entry.path.startsWith("apps/server/dist/"))) {
    demand(isDeepStrictEqual(file, manifest([sourceMap.get(file.path) || {}])[0]), "Runtime file differs from committed source: " + file.path);
  }
  const applyScript = Buffer.from(inspected.installer || "", "base64");
  demand(base.applyScriptSha256 === sourceMap.get(APPLY)?.sha256 && sha256(applyScript) === base.applyScriptSha256,
    "Apply script hash does not match the approved commit/package");
  // This is content binding, not a signature. The expected digest must come from independent approval.
  return {archive, provenance, applyScript};
}

export function buildArtifact({repo, archive, expectedCommit, env = process.env}) {
  fullCommit(expectedCommit);
  repo = fs.realpathSync(repo);
  archive = path.resolve(archive);
  const sidecar = archive + ".provenance.json";
  demand(!fs.existsSync(archive) && !fs.existsSync(sidecar), "Archive/provenance output already exists");
  demand(!matches(path.relative(repo, archive).split(path.sep).join("/"), SOURCE_INPUTS), "Output cannot be a source input");
  demand(git(repo, ["rev-parse", "HEAD"]).toString().trim() === expectedCommit, "HEAD does not match expected commit");
  const source = committedSource(repo, expectedCommit), sourceMap = new Map(source.map(entry => [entry.path, entry]));
  assertClean(repo, expectedCommit, source);
  demand(sourceMap.get(BUILDER)?.sha256 === sha256(fs.readFileSync(fileURLToPath(import.meta.url))),
    "Running artifact builder does not match final commit");
  const temporary = fs.mkdtempSync(path.join(os.tmpdir(), "infini-release-build-"));
  let published = false;
  try {
    const work = path.join(temporary, "work");
    fs.mkdirSync(work);
    for (const entry of source) {
      const filename = path.join(work, entry.path);
      fs.mkdirSync(path.dirname(filename), {recursive:true});
      fs.writeFileSync(filename, entry.bytes, {mode:entry.mode, flag:"wx"});
    }
    const buildEnv = cleanBuildEnv(env);
    const pnpmVersion = run("pnpm", ["--version"], {env:buildEnv, encoding:"utf8"}).trim();
    demand(pnpmVersion === "10.11.0", "Use pnpm 10.11.0 for a verified artifact");
    for (const [program, ...args] of INSTALLS) run(program, args, {cwd:work, env:buildEnv, stdio:"inherit", timeout:20 * 60_000});
    run("bash", [GATE], {cwd:work, env:buildEnv, stdio:"inherit", timeout:40 * 60_000});
    demand(isDeepStrictEqual(collect(work, SOURCE_INPUTS), manifest(source)), "Build/gate modified committed source inputs");
    assertClean(repo, expectedCommit, source);
    const files = collect(work, RUNTIME_INPUTS);
    requiredRuntime(files);
    const base = {
      schemaVersion:1, kind:"infini-json-runtime", commit:expectedCommit,
      applyScriptSha256:sourceMap.get(APPLY)?.sha256, sourceFiles:manifest(source), files,
      build:{builderSha256:sourceMap.get(BUILDER).sha256, nodeVersion:process.versions.node, pnpmVersion,
        installCommands:INSTALLS, gate:{path:GATE, sha256:sourceMap.get(GATE)?.sha256, exitCode:0}}
    };
    fs.writeFileSync(path.join(work, MANIFEST), JSON.stringify(base, null, 2) + "\n", {flag:"wx", mode:0o644});
    const staged = path.join(temporary, "runtime.tgz");
    archiveTool("create", work, staged, [...files.map(entry => entry.path), MANIFEST].sort());
    const provenance = {...base, archiveSha256:sha256(fs.readFileSync(staged))};
    fs.writeFileSync(staged + ".provenance.json", JSON.stringify(provenance, null, 2) + "\n", {flag:"wx", mode:0o600});
    verifyArtifact({repo, archive:staged, expectedCommit, expectedSha256:provenance.archiveSha256});
    assertClean(repo, expectedCommit, source);
    fs.copyFileSync(staged, archive, fs.constants.COPYFILE_EXCL);
    published = true;
    fs.copyFileSync(staged + ".provenance.json", sidecar, fs.constants.COPYFILE_EXCL);
    return provenance;
  } catch (error) {
    if (published) fs.unlinkSync(archive);
    throw error;
  } finally {
    fs.rmSync(temporary, {recursive:true, force:true});
  }
}

function main(args) {
  const usage = "Usage: --package-only ARCHIVE --expected-commit SHA | --deploy-artifact ARCHIVE --expected-commit SHA --expected-sha256 HASH";
  demand(args.length === 4 || args.length === 6, usage);
  const [mode, archive, commitFlag, expectedCommit, hashFlag, expectedSha256] = args;
  demand(commitFlag === "--expected-commit" && archive && ((mode === "--package-only" && args.length === 4)
    || (mode === "--deploy-artifact" && args.length === 6 && hashFlag === "--expected-sha256")), usage);
  const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
  if (mode === "--package-only") {
    const proof = buildArtifact({repo, archive, expectedCommit});
    console.log(`Verified runtime artifact: ${path.resolve(archive)}\nCommit: ${proof.commit}\nSHA-256: ${proof.archiveSha256}\nProvenance: ${path.resolve(archive)}.provenance.json`);
    return;
  }
  const result = verifyArtifact({repo, archive, expectedCommit, expectedSha256});
  console.error(`Artifact verified for commit ${result.provenance.commit}.`);
  // No environment override, local apply, Workbench, upload or rebuild is reachable here.
  throw new Error("Production release blocked: remaining configuration, health and recovery gates require integration; no apply/remote operation was delegated.");
}

if (process.argv[1] && fs.realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try { main(process.argv.slice(2)); }
  catch (error) { console.error(error.message); process.exitCode = 1; }
}
