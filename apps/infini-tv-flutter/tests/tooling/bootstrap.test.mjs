import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import test from 'node:test';

test('Gradle wrapper remains available in a clean Git checkout', () => {
  const root = fileURLToPath(new URL('../../', import.meta.url));
  const files = ['android/gradlew', 'android/gradlew.bat', 'android/gradle/wrapper/gradle-wrapper.jar'];
  for (const file of files) assert.ok(existsSync(new URL(`../../${file}`, import.meta.url)), file);
  const result = spawnSync('git', ['check-ignore', '--no-index', ...files], { cwd: root, encoding: 'utf8' });
  assert.equal(result.status, 1, `Required wrapper files are ignored: ${result.stdout}${result.stderr}`);
});
