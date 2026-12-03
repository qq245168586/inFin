import { access } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { fileURLToPath, pathToFileURL } from 'node:url';
import path from 'node:path';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const require = createRequire(path.join(root, 'apps/server/package.json'));
let compiled;
export async function loadMigrationModule(relative) {
  if (!/^[a-z0-9-]+\/[a-z0-9-]+\.ts$/.test(relative)) throw new Error('INVALID_ADAPTER_PATH');
  if (compiled === undefined) {
    try { await access(path.join(root, 'apps/server/migration-runtime.json')); compiled = true; }
    catch (error) { if (error.code !== 'ENOENT') throw error; compiled = false; }
  }
  if (compiled) return import(pathToFileURL(path.join(root, 'apps/server/dist/services', relative.replace(/\.ts$/, '.js'))).href);
  const { tsImport } = await import(pathToFileURL(require.resolve('tsx/esm/api')).href);
  return tsImport(pathToFileURL(path.join(root, 'apps/server/src/services', relative)).href, import.meta.url);
}
