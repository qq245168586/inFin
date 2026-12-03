import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import test from 'node:test';

const here = path.dirname(fileURLToPath(import.meta.url));
const pg = { INFINI_POSTGRES_HOST: '127.0.0.1', INFINI_POSTGRES_PORT: '55437',
  INFINI_POSTGRES_USER: 'postgres', INFINI_POSTGRES_PASSWORD: '',
  INFINI_POSTGRES_DATABASE: 'postgres', INFINI_POSTGRES_TEST_ALLOW_CREATE: '1' };

function fixture(t, pgExit = 0) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'infini-backend-gate-test-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const log = path.join(root, 'commands.log');
  for (const name of ['tools/migration', 'apps/server', 'apps/mqtt-client', 'bin']) fs.mkdirSync(path.join(root, name), { recursive: true });
  fs.copyFileSync(path.join(here, 'verify-backend.sh'), path.join(root, 'tools/migration/verify-backend.sh'));
  const write = (name, body) => fs.writeFileSync(path.join(root, name), `#!/bin/sh\nset -eu\n${body}\n`, { mode: 0o755 });
  write('bin/node', `printf 'node %s\\n' "$*" >> ${JSON.stringify(log)}\ncase "$*" in *mysql-ci*) exit 97;; esac`);
  write('bin/pnpm', `if [ "$1" = --version ]; then echo 10.11.0; exit 0; fi\nprintf 'pnpm %s\\n' "$*" >> ${JSON.stringify(log)}`);
  write('tools/migration/verify-postgres.sh', `printf 'postgres\\n' >> ${JSON.stringify(log)}\nexit ${pgExit}`);
  return { log, run: (patch = {}) => {
    const env = { PATH: path.join(root, 'bin') + path.delimiter + process.env.PATH, HOME: root, ...pg, ...patch };
    for (const key of Object.keys(env)) if (env[key] === undefined) delete env[key];
    return spawnSync('bash', [path.join(root, 'tools/migration/verify-backend.sh')], { env, encoding: 'utf8', timeout: 10000 });
  } };
}

test('backend gate runs full contracts/MQTT and strict PG without MySQL, retaining empty local password', t => {
  const f = fixture(t), result = f.run();
  assert.equal(result.status, 0, result.stderr);
  const commands = fs.readFileSync(f.log, 'utf8');
  assert.match(commands, /pnpm test/);
  assert.match(commands, /replay-coverage\.mjs/);
  assert.match(commands, /pnpm run check/);
  assert.match(commands, /^postgres$/m);
  assert.doesNotMatch(commands, /mysql-ci/);
});

for (const key of Object.keys(pg)) {
  test(`backend gate refuses missing ${key} before any test command`, t => {
    const f = fixture(t), result = f.run({ [key]: undefined });
    assert.equal(result.status, 2);
    assert.match(result.stderr, /PostgreSQL/);
    assert.equal(fs.existsSync(f.log), false);
  });
}

test('MySQL configuration cannot replace PG opt-in', t => {
  const f = fixture(t), result = f.run({ INFINI_POSTGRES_TEST_ALLOW_CREATE: '0', INFINI_MYSQL_HOST: '127.0.0.1' });
  assert.equal(result.status, 2);
  assert.equal(fs.existsSync(f.log), false);
});

test('failed strict PG gate propagates nonzero instead of accepting earlier contract success', t => {
  const f = fixture(t, 43), result = f.run();
  assert.equal(result.status, 43, result.stderr);
  assert.match(fs.readFileSync(f.log, 'utf8'), /^postgres$/m);
});

test('active backend CI provisions PG and real tools for verification AND clean JSON packaging', () => {
  const source = fs.readFileSync(path.join(here, '../../.github/workflows/backend.yml'), 'utf8');
  assert.match(source, /image: postgres:17\.9/);
  assert.doesNotMatch(source, /mysql:8|INFINI_MYSQL|job\.services\.mysql/);
  for (const key of Object.keys(pg)) assert.match(source, new RegExp(`${key}:`));
  assert.equal([...source.matchAll(/INFINI_POSTGRES_PORT: \$\{\{ job\.services\.postgres\.ports\['5432'\] \}\}/g)].length, 2);
  for (const tool of ['postgresql-client-17', 'mosquitto-clients', 'ffmpeg', 'nginx']) assert.ok(source.includes(tool), tool);
  for (const variable of ['INFINI_PG_DUMP_PATH', 'INFINI_PG_RESTORE_PATH', 'INFINI_MOSQUITTO_BIN',
    'INFINI_TEST_MOSQUITTO_BIN', 'INFINI_MOSQUITTO_PASSWD_BIN', 'INFINI_TEST_MOSQUITTO_PASSWD_BIN', 'INFINI_TEST_FFMPEG', 'INFINI_TEST_NGINX']) assert.match(source, new RegExp(`${variable}:`));
  assert.match(source, /B97B0AFCAA1A47F044F244A07FCC7D46ACCC4CF8/);
  assert.doesNotMatch(source, /continue-on-error/);
  assert.match(source, /runtime=JSON-compatible/);
  assert.match(source, /name: infini-json-release-approval/);
  assert.match(source, /No deployment ran/);
  assert.match(source, /inputs\.expected_sha == github\.sha/);
});

for (const workflow of ['backend', 'postgres']) {
  test(`${workflow} report directory uses runner context only at step scope`, () => {
    const source = fs.readFileSync(path.join(here, `../../.github/workflows/${workflow}.yml`), 'utf8');
    assert.doesNotMatch(source, /^ {6}INFINI_POSTGRES_REPORT_DIR:.*runner\.temp/m);
    const reports = [...source.matchAll(/^ {10}INFINI_POSTGRES_REPORT_DIR: \$\{\{ runner\.temp \}\}/gm)];
    assert.equal(reports.length, workflow === 'backend' ? 2 : 1);
  });
}
