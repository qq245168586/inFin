import { spawnSync } from 'node:child_process';
import { mkdir, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
const phase = process.argv[2];
if (!['red', 'green', 'red-time-display', 'green-time-display', 'red-text-compatibility', 'green-text-compatibility', 'red-integer-compatibility', 'green-integer-compatibility'].includes(phase)) throw new Error('Expected red or green with an optional registered follow-up suffix');
const root = fileURLToPath(new URL('../../', import.meta.url));
const isRed = phase.startsWith('red');
const pattern = phase.endsWith('-time-display') ? 'DART-CONTRACT-0[45]' : phase.endsWith('-text-compatibility') ? 'DART-CONTRACT-06' : phase.endsWith('-integer-compatibility') ? 'DART-CONTRACT-07' : null;
const commands = isRed
  ? [['--test', ...(pattern ? [`--test-name-pattern=${pattern}`] : []), 'tests/define/dart-migration.test.mjs']]
  : [['tools/define/generate.mjs', '--check'], ['tools/define/lint.mjs'], ['--test', 'tests/define/define.test.mjs']];
let failed = false;
let output = '';
for (const args of commands) {
  const result = spawnSync(process.execPath, args, { cwd: root, encoding: 'utf8' });
  failed ||= result.status !== 0;
  output += `command=node ${args.join(' ')}\nexit=${result.status}\n${result.stdout || ''}${result.stderr || ''}${result.error || ''}\n`;
}
output = output.replaceAll(root, '<PROJECT>/').replaceAll('/Users/chenruixin', '<HOME>');
const destination = new URL('../../docs/dart-migration/contracts/', import.meta.url);
await mkdir(destination, { recursive: true });
await writeFile(new URL(`${phase}.log`, destination), `phase=${phase}\n${output}`);
process.stdout.write(output);
process.exitCode = isRed ? (failed ? 0 : 1) : (failed ? 1 : 0);
