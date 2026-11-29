import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, copyFileSync, writeFileSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';

test('malformed inventory still emits a failed manifest and HTML report', () => {
  const directory = mkdtempSync(path.join(tmpdir(), 'infini-report-'));
  const put = (relative, content) => {
    const target = path.join(directory, relative);
    mkdirSync(path.dirname(target), { recursive: true });
    writeFileSync(target, content);
  };
  try {
    mkdirSync(path.join(directory, 'scripts'));
    for (const name of ['verify.mjs', 'verification-plan.mjs', 'case-progress.mjs']) {
      copyFileSync(new URL(`../../scripts/${name}`, import.meta.url), path.join(directory, 'scripts', name));
    }
    for (const section of ['define', 'acceptance', 'tooling']) {
      put(`tests/${section}/fixture.test.mjs`, "import test from 'node:test';test('fixture gate',()=>{});\n");
    }
    put('tools/define/generate.mjs', 'process.exitCode = 0;\n');
    put('tools/define/lint.mjs', 'process.exitCode = 0;\n');
    put('scripts/build-dart-mapping.mjs', 'process.exitCode = 0;\n');
    put('docs/testing/manifest.json', '{malformed');
    const result = spawnSync(process.execPath, ['scripts/verify.mjs', '--layer=contracts'], {
      cwd: directory, encoding: 'utf8', timeout: 30000,
      env: Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.startsWith('GIT_') && key !== 'NODE_TEST_CONTEXT')),
    });
    assert.notEqual(result.status, 0);
    const report = result.stdout.match(/Report: (.+index\.html)/)?.[1];
    assert.ok(report, result.stdout + result.stderr);
    const manifest = JSON.parse(readFileSync(path.join(path.dirname(report), 'manifest.json'), 'utf8'));
    assert.equal(manifest.passed, false);
    assert.equal(manifest.rows.find((row) => row.id === 'report-integrity').status, 'failed');
    assert.ok(readFileSync(report, 'utf8').includes('report-integrity'));
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});
