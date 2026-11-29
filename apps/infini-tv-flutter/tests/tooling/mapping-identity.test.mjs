import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';

const root = fileURLToPath(new URL('../../', import.meta.url));
test('DART-MAP-001 swapping successful candidate names cannot certify the wrong legacy case', () => {
  const temporary = mkdtempSync(path.join(tmpdir(), 'infini-dart-map-'));
  const copy = (relative) => {
    mkdirSync(path.dirname(path.join(temporary, relative)), { recursive: true });
    copyFileSync(path.join(root, relative), path.join(temporary, relative));
  };
  try {
    for (const file of ['scripts/build-dart-mapping.mjs', 'docs/native-implementation/legacy-test-map.json', 'docs/native-implementation/boundary-test-map.json']) copy(file);
    for (const owner of ['course-timeline', 'policies-presentation']) {
      const file = `docs/dart-migration/${owner}/test-map.json`;
      copy(file);
      const map = JSON.parse(readFileSync(path.join(temporary, file), 'utf8'));
      for (const item of map.cases) copy(item.candidateSource);
      if (owner === 'policies-presentation') {
        const first = map.cases.find((item) => item.id === 'LEG-FORMAT-001');
        const second = map.cases.find((item) => item.id === 'LEG-FORMAT-003');
        [first.candidateTest, second.candidateTest] = [second.candidateTest, first.candidateTest];
        [first.candidateSource, second.candidateSource] = [second.candidateSource, first.candidateSource];
        writeFileSync(path.join(temporary, file), JSON.stringify(map));
      }
    }
    const result = spawnSync(process.execPath, ['scripts/build-dart-mapping.mjs'], { cwd: temporary, encoding: 'utf8' });
    assert.notEqual(result.status, 0);
    assert.match(result.stderr, /Mismatched stable Dart case identity/);
  } finally {
    rmSync(temporary, { recursive: true, force: true });
  }
});
