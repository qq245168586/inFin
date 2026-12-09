import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { generateBootGuard, writeBootGuard } from './postgres-boot-guard.mjs';

const input = { pgAuthoritative: true, maintenanceFlag: '/var/lib/infini/deploy-maintenance.flag' };
const guard = 'infini-pg-boot-guard.service';
const http = ['platform', 'course', 'coach', 'device', 'asset', 'tv-api', 'ops', 'gateway'];
const drop = name => `infini-candidate-${name}.service.d/90-pg-boot-guard.conf`;
async function temporary(t) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'infini-boot-guard-'));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  return root;
}

test('guard closes admission before new HTTP services; only HTTP is enableable', () => {
  const result = generateBootGuard(input);
  assert.deepEqual(result.enableUnits, http.map(n => `infini-candidate-${n}.service`));
  assert.deepEqual(result.manualStartUnits, ['infini-candidate-publisher.service']);
  assert.equal(Object.keys(result.files).length, 10);
  assert.match(result.files[guard], /Type=oneshot\nRemainAfterExit=yes/);
  assert.match(result.files[guard], /AssertPathIsDirectory=\/var\/lib\/infini\n/);
  assert.match(result.files[guard], /ExecStart=\/usr\/bin\/touch -- "\/var\/lib\/infini\/deploy-maintenance.flag"\n/);
  assert.doesNotMatch(result.files[guard], /ExecStop|ConditionPathExists|\[Install\]/);
  for (const name of http) {
    const text = result.files[drop(name)];
    assert.match(text, new RegExp(`Requires=${guard.replaceAll('.', '\\.')}\\n`));
    assert.match(text, new RegExp(`After=${guard.replaceAll('.', '\\.')}\\n`));
    assert.match(text, /\[Install\]\nWantedBy=multi-user.target\n/);
    assert.equal(text.includes('Requires=infini-pg-verify.service'), ['platform', 'course', 'coach', 'device', 'asset'].includes(name));
  }
  const ownerUnits = http.slice(0, 7).map(n => `infini-candidate-${n}.service`).join(' ');
  assert.ok(result.files[drop('gateway')].includes(`Wants=${ownerUnits}\nAfter=${ownerUnits}\n`));
  const publisher = result.files[drop('publisher')];
  assert.match(publisher, /Requires=infini-pg-verify.service emqx.service\nAfter=infini-pg-verify.service emqx.service/);
  assert.match(publisher, /Restart=no/);
  assert.doesNotMatch(publisher, /\[Install\]|WantedBy|open-writes-authorized/);
  assert.doesNotMatch(Object.values(result.files).join('\n'), /infini-platform\.service|infini-mqtt-client|nginx|TMY|^ExecStart=.*\/(?:ba)?sh\b|source /m);
  for (const name of http) assert.ok(!result.files[drop(name)].includes('publisher.service'));
});

test('requires explicit post-cutover authority and exact production flag', () => {
  for (const value of [undefined, {}, { ...input, pgAuthoritative: false }, { ...input, pgAuthoritative: 'true' },
    ...['', '/tmp/flag', '/var/lib/infini/../flag', '/var/lib/infini/deploy-maintenance.flag\n'].map(maintenanceFlag => ({ ...input, maintenanceFlag }))]) {
    assert.throws(() => generateBootGuard(value));
  }
});

test('writer stages new files only, refuses overwrite and protected/symlinked destinations', async t => {
  const root = await temporary(t), out = path.join(root, 'staging with spaces');
  const result = await writeBootGuard(input, out);
  assert.equal(result.applied, false);
  assert.equal((await fs.readdir(out)).length, 11);
  assert.equal(await fs.readFile(path.join(out, guard), 'utf8'), generateBootGuard(input).files[guard]);
  assert.deepEqual(JSON.parse(await fs.readFile(path.join(out, 'boot-guard-plan.json'))).enableUnits, result.enableUnits);
  await assert.rejects(writeBootGuard(input, out));
  for (const p of ['relative', '/etc/infini-new', '/var/lib/infini/new', '/tmp/bad%path', '/tmp/bad\npath']) {
    await assert.rejects(writeBootGuard(input, p));
  }
  await fs.symlink('/etc', path.join(root, 'etc-link'));
  await assert.rejects(writeBootGuard(input, path.join(root, 'etc-link', 'new-boot-guard')));
  const cli = spawnSync(process.execPath, ['tools/migration/postgres-boot-guard.mjs', '--post-cutover-pg-authoritative',
    '--maintenance-flag', input.maintenanceFlag, '--out', path.join(root, 'cli')], { encoding: 'utf8' });
  assert.equal(cli.status, 0, cli.stderr);
  assert.equal(JSON.parse(cli.stdout).applied, false);
});

const parserExecutable = '#!/bin/sh\n# Parser fixture only; never executed.\nexit 99\n';
async function nativeFixture(root) {
  const isolatedRoot = path.join(root, 'systemd-root');
  const inside = absolute => path.join(isolatedRoot, absolute.slice(1));
  const unitDirectory = inside('/etc/systemd/system');
  for (const dir of [unitDirectory, inside('/usr/bin'), inside('/run'), inside('/var/lib/infini')]) {
    await fs.mkdir(dir, { recursive: true });
  }
  for (const name of ['true', 'touch']) await fs.writeFile(inside(`/usr/bin/${name}`), parserExecutable, { mode: 0o755 });
  await fs.writeFile(inside('/etc/os-release'), 'ID=infini-parser-fixture\n');
  for (const name of ['sysinit', 'basic', 'shutdown', 'network-online', 'sockets', 'local-fs', 'multi-user']) {
    await fs.writeFile(path.join(unitDirectory, `${name}.target`), `[Unit]\nDescription=Isolated ${name} target\nDefaultDependencies=no\n`);
  }
  await fs.writeFile(path.join(unitDirectory, 'system.slice'), '[Unit]\nDescription=Isolated system slice\nDefaultDependencies=no\n[Slice]\n');
  const { files } = generateBootGuard(input);
  for (const [name, text] of Object.entries(files)) {
    await fs.mkdir(path.dirname(path.join(unitDirectory, name)), { recursive: true });
    await fs.writeFile(path.join(unitDirectory, name), text);
  }
  const units = [...http, 'publisher'].map(n => `infini-candidate-${n}.service`);
  for (const unit of [...units, 'infini-pg-verify.service', 'emqx.service']) {
    await fs.writeFile(path.join(unitDirectory, unit), '[Service]\nType=simple\nExecStart=/usr/bin/true\n');
  }
  return { isolatedRoot, unitDirectory, units, inside };
}

test('native fixture supplies its own executables, targets and unchanged drop-ins', async t => {
  const sandbox = await nativeFixture(await temporary(t));
  for (const name of ['true', 'touch']) {
    const executable = sandbox.inside(`/usr/bin/${name}`);
    assert.equal(await fs.readFile(executable, 'utf8'), parserExecutable);
    assert.equal((await fs.stat(executable)).mode & 0o111, 0o111);
  }
  for (const [name, text] of Object.entries(generateBootGuard(input).files)) {
    assert.equal(await fs.readFile(path.join(sandbox.unitDirectory, name), 'utf8'), text);
  }
  await assert.rejects(fs.stat(sandbox.inside(input.maintenanceFlag)), { code: 'ENOENT' });
});

test('native parser verifies generated drop-ins against isolated fixture units, without starting services', async t => {
  const env = { PATH: process.env.PATH ?? '/usr/bin:/bin', LANG: 'C', LC_ALL: 'C',
    SYSTEMD_LOG_LEVEL: 'warning', SYSTEMD_COLORS: '0', SYSTEMD_URLIFY: '0' };
  const probe = spawnSync('systemd-analyze', ['--version'], { encoding: 'utf8', timeout: 5000, env });
  if (probe.error?.code === 'ENOENT' && process.platform !== 'linux') { t.skip('systemd-analyze unavailable on non-Linux host'); return; }
  assert.equal(probe.error, undefined);
  assert.equal(probe.status, 0, probe.stderr);
  const sandbox = await nativeFixture(await temporary(t));
  const run = spawnSync('systemd-analyze', ['--root', sandbox.isolatedRoot, '--man=no', 'verify', guard, ...sandbox.units],
    { encoding: 'utf8', timeout: 15000, env });
  assert.equal(run.error, undefined);
  assert.equal(run.status, 0, run.stderr);
  assert.equal(run.stderr.trim(), '', 'Native parser warnings are failures');
});
