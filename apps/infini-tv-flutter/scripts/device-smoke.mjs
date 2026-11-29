import { spawn, spawnSync } from 'node:child_process';
import { mkdirSync, appendFileSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

// Explicit device selection only; never choose the first attached production TV.
const serial = process.argv[2];
if (!serial || !/^[\w.:-]+$/.test(serial)) throw new Error('Usage: node scripts/device-smoke.mjs <adb serial>');
const root = fileURLToPath(new URL('../', import.meta.url));
const output = path.join(root, 'outputs/device-smoke', new Date().toISOString().replaceAll(':', '-'));
mkdirSync(output, { recursive: true });
const adb = (...args) => spawnSync('adb', ['-s', serial, ...args], { timeout: 20000, maxBuffer: 32 * 1024 * 1024 });
if (adb('get-state').stdout?.toString().trim() !== 'device') throw new Error('Selected device is not authorized');
const captures = new Set();
const errors = [];
const work = [];
const artifactDirectories = new Map();
let buffered = '';
function observe(chunk) {
  const text = chunk.toString();
  appendFileSync(path.join(output, 'flutter.log'), text);
  process.stdout.write(text);
  buffered += text;
  const lines = buffered.split('\n'); buffered = lines.pop();
  for (const line of lines) {
    const marker = line.indexOf('INFINI_DEVICE_SMOKE ');
    if (marker < 0) continue;
    let event;
    try { event = JSON.parse(line.slice(marker + 'INFINI_DEVICE_SMOKE '.length).trim()); } catch { continue; }
    appendFileSync(path.join(output, 'events.jsonl'), `${JSON.stringify(event)}\n`);
    if (event.event === 'capabilities' && /^\/data\/data\/com\.infini\.tv\.flutter\/files\/support\/device_smoke_\w+$/.test(event.artifactsDirectory)) {
      artifactDirectories.set(event.sessionId, event.artifactsDirectory);
    }
    if (event.event === 'flutter-screenshot' && /^[\w-]+$/.test(event.name)) {
      const directory = artifactDirectories.get(event.sessionId);
      if (directory) {
        const image = adb('exec-out', 'run-as', 'com.infini.tv.flutter', 'cat', `${directory}/${event.name}.png`);
        if (image.stdout?.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))) {
          writeFileSync(path.join(output, `flutter-${event.name}.png`), image.stdout);
        } else errors.push(`Flutter screenshot extraction failed: ${event.name}`);
      }
    }
    if (event.event !== 'native-capture-window-open' || !/^[\w-]+$/.test(event.stage) || captures.has(event.stage)) continue;
    captures.add(event.stage);
    work.push((async () => {
      for (const index of [1, 2]) {
        const image = adb('exec-out', 'screencap', '-p');
        if (image.status !== 0 || image.stdout.length < 100) throw new Error(`Capture failed: ${event.stage}`);
        writeFileSync(path.join(output, `${event.stage}-${index}.png`), image.stdout);
        if (index === 1) await new Promise(resolve => setTimeout(resolve, 900));
      }
    })().catch(error => errors.push(String(error))));
  }
}
console.log(`Device smoke evidence: ${output}`);
const child = spawn(process.env.FLUTTER_BIN || path.join(homedir(), 'flutter/bin/flutter'),
  ['test', 'integration_test/device_smoke_test.dart', '-d', serial, '--no-pub', '--reporter', 'expanded', '--dart-define=SMOKE_NATIVE_DWELL_SECONDS=8'],
  { cwd: root, env: process.env });
child.stdout.on('data', observe); child.stderr.on('data', observe);
const result = await new Promise((resolve, reject) => { child.on('error', reject); child.on('close', resolve); });
await Promise.all(work);
writeFileSync(path.join(output, 'result.json'), JSON.stringify({ serial, exitCode: result, captures: [...captures], errors,
  note: 'Synthetic local-media smoke; screenshot inspection required. Not target-board performance or production parity.' }, null, 2));
console.log(`Device evidence: ${output}`);
process.exitCode = result === 0 && errors.length === 0 && captures.size === 16 ? 0 : 1;
