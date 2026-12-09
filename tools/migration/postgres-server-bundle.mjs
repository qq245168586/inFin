import { readFile, writeFile, mkdir, copyFile, readdir, cp, lstat } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { createRequire, isBuiltin } from 'node:module';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import path from 'node:path';
import { DOMAIN_DDL } from './postgres-import.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const server = path.join(root, 'apps/server'), require = createRequire(path.join(server, 'package.json'));
const execute = promisify(execFile), sha = bytes => createHash('sha256').update(bytes).digest('hex');
const entries = ['platform-auth/postgres-legacy-import', 'platform-auth/protected-fields', 'platform-auth/shared',
  'course-catalog/repository','course-catalog/references','course-content/repository','course-content/postgres-store',
  'course-schedules/repository','asset-registry/repository','asset-registry/record','device-registry/import',
  'device-registry/model','coach-control/import','coach-control/storage','coach-control/references','service-runtime/config'];
const runtimeEntries = ['service-runtime/main', 'compat-gateway/main', 'coach-control/publisher-main'];

/** Resolve lexical const string bindings, never evaluate application code or env. */
export function collectRuntimeSpecifiers(text, file = '/bundle-module.js') {
  const ts = require('typescript');
  const parsed = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true, ts.ScriptKind.JS);
  const host = ts.createCompilerHost({ allowJs: true });
  host.getSourceFile = name => name === file ? parsed : undefined;
  const program = ts.createProgram([file], { allowJs: true, noResolve: true, noLib: true }, host);
  const checker = program.getTypeChecker(), imports = new Set();
  const literal = (node, seen = new Set()) => {
    if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) return node.text;
    if (ts.isIdentifier(node)) {
      const declaration = checker.getSymbolAtLocation(node)?.valueDeclaration;
      if (declaration && !seen.has(declaration) && ts.isVariableDeclaration(declaration)
        && ts.isVariableDeclarationList(declaration.parent) && declaration.parent.flags & ts.NodeFlags.Const
        && declaration.initializer) {
        return literal(declaration.initializer, new Set([...seen, declaration]));
      }
    }
    throw new Error('NON_LITERAL_RUNTIME_IMPORT');
  };
  const visit = node => {
    if ((ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) && node.moduleSpecifier) imports.add(literal(node.moduleSpecifier));
    if (ts.isCallExpression(node) && (node.expression.kind === ts.SyntaxKind.ImportKeyword
      || ts.isIdentifier(node.expression) && node.expression.text === 'require')) {
      if (node.arguments.length !== 1) throw new Error('NON_LITERAL_RUNTIME_IMPORT');
      imports.add(literal(node.arguments[0]));
    }
    ts.forEachChild(node, visit);
  };
  visit(parsed);
  return [...imports];
}

export async function createPortableArchive(destination) {
  const archive = `${destination}.tar.gz`;
  try { await lstat(archive); throw new Error('ARCHIVE_ALREADY_EXISTS'); } catch (error) { if (error.code !== 'ENOENT') throw error; }
  // USTAR has no PAX extended headers; disable macOS AppleDouble generation too.
  const metadataFlags = process.platform === 'darwin' ? ['--no-xattrs', '--no-mac-metadata'] : ['--no-xattrs'];
  await execute('tar', ['--format=ustar', ...metadataFlags, '-czf', archive, '-C', path.dirname(destination), path.basename(destination)],
    { timeout: 120000, env: { ...process.env, COPYFILE_DISABLE: '1' } });
  const bytes = await readFile(archive);
  return { archive, sha256: sha(bytes), sizeBytes: bytes.length };
}

export async function buildServerBundle(destination, { mode = 'migration' } = {}) {
  if (!['migration', 'runtime'].includes(mode)) throw new Error('INVALID_BUNDLE_MODE');
  if (!path.isAbsolute(destination)) throw new Error('ABSOLUTE_NEW_DIRECTORY_REQUIRED');
  await mkdir(destination, { mode: 0o700 }); // Existing paths are never merged/overwritten.
  await execute('pnpm', ['run','build'], { cwd: server, timeout: 120000, maxBuffer: 1024 * 1024 });
  const ts = require('typescript'), dist = path.join(server, 'dist');
  const visited = new Set(), dependencies = new Set(['pg']);
  const copy = async (source, relative) => {
    const target = path.join(destination, relative); await mkdir(path.dirname(target), { recursive: true, mode: 0o700 });
    await copyFile(source, target);
  };
  async function module(file) {
    const shared = file.startsWith(path.join(root, 'packages/shared/src') + path.sep);
    if ((!file.startsWith(dist + path.sep) && !shared) || !file.endsWith('.js')) throw new Error('COMPILED_CLOSURE_ESCAPE');
    if (visited.has(file)) return; visited.add(file);
    const text = await readFile(file, 'utf8'), imports = collectRuntimeSpecifiers(text, file);
    if (shared) {
      const target = path.join(destination, path.relative(root, file));
      await mkdir(path.dirname(target), { recursive: true, mode: 0o700 });
      await writeFile(target, ts.transpileModule(text, { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext, removeComments: true } }).outputText);
    } else await copy(file, path.join('apps/server/dist', path.relative(dist, file)));
    for (const specifier of imports) {
      if (isBuiltin(specifier)) continue;
      if (specifier.startsWith('.')) await module(path.resolve(path.dirname(file), specifier));
      else dependencies.add(specifier.startsWith('@') ? specifier.split('/').slice(0,2).join('/') : specifier.split('/')[0]);
    }
  }
  for (const entry of [...entries, ...(mode === 'runtime' ? runtimeEntries : [])]) await module(path.join(dist, 'services', `${entry}.js`));
  const versions = new Map(), vendoredPackages = [];
  const packageRoot = path.join(destination, 'apps/server');
  async function vendor(name, fromRequire, parentDirectory = packageRoot, ancestors = new Map()) {
    let packageFile;
    try { packageFile = fromRequire.resolve(`${name}/package.json`); }
    catch {
      let location = path.dirname(fromRequire.resolve(name));
      while (true) {
        try { const candidate = path.join(location, 'package.json'); if (JSON.parse(await readFile(candidate, 'utf8')).name === name) { packageFile = candidate; break; } } catch {}
        const parent = path.dirname(location); if (parent === location) throw new Error('DEPENDENCY_PACKAGE_NOT_FOUND'); location = parent;
      }
    }
    const metadata = JSON.parse(await readFile(packageFile, 'utf8'));
    if (ancestors.get(name) === metadata.version) return;
    if (!ancestors.has(name) && versions.get(name) === metadata.version) return;
    const nested = versions.has(name);
    if (nested && mode !== 'runtime') throw new Error('DEPENDENCY_VERSION_CONFLICT');
    if (!nested) versions.set(name, metadata.version);
    const source = path.dirname(packageFile), target = path.join(nested ? parentDirectory : packageRoot, 'node_modules', name);
    // A conflict stays beneath its consumer; Node must not see the other version.
    const nextAncestors = new Map(nested ? ancestors : []); nextAncestors.set(name, metadata.version);
    vendoredPackages.push({ name, version: metadata.version, path: path.relative(destination, target).split(path.sep).join('/') });
    await mkdir(path.dirname(target), { recursive: true, mode: 0o700 });
    await mkdir(target, { mode: 0o700 }); // Never overlay a previously copied version.
    await cp(source, target, { recursive: true, dereference: true, filter: file => {
      const parts = path.relative(source, file).split(path.sep);
      return !parts.some(p => ['node_modules','.git','test','tests','__tests__'].includes(p)) && !/\.(?:ts|map)$/.test(file);
    } });
    const localRequire = createRequire(packageFile);
    for (const child of Object.keys(metadata.dependencies || {})) await vendor(child, localRequire, target, nextAncestors);
    // Optional pg-native/Cloudflare integrations are not used by this Node/socket bundle.
  }
  for (const name of dependencies) await vendor(name, require);
  for (const ddl of new Set(Object.values(DOMAIN_DDL).flat())) await copy(path.join(server, 'src/services', ddl), path.join('apps/server/src/services', ddl));
  await copy(path.join(server, 'scripts/migration/audit-snapshot.mjs'), 'apps/server/scripts/migration/audit-snapshot.mjs');
  for (const name of ['postgres-runtime.mjs','postgres-import.mjs','postgres-history-policy.mjs','postgres-acceptance.mjs','postgres-source-audit.mjs','postgres-server.mjs','postgres-acceptance.md','postgres-selection.mjs','postgres-action-audit.mjs','postgres-selected-audit.mjs','postgres-approved-source.mjs','postgres-persist.mjs','postgres-import-server-run.mjs','postgres-deliver-domains.mjs','postgres-cutover-data.mjs','postgres-cutover-freeze.mjs','postgres-candidate-config.mjs','postgres-deployment/schema-manifest.mjs']) await copy(path.join(root, 'tools/migration', name), `tools/migration/${name}`);
  await writeFile(path.join(destination, 'apps/server/package.json'), JSON.stringify({ private: true, type: 'module', dependencies: Object.fromEntries(versions) }, null, 2));
  await writeFile(path.join(destination, 'package.json'), JSON.stringify({ private: true, type: 'module' }));
  await writeFile(path.join(destination, 'apps/server/migration-runtime.json'), JSON.stringify({ schemaVersion: 1, compiledOnly: true }));
  const files = [];
  async function inventory(directory) {
    for (const item of await readdir(directory, { withFileTypes: true })) {
      if (item.name === '.DS_Store' || item.name === '__MACOSX' || item.name.startsWith('._')) throw new Error('BUNDLE_MAC_METADATA_FORBIDDEN');
      const file = path.join(directory, item.name);
      if (item.isDirectory()) await inventory(file);
      else { if (!item.isFile()) throw new Error('BUNDLE_SYMLINK_FORBIDDEN'); const bytes = await readFile(file); files.push({ path: path.relative(destination, file).split(path.sep).join('/'), sizeBytes: bytes.length, sha256: sha(bytes) }); }
    }
  }
  await inventory(destination); files.sort((a,b) => a.path.localeCompare(b.path));
  const manifest = { schemaVersion: 1, mode, purpose: mode === 'runtime' ? 'postgresql-runtime-candidate' : 'isolated-postgresql-rehearsal',
    entrypoints: mode === 'runtime' ? runtimeEntries.map(entry => `apps/server/dist/services/${entry}.js`) : [],
    runtimeReady: false, autoCutover: false,
    remainingGates: ['data-freeze-and-delivery', 'runtime-configuration', 'application-acceptance', 'production-authorization'],
    nodeMajor: Number(process.versions.node.split('.')[0]),
    compiledModules: visited.size, dependencies: Object.fromEntries(versions), vendoredPackages, productionEligible: false, files };
  await writeFile(path.join(destination, 'BUNDLE-MANIFEST.json'), JSON.stringify(manifest, null, 2));
  return { directory: destination, ...await createPortableArchive(destination), compiledModules: visited.size, files: files.length };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    if (process.argv.length !== 3 && !(process.argv.length === 4 && process.argv[3] === '--runtime')) throw new Error('USAGE_NEW_ABSOLUTE_DIRECTORY_OPTIONAL_RUNTIME');
    console.log(JSON.stringify(await buildServerBundle(process.argv[2], { mode: process.argv[3] === '--runtime' ? 'runtime' : 'migration' }), null, 2));
  }
  catch { console.error('Bundle build failed; incomplete output is not an uploadable artifact. Existing files were not replaced.'); process.exitCode = 1; }
}
