import { readFile, readdir } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { spawn } from 'node:child_process';
import path from 'node:path';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
async function verifyBundle() {
  const manifest = JSON.parse(await readFile(path.join(root, 'BUNDLE-MANIFEST.json'), 'utf8'));
  if (manifest.schemaVersion !== 1 || !Array.isArray(manifest.files)) throw new Error('INVALID_MANIFEST');
  const expected = new Map(manifest.files.map(item => [item.path, item])); let count = 0;
  async function visit(directory) {
    for (const entry of await readdir(directory, { withFileTypes: true })) {
      const file = path.join(directory, entry.name), relative = path.relative(root, file).split(path.sep).join('/');
      if (entry.isDirectory()) await visit(file);
      else {
        if (!entry.isFile()) throw new Error('SYMLINK_FORBIDDEN');
        if (relative === 'BUNDLE-MANIFEST.json') continue;
        const item = expected.get(relative), bytes = await readFile(file);
        if (!item || item.sizeBytes !== bytes.length || item.sha256 !== createHash('sha256').update(bytes).digest('hex')) throw new Error('BUNDLE_MISMATCH');
        count++;
      }
    }
  }
  await visit(root); if (count !== expected.size) throw new Error('BUNDLE_INCOMPLETE');
  return count;
}
try {
  const command = process.argv[2];
  if (!['verify-package','audit','rehearse'].includes(command)) throw new Error('USAGE');
  const files = await verifyBundle();
  if (command === 'verify-package') console.log(JSON.stringify({ verified: true, files, databaseAccessed: false }));
  else {
    const args = command === 'audit' ? ['postgres-source-audit.mjs', ...process.argv.slice(3)] : ['postgres-acceptance.mjs', 'rehearse', ...process.argv.slice(3)];
    const child = spawn(process.execPath, [path.join(root, 'tools/migration', args[0]), ...args.slice(1)], { stdio: 'inherit', env: process.env });
    child.on('error', () => { process.exitCode = 2; });
    child.on('exit', (code, signal) => { process.exitCode = signal ? 2 : code ?? 2; });
  }
} catch { console.error('Invalid command or bundle integrity failure; no database operation was attempted.'); process.exitCode = 2; }
