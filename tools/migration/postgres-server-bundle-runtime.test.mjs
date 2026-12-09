import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, lstat, rm } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { createRequire, isBuiltin } from 'node:module';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { buildServerBundle, collectRuntimeSpecifiers } from './postgres-server-bundle.mjs';

const execute = promisify(execFile);
const hash = bytes => createHash('sha256').update(bytes).digest('hex');

async function packageFile(name, fromRequire) {
  try { return fromRequire.resolve(`${name}/package.json`); }
  catch {
    let directory = path.dirname(fromRequire.resolve(name));
    while (true) {
      const candidate = path.join(directory, 'package.json');
      try { if (JSON.parse(await readFile(candidate)).name === name) return candidate; } catch {}
      const parent = path.dirname(directory);
      assert.notEqual(parent, directory, `Package metadata missing: ${name}`); directory = parent;
    }
  }
}

test('closure scanner includes imports, reexports, require and fixed dynamic imports', () => {
  assert.deepEqual(collectRuntimeSpecifiers(`import fs from 'node:fs'; export * from './export.js';
    const fixed = './owner.js'; const alias = fixed;
    import(alias); require('pg'); import('./literal.js'); import(\`./template.js\`);`),
  ['node:fs', './export.js', './owner.js', 'pg', './literal.js', './template.js']);
});

test('const resolution uses lexical bindings and does not mistake shadowed input for a fixed path', () => {
  assert.deepEqual(collectRuntimeSpecifiers(`const target='./outer.js';
    function load(){const target='./inner.js'; return import(target)}; import(target)`), ['./inner.js', './outer.js']);
  assert.throws(() => collectRuntimeSpecifiers(`const target='./safe.js'; function load(target){ return import(target) }`), /NON_LITERAL_RUNTIME_IMPORT/);
});

test('computed, mutable, cyclic and environment-derived imports fail closed', () => {
  for (const source of ["import(process.env.MODULE)", "let p='./a.js'; import(p)",
    "const p='./' + process.env.MODULE; import(p)", "const p=q; const q=p; import(p)",
    "import(`./${process.env.MODULE}.js`)", "const p = new URL('./a.js', import.meta.url); import(p)",
    "require('./a.js', './b.js')"]) {
    assert.throws(() => collectRuntimeSpecifiers(source), /NON_LITERAL_RUNTIME_IMPORT/);
  }
});

test('invalid mode and existing destinations fail before build or overwrite', async t => {
  const directory = await mkdtemp(path.join(tmpdir(), 'infini-bundle-validation-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  assert.equal(path.dirname(directory), path.resolve(tmpdir()));
  const absent = path.join(directory, 'not-created');
  await assert.rejects(buildServerBundle(absent, { mode: 'production' }), /INVALID_BUNDLE_MODE/);
  await assert.rejects(lstat(absent), { code: 'ENOENT' });
  await assert.rejects(buildServerBundle('relative'), /ABSOLUTE_NEW_DIRECTORY_REQUIRED/);
  await assert.rejects(buildServerBundle(directory), { code: 'EEXIST' });
});

test('candidate config has only its schema-manifest dependency and Node builtins', async () => {
  const candidate = await readFile(new URL('./postgres-candidate-config.mjs', import.meta.url), 'utf8');
  const schema = await readFile(new URL('./postgres-deployment/schema-manifest.mjs', import.meta.url), 'utf8');
  assert.deepEqual(collectRuntimeSpecifiers(candidate).filter(s => !isBuiltin(s)), ['./postgres-deployment/schema-manifest.mjs']);
  assert.deepEqual(collectRuntimeSpecifiers(schema).filter(s => !isBuiltin(s)), []);
});

// Real compilation and detached local execution. No inherited service credentials,
// NODE_PATH or NODE_OPTIONS, no DB/MQTT connection, and no production upload.
test('real migration and runtime archives have a complete detached closure and fail only on missing env', {
  skip: process.env.INFINI_BUNDLE_RUNTIME_BUILD_TEST !== '1', timeout: 240000
}, async t => {
  const directory = await mkdtemp(path.join(tmpdir(), 'infini-runtime-bundle-'));
  assert.equal(path.dirname(directory), path.resolve(tmpdir()));
  t.diagnostic(`Retained build root: ${directory}`);
  const migration = await buildServerBundle(path.join(directory, 'migration'));
  const runtime = await buildServerBundle(path.join(directory, 'runtime'), { mode: 'runtime' });
  for (const [mode, result] of [['migration', migration], ['runtime', runtime]]) {
    const manifest = JSON.parse(await readFile(path.join(result.directory, 'BUNDLE-MANIFEST.json')));
    assert.equal(manifest.mode, mode); assert.equal(manifest.productionEligible, false);
    assert.equal(manifest.runtimeReady, false); assert.equal(manifest.autoCutover, false);
    assert.equal(manifest.purpose, mode === 'migration' ? 'isolated-postgresql-rehearsal' : 'postgresql-runtime-candidate');
    assert.equal(manifest.entrypoints.length, mode === 'runtime' ? 3 : 0);
    assert.ok(manifest.files.some(f => f.path === 'tools/migration/postgres-deliver-domains.mjs'));
    const schemaPath = 'tools/migration/postgres-deployment/schema-manifest.mjs';
    assert.ok(manifest.files.some(f => f.path === schemaPath));
    assert.deepEqual(await readFile(path.join(result.directory, schemaPath)),
      await readFile(new URL('./postgres-deployment/schema-manifest.mjs', import.meta.url)));
    for (const [name, message] of [
      ['postgres-cutover-data.mjs', 'CUTOVER_DATA_FAILED_INSPECT_PRIVATE_RECEIPTS'],
      ['postgres-cutover-freeze.mjs', 'FREEZE_FAILED_INSPECT_PRIVATE_RECEIPT_MAINTENANCE_NOT_AUTOMATICALLY_REMOVED'],
      ['postgres-candidate-config.mjs', 'Candidate config generation refused. Check private inputs, isolated paths and new output directory. No deployment executed.']
    ]) {
      const relative = `tools/migration/${name}`, bundled = path.join(result.directory, relative);
      assert.ok(manifest.files.some(f => f.path === relative));
      assert.deepEqual(await readFile(bundled), await readFile(new URL(name, import.meta.url)), 'CLI must be copied unchanged');
      // No arguments: these CLIs reject before filesystem/DB/service mutations.
      await assert.rejects(execute(process.execPath, [bundled], {
        cwd: result.directory, env: { PATH: process.env.PATH, HOME: directory, TMPDIR: directory }, timeout: 10000
      }), error => {
        assert.equal(error.code, 1); assert.equal(error.signal, null);
        assert.equal(error.stdout, ''); assert.equal(error.stderr.trim(), message);
        return true;
      });
    }
    for (const file of manifest.files) {
      assert.ok(!file.path.split('/').some(p => ['storage', '.git', '.env'].includes(p)));
      const bytes = await readFile(path.join(result.directory, file.path));
      assert.equal(bytes.length, file.sizeBytes); assert.equal(hash(bytes), file.sha256);
      assert.equal((await lstat(path.join(result.directory, file.path))).isSymbolicLink(), false);
    }
    assert.equal(hash(await readFile(result.archive)), result.sha256);
  }
  const manifest = JSON.parse(await readFile(path.join(runtime.directory, 'BUNDLE-MANIFEST.json')));
  assert.ok(manifest.vendoredPackages.some(p => p.path.split('/node_modules/').length > 2), 'MQTT multi-version dependencies must be retained');
  // pnpm source dependencies are not hoisted like the portable bundle. Resolve
  // the original graph from its actual consumers, not from output directory names.
  const originals = new Map(), roots = new Set(['pg']);
  for (const file of manifest.files.filter(f => (f.path.startsWith('apps/server/dist/') || f.path.startsWith('packages/shared/src/')) && f.path.endsWith('.js'))) {
    for (const specifier of collectRuntimeSpecifiers(await readFile(path.join(runtime.directory, file.path), 'utf8'))) {
      if (!isBuiltin(specifier) && !specifier.startsWith('.')) roots.add(specifier.startsWith('@') ? specifier.split('/').slice(0, 2).join('/') : specifier.split('/')[0]);
    }
  }
  const visitOriginal = async (name, fromRequire) => {
    const file = await packageFile(name, fromRequire), metadata = JSON.parse(await readFile(file));
    const key = `${metadata.name}@${metadata.version}`;
    if (originals.has(key)) return;
    const original = createRequire(file); originals.set(key, original);
    for (const dependency of Object.keys(metadata.dependencies ?? {})) await visitOriginal(dependency, original);
  };
  for (const name of roots) await visitOriginal(name, createRequire(new URL('../../apps/server/package.json', import.meta.url)));
  for (const pkg of manifest.vendoredPackages) {
    const original = originals.get(`${pkg.name}@${pkg.version}`);
    assert.ok(original, `Source package missing: ${pkg.name}@${pkg.version}`);
    const bundledFile = path.join(runtime.directory, pkg.path, 'package.json');
    const metadata = JSON.parse(await readFile(bundledFile)), bundled = createRequire(bundledFile);
    assert.equal(metadata.version, pkg.version);
    for (const dependency of Object.keys(metadata.dependencies ?? {})) {
      const expected = JSON.parse(await readFile(await packageFile(dependency, original))).version;
      const actual = JSON.parse(await readFile(await packageFile(dependency, bundled))).version;
      assert.equal(actual, expected, `${pkg.path} -> ${dependency} changed resolution`);
    }
  }
  for (const owner of ['platform-auth','course-catalog','coach-control','device-registry','asset-registry','tv-api','ops-api']) {
    assert.ok(manifest.files.some(f => f.path === `apps/server/dist/services/${owner}/owner.js`));
  }
  const env = { PATH: process.env.PATH, HOME: directory, TMPDIR: directory };
  const options = { cwd: runtime.directory, env, timeout: 30000, maxBuffer: 1024 * 1024 };
  const missingMessages = [
    'Owner startup failed: verify explicit configuration, schema and dependencies.',
    'Gateway startup failed: check explicit gateway configuration and listen address.',
    'Coach publisher failed; verify explicit configuration and reconcile authority before restart.'
  ];
  for (const [index, entry] of manifest.entrypoints.entries()) {
    await assert.rejects(execute(process.execPath, [path.join(runtime.directory, entry)], options), error => {
      assert.equal(error.code, 1); assert.equal(error.signal, null); assert.equal(error.stdout, '');
      assert.equal(error.stderr.trim(), missingMessages[index]);
      assert.doesNotMatch(error.stderr, /MODULE_NOT_FOUND|ERR_MODULE_NOT_FOUND|Cannot find module|Cannot find package/);
      return true;
    });
  }
  // CLI handlers sanitize errors, so call exports too to prove missing-env errors,
  // and import every compiled module to exercise lazy owner/dependency branches.
  const probe = `import assert from 'node:assert/strict';
    import {readFile} from 'node:fs/promises'; import {pathToFileURL} from 'node:url'; import path from 'node:path';
    const manifest=JSON.parse(await readFile('BUNDLE-MANIFEST.json'));
    for(const file of manifest.files.filter(f=>(f.path.startsWith('apps/server/dist/')||f.path.startsWith('packages/shared/src/'))&&f.path.endsWith('.js')))
      await import(pathToFileURL(path.resolve(file.path)).href);
    const [owner,gateway,publisher]=await Promise.all(manifest.entrypoints.map(p=>import(pathToFileURL(path.resolve(p)).href)));
    await assert.rejects(owner.startOwnerProcess({}), /Missing INFINI_SERVICE_NAME/);
    await assert.rejects(gateway.startGatewayProcess({}), /Missing INFINI_GATEWAY_PLATFORM_ORIGIN/);
    await assert.rejects(publisher.startCoachPublisherProcess({}), /Explicit INFINI_COACH_PUBLISHER_MODE required/);
    const delivery=await import('./tools/migration/postgres-deliver-domains.mjs');
    assert.equal(typeof delivery.executeDomainDelivery,'function');
    const migration=await import('./tools/migration/postgres-import.mjs');
    await migration.loadDomainAdapters({key:new Uint8Array(32).fill(1),keyId:'synthetic-bundle-test'});
    console.log('all compiled modules, migration adapters and missing-env contracts passed');`;
  const verified = await execute(process.execPath, ['--input-type=module', '-e', probe], options);
  assert.match(verified.stdout, /all compiled modules, migration adapters and missing-env contracts passed/);
  assert.equal(verified.stderr, '');
  const defaultProbe = `const m=await import('./tools/migration/postgres-import.mjs');
    await m.loadDomainAdapters({key:new Uint8Array(32).fill(1),keyId:'synthetic-default-test'});`;
  await execute(process.execPath, ['--input-type=module', '-e', defaultProbe], { ...options, cwd: migration.directory });
  t.diagnostic(`Runtime archive: ${runtime.archive}; sha256: ${runtime.sha256}; compiled modules: ${runtime.compiledModules}`);
  t.diagnostic('Three entrypoints exited 1 with expected missing configuration; all compiled modules imported without module-missing errors.');
});
