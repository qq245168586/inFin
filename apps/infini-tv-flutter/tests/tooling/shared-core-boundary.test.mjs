import assert from 'node:assert/strict';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import test from 'node:test';
import YAML from 'yaml';

const root = fileURLToPath(new URL('../../', import.meta.url));
const read = (file) => readFileSync(path.join(root, file), 'utf8');
const files = (directory) => existsSync(directory) ? readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
  const file = path.join(directory, entry.name);
  return entry.isDirectory() ? files(file) : [file];
}) : [];

test('DART-ARCH-001 shared package has no UI, platform, filesystem or JVM dependency', () => {
  const spec = YAML.parse(read('packages/tv_core/pubspec.yaml'));
  assert.deepEqual(Object.keys(spec.dependencies), ['tv_contracts']);
  assert.equal(spec.flutter, undefined);
  const sources = files(path.join(root, 'packages/tv_core/lib')).filter((file) => file.endsWith('.dart'));
  assert.ok(sources.length >= 18);
  for (const source of sources) {
    const content = readFileSync(source, 'utf8');
    assert.doesNotMatch(content, /(?:import|export)\s+['"](?:dart:(?:io|ui|ffi)|package:(?:flutter|jni|pigeon|path_provider))/, source);
    assert.doesNotMatch(content, /coverage:ignore/, source);
  }
});

test('DART-ARCH-002 no retained Java business module or Gradle dependency', () => {
  assert.equal(files(path.join(root, 'native/tv-core')).length, 0);
  assert.equal(files(path.join(root, 'contracts/generated/java')).length, 0);
  assert.doesNotMatch(read('android/settings.gradle.kts'), /tv-core/);
  assert.doesNotMatch(read('android/app/build.gradle.kts'), /tv-core/);
  assert.ok(YAML.parse(read('pubspec.yaml')).dependencies.tv_core);
});

test('DART-ARCH-003 unmeasured display resources contain only compile-time strings', () => {
  const resources = files(path.join(root, 'packages/tv_core/lib/resources'));
  assert.equal(resources.length, 1);
  assert.equal(path.basename(resources[0]), 'legacy_timeline_text.dart');
  const source = readFileSync(resources[0], 'utf8').replace(/^\s*\/\/.*$/gm, '').trim();
  assert.match(source, /^abstract final class LegacyTimelineText\s*\{\s*(?:static const \w+ = '[^'\n]*';\s*)+\}$/);
});

test('APP-ARCH-004 exempt playback labels and bridge resources cannot hide executable logic', () => {
  const display = files(path.join(root, 'packages/tv_playback/lib/resources'));
  assert.equal(display.length, 1);
  const source = readFileSync(display[0], 'utf8').replace(/^\s*\/\/.*$/gm, '').trim();
  assert.match(source, /^abstract final class PlaybackText\s*\{\s*(?:static const String \w+ = '[^'\n]*';\s*)+\}$/);
  const bridge = files(path.join(root, 'android/app/src/main/kotlin/com/infini/tv/flutter/platform/contract'));
  assert.equal(bridge.length, 2);
  for (const file of bridge) {
    const text = readFileSync(file, 'utf8').replace(/\/\*[\s\S]*?\*\//g, '').replace(/^package .*$/gm, '').trim();
    assert.match(text, /^internal object \w+\s*\{\s*(?:const val \w+ = (?:\d+L?|"[^"\n]*")\s*)+\}$/);
  }
});
