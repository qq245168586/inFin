import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, mkdirSync, readFileSync, copyFileSync, rmSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

// Generate in isolation: verification must never repair the staged snapshot.
const root = fileURLToPath(new URL('../', import.meta.url));
const config = path.join(root, '.dart_tool/package_config.json');
const packages = JSON.parse(readFileSync(config, 'utf8')).packages;
const pigeon = packages.find(item => item.name === 'pigeon');
if (!pigeon) throw new Error('Locked Pigeon dependency is missing');
const pigeonRoot = fileURLToPath(new URL(pigeon.rootUri, pathToFileURL(config)));
const sdk = path.join(homedir(), 'flutter/bin/dart');
const dart = process.env.DART || (existsSync(sdk) ? sdk : 'dart');
const temporary = mkdtempSync(path.join(tmpdir(), 'infini-pigeon-'));
const outputs = [
  'lib/platform/generated/playback.g.dart',
  'test/platform/generated/playback_test.g.dart',
  'android/app/src/main/kotlin/com/infini/tv/flutter/platform/generated/Playback.g.kt',
];
try {
  mkdirSync(path.join(temporary, '.dart_tool'), { recursive: true });
  const isolated = JSON.parse(readFileSync(config, 'utf8'));
  for (const dependency of isolated.packages) dependency.rootUri = new URL(dependency.rootUri, pathToFileURL(config)).href;
  writeFileSync(path.join(temporary, '.dart_tool/package_config.json'), JSON.stringify(isolated));
  copyFileSync(path.join(root, 'pubspec.yaml'), path.join(temporary, 'pubspec.yaml'));
  for (const output of outputs) mkdirSync(path.dirname(path.join(temporary, output)), { recursive: true });
  copyFileSync(path.join(root, 'pigeons/playback.dart'), path.join(temporary, 'playback.dart'));
  const result = spawnSync(dart, [`--packages=${config}`, path.join(pigeonRoot, 'bin/pigeon.dart'), '--input', 'playback.dart'],
    { cwd: temporary, encoding: 'utf8', timeout: 120000 });
  if (result.status !== 0 || result.error) throw new Error(`${result.stdout}${result.stderr}${result.error ?? ''}`);
  for (const output of outputs) {
    if (!readFileSync(path.join(root, output)).equals(readFileSync(path.join(temporary, output)))) {
      throw new Error(`Pigeon drift: ${output}; regenerate the pinned schema before committing`);
    }
  }
  console.log('Pigeon generated Dart, test handler and Kotlin are current.');
} finally { rmSync(temporary, { recursive: true, force: true }); }
