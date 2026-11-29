import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync, chmodSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';

const hook = readFileSync(new URL('../../.githooks/pre-commit', import.meta.url), 'utf8');

function sandbox(run, verifierBody = 'exit 0') {
  const temporary = mkdtempSync(path.join(tmpdir(), 'infini-hook-'));
  const cwd = path.join(temporary, 'repo');
  const bin = path.join(temporary, 'bin');
  const environment = Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.startsWith('GIT_')));
  mkdirSync(cwd); mkdirSync(bin);
  const git = (...args) => {
    const result = spawnSync('git', args, { cwd, encoding: 'utf8', env: environment });
    assert.equal(result.status, 0, result.stderr);
  };
  try {
    git('init', '--quiet');
    mkdirSync(path.join(cwd, 'docs'));
    writeFileSync(path.join(cwd, '.gitignore'), 'outputs/\n');
    writeFileSync(path.join(cwd, 'app.js'), 'export const value = 1;\n');
    writeFileSync(path.join(cwd, 'docs/cases.json'), '{}\n');
    git('add', '.');
    const executable = path.join(bin, 'node');
    writeFileSync(executable, `#!/bin/sh\nset -eu\n${verifierBody}\n`);
    chmodSync(executable, 0o755);
    const execute = () => spawnSync('/bin/sh', ['-c', hook], {
      cwd, encoding: 'utf8', env: { ...environment, PATH: `${bin}:${environment.PATH}` },
    });
    run({ cwd, git, execute });
  } finally {
    rmSync(temporary, { recursive: true, force: true });
  }
}

test('commit hook accepts a fully staged snapshot and ignores build outputs', () => {
  sandbox(({ cwd, execute }) => {
    mkdirSync(path.join(cwd, 'outputs'));
    writeFileSync(path.join(cwd, 'outputs/build.log'), 'generated');
    assert.equal(execute().status, 0);
  });
});

test('commit hook rejects unstaged test manifests and untracked implementation', () => {
  sandbox(({ cwd, execute }) => {
    writeFileSync(path.join(cwd, 'docs/cases.json'), '{"changed":true}\n');
    assert.notEqual(execute().status, 0);
  });
  sandbox(({ cwd, execute }) => {
    writeFileSync(path.join(cwd, 'missing.js'), 'export const missing = true;\n');
    assert.notEqual(execute().status, 0);
  });
});

test('commit hook rejects index changes during verification', () => {
  sandbox(({ execute }) => assert.notEqual(execute().status, 0),
    'printf "changed\\n" > app.js\ngit add app.js');
});

test('commit hook runs complete implemented Dart and Android verification', () => {
  sandbox(({ execute }) => assert.equal(execute().status, 0), '[ "$2" = "--layer=all" ]');
});
