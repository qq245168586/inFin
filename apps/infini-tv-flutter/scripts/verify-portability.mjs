import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, rmSync } from 'node:fs';
import { homedir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const localDart = path.join(homedir(), 'flutter/bin/dart');
const dart = process.env.DART || (existsSync(localDart) ? localDart : 'dart');
const output = path.join(root, 'build/dart-portability');
mkdirSync(output, { recursive: true });
const executable = path.join(output, process.platform === 'win32' ? 'smoke.exe' : 'smoke');
rmSync(executable, { force: true });
for (const [command, args] of [[dart, ['compile', 'exe', 'tool/portability_smoke.dart', '-o', executable]], [executable, []]]) {
  const result = spawnSync(command, args, { cwd: path.join(root, 'packages/tv_core'), env: process.env, encoding: 'utf8', timeout: 120000 });
  process.stdout.write(result.stdout ?? '');
  process.stderr.write(result.stderr ?? '');
  if (result.error || result.status !== 0) {
    console.error(result.error ?? `Exit: ${result.status}`);
    process.exitCode = 1;
    break;
  }
}
if (!process.exitCode) console.log('DART-PORT-001..004 passed (AOT linkage, not hardware acceptance)');
