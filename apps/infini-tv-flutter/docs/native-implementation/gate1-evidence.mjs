import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '../..');
const oldRoot = process.env.LEGACY_ROOT || '/Users/chenruixin/Documents/project/ai infini';
const oldJava = path.join(oldRoot, 'apps/tv-android/app/src/main/java/com/infini/tv');
const oldTest = path.join(oldRoot, 'apps/tv-android/app/src/test/java/com/infini/tv');
const javaHome = process.env.JAVA_HOME || '/Applications/Android Studio.app/Contents/jbr/Contents/Home';
const sha = text => crypto.createHash('sha256').update(text).digest('hex');
const read = file => fs.readFileSync(file, 'utf8');
const evidence = path.join(here, 'evidence');
const sourceMap = {
  'model/CourseScript': 'course/model/CourseScript',
  'model/TvScheduleItem': 'course/model/TvScheduleItem',
  'model/PlaybackStep': 'timeline/model/PlaybackStep',
  'EffectivePodScreen': 'course/screen/EffectivePodScreen',
  'player/TimelinePlanner': 'timeline/TimelinePlanner',
  'util/SwitchPodSequence': 'timeline/SwitchPodSequence',
  'util/TrainingProgressCalculator': 'timeline/TrainingProgressCalculator',
  'util/TrainingLayoutCalculator': 'playback/layout/TrainingLayoutCalculator',
  'util/TimeDisplayFormatter': 'playback/format/TimeDisplayFormatter',
  'util/LocalVideoPlaybackPolicy': 'sync/policy/LocalVideoPlaybackPolicy',
  'util/ScreenMediaResourcePolicy': 'sync/policy/ScreenMediaResourcePolicy',
  'repository/MediaDownloadRetryPolicy': 'sync/policy/MediaDownloadRetryPolicy',
  'repository/ConnectionFallbackPolicy': 'http/policy/ConnectionFallbackPolicy',
  'repository/MediaDownloadRequestHeaders': 'sync/http/MediaDownloadRequestHeaders',
  'mvi/TvIntent': 'presentation/TvIntent',
  'mvi/TvReducer': 'presentation/TvReducer',
  'mvi/TvViewState': 'presentation/TvViewState',
};
const enumMap = {
  'mvi/TvPlaybackStatus': 'LocalPlaybackStatus',
  'mvi/TvSurface': 'TvSurface',
  'repository/MediaResourcePolicy': 'MediaPolicy',
};
const tests = [
  ['EffectivePodScreen', 'SCREEN'], ['player/TimelinePlanner', 'TIMELINE'],
  ['util/TrainingProgressCalculator', 'PROGRESS'], ['util/TrainingLayoutCalculator', 'LAYOUT'],
  ['util/TimeDisplayFormatter', 'FORMAT'], ['util/LocalVideoPlaybackPolicy', 'LOCALVIDEO'],
  ['util/ScreenMediaResourcePolicy', 'MEDIAPOLICY'], ['mvi/TvReducer', 'REDUCER'],
  ['repository/ConnectionFallbackPolicy', 'FALLBACK'], ['repository/MediaDownloadRetryPolicy', 'RETRY'],
  ['repository/MediaDownloadRequestHeaders', 'MEDIAHEADERS'],
];
const qualified = value => value.replaceAll('/', '.');
const records = tests.flatMap(([name, prefix]) => {
  const text = read(path.join(oldTest, name + 'Test.java'));
  return [...text.matchAll(/@Test\s+public void (\w+)\s*\(/g)].map((m, index) => ({
    legacyId: `LEG-${prefix}-${String(index + 1).padStart(3, '0')}`,
    baselineTest: `com.infini.tv.${qualified(name)}Test#${m[1]}`,
    candidateTest: `com.infini.tv.core.${qualified(sourceMap[name])}Test#${m[1]}`,
    sourcePath: path.join(oldTest, name + 'Test.java'),
    sourceSha256: sha(text),
  }));
});
if (records.length !== 38) throw new Error(`Expected 38 legacy methods, got ${records.length}`);

function save(file, value) {
  fs.mkdirSync(path.dirname(file), {recursive: true});
  fs.writeFileSync(file, typeof value === 'string' ? value : JSON.stringify(value, null, 2) + '\n');
}
function command(program, args, cwd = root) {
  const r = spawnSync(program, args, {cwd, encoding: 'utf8', maxBuffer: 16 * 1024 * 1024});
  return {command: [program, ...args], cwd, exitCode: r.status, stdout: r.stdout || '', stderr: r.stderr || '', error: r.error?.message};
}
function walk(dir) {
  if (!fs.existsSync(dir)) return [];
  return fs.readdirSync(dir, {withFileTypes: true}).flatMap(e => e.isDirectory() ? walk(path.join(dir, e.name)) : [path.join(dir, e.name)]);
}
function artifact(file) { return {path: file, sha256: sha(fs.readFileSync(file))}; }

function relocate(text, source, target) {
  text = text.replace(/^package [^;]+;/m, `package com.infini.tv.core.${qualified(path.dirname(target))};`);
  for (const [from, to] of Object.entries(sourceMap)) {
    text = text.replaceAll('com.infini.tv.' + qualified(from), 'com.infini.tv.core.' + qualified(to));
  }
  text = text.replaceAll('com.infini.tv.testutil.CourseScriptFixtures', 'com.infini.tv.core.testutil.CourseScriptFixtures');
  const imports = [];
  for (const [from, to] of Object.entries(enumMap)) {
    const name = path.basename(from);
    text = text.replaceAll('import com.infini.tv.' + qualified(from) + ';', '');
    if (new RegExp(`\\b${name}\\b`).test(text)) {
      text = text.replace(new RegExp(`\\b${name}\\b`, 'g'), to);
      imports.push(`import com.infini.tv.contracts.TvDefine.${to};`);
    }
  }
  if (imports.length) text = text.replace(/^(package [^;]+;)/m, '$1\n\n' + imports.join('\n'));
  return text;
}
function emitPatch(files) {
  let patch = '*** Begin Patch\n';
  for (const [file, text] of files) {
    if (fs.existsSync(file)) throw new Error('Refusing to overwrite ' + file);
    patch += `*** Add File: ${file}\n` + text.trimEnd().split('\n').map(l => '+' + l).join('\n') + '\n';
  }
  console.log(patch + '*** End Patch');
}

function changeMethod(text, name, body) {
  const method = new RegExp('^  (?:(?:public|private|protected)\\s+)?(?:static\\s+)?[^;{}=\\n]+\\b' + name + '\\s*\\([^)]*\\)\\s*\\{', 'm');
  const match = method.exec(text);
  if (!match) throw new Error('Cannot find migration scaffold method ' + name);
  const start = match.index + match[0].length;
  let depth = 1, end = start;
  while (depth && end < text.length) { if (text[end] === '{') depth++; if (text[end] === '}') depth--; end++; }
  if (depth) throw new Error('Unbalanced method ' + name);
  return text.slice(0, start) + '\n    ' + body + '\n  }' + text.slice(end);
}

function mainSource(name, red) {
  let text = read(path.join(oldJava, name + '.java'));
  if (name === 'EffectivePodScreen') text = 'package com.infini.tv;\n\nimport com.infini.tv.model.CourseScript;\nimport java.util.List;\nimport java.util.ArrayList;\n\n' + text.slice(text.indexOf('class EffectivePodScreen'));
  text = relocate(text, name, sourceMap[name]);
  const addImport = value => { text = text.replace(/^(package [^;]+;)/m, '$1\n\nimport ' + value + ';'); };
  const literal = (value, symbol) => { text = text.replaceAll(JSON.stringify(value), symbol); };
  if (['model/CourseScript', 'player/TimelinePlanner', 'util/TrainingProgressCalculator', 'util/SwitchPodSequence', 'util/TrainingLayoutCalculator', 'util/ScreenMediaResourcePolicy', 'repository/MediaDownloadRetryPolicy', 'repository/MediaDownloadRequestHeaders'].includes(name)) addImport('com.infini.tv.contracts.TvDefine');
  if (name === 'model/CourseScript') {
    literal('REGION', 'TvDefine.CoursePolicy.DEFAULT_ROTATION_TYPE');
    literal('HYDRATE', 'TvDefine.PodEnding.HYDRATE.wireValue');
    literal('MOVE_ZONE', 'TvDefine.PodEnding.MOVE_ZONE.wireValue');
  }
  if (name === 'player/TimelinePlanner') {
    for (const value of ['WARMUP_WATERFALL','POD_WORK','POD_REST','POD_HYDRATE','POD_MOVE_ZONE','POD_FINISH','COOLDOWN_WATERFALL']) literal(value, 'TvDefine.TimelineStage.' + value + '.wireValue');
    literal('HYDRATE', 'TvDefine.PodEnding.HYDRATE.wireValue');
    text = text.replace('"MOVE_ZONE".equals(pod.ending)', 'TvDefine.PodEnding.MOVE_ZONE.wireValue.equals(pod.ending)');
    literal('MOVE_ZONE', 'TvDefine.TransitionCue.MOVE_ZONE.wireValue');
    // The comparison is station flow; overlays are cues. Same wire value, different meaning.
    text = text.replace('"SWITCH".equals(pod.stationFlow)', 'TvDefine.StationFlow.SWITCH.wireValue.equals(pod.stationFlow)');
    for (const value of ['BREAK','CONGRATULATE','MOVE_STATION','SWITCH']) literal(value, 'TvDefine.TransitionCue.' + value + '.wireValue');
    const titles = {' / BREAK':'BREAK_SUFFIX',' / MOVE ZONE':'MOVE_ZONE_SUFFIX',' / FINISH':'FINISH_SUFFIX',' / ':'ACTION_SEPARATOR',' / REST':'REST_SUFFIX',' / SWITCH A / ':'SWITCH_A_SEPARATOR',' / SWITCH A TO B':'SWITCH_A_TO_B_SUFFIX',' / SWITCH B / ':'SWITCH_B_SEPARATOR',' / SWITCH':'SWITCH_SUFFIX',' / NEXT STATION':'NEXT_STATION_SUFFIX'};
    for (const [value, symbol] of Object.entries(titles)) literal(value, 'LegacyTimelineText.' + symbol);
    text = text.replace('screenIndex <= 3', 'screenIndex <= TvDefine.ScreenMapping.LOGICAL_TO_PHYSICAL.size()')
      .replaceAll('videoCards.size() >= 2', 'videoCards.size() >= TvDefine.TimelinePolicy.SWITCH_PAIR_CARD_COUNT')
      .replaceAll('pairIndex * 2', 'pairIndex * TvDefine.TimelinePolicy.SWITCH_PAIR_CARD_COUNT')
      .replaceAll('nextPairIndex * 2', 'nextPairIndex * TvDefine.TimelinePolicy.SWITCH_PAIR_CARD_COUNT');
    text = text.replace('public class TimelinePlanner', '/** Legacy planner parity only; the old Activity does not call this planner. */\npublic class TimelinePlanner');
  }
  if (name === 'util/TrainingProgressCalculator') {
    literal('SWITCH', 'TvDefine.StationFlow.SWITCH.wireValue');
    literal('HYDRATE', 'TvDefine.PodEnding.HYDRATE.wireValue');
    literal('MOVE_ZONE', 'TvDefine.PodEnding.MOVE_ZONE.wireValue');
    text = text.replaceAll('videoCards.size() >= 2', 'videoCards.size() >= TvDefine.TimelinePolicy.SWITCH_PAIR_CARD_COUNT')
      .replaceAll('Math.max(setConfig.workSeconds, 0) * 2', 'Math.max(setConfig.workSeconds, 0) * TvDefine.TimelinePolicy.SWITCH_PAIR_CARD_COUNT')
      .replaceAll('positiveWorkSetCount * 2', 'positiveWorkSetCount * TvDefine.TimelinePolicy.SWITCH_PAIR_CARD_COUNT')
      .replace('Math.max(group.screenCount, 3)', 'Math.max(group.screenCount, TvDefine.ScreenMapping.LOGICAL_TO_PHYSICAL.size())');
  }
  if (name === 'util/SwitchPodSequence') text = text.replace(' / 2', ' / TvDefine.TimelinePolicy.SWITCH_PAIR_CARD_COUNT');
  if (name === 'util/TrainingLayoutCalculator') {
    text = text.replaceAll('9f / 16f', '(float) TvDefine.TrainingLayoutPolicy.VIDEO_ASPECT_HEIGHT / TvDefine.TrainingLayoutPolicy.VIDEO_ASPECT_WIDTH')
      .replace('(contentWidth - columnGap) / 2', '(contentWidth - columnGap) / TvDefine.TrainingLayoutPolicy.DOUBLE_COLUMN_COUNT')
      .replace('rowCount >= 5', 'rowCount >= TvDefine.TrainingLayoutPolicy.COMPACT_ROW_THRESHOLD')
      .replace('rowCount >= 3', 'rowCount >= TvDefine.TrainingLayoutPolicy.MEDIUM_ROW_THRESHOLD')
      .replace('cardCount == 3', 'cardCount == TvDefine.TrainingLayoutPolicy.LEGACY_SINGLE_COLUMN_CARD_COUNT')
      .replaceAll('? 1 : 2', '? 1 : TvDefine.TrainingLayoutPolicy.DOUBLE_COLUMN_COUNT')
      .replace('rowLayouts.get(rowIndex) == 2 ? 2 : 1', 'rowLayouts.get(rowIndex) == TvDefine.TrainingLayoutPolicy.DOUBLE_COLUMN_COUNT ? TvDefine.TrainingLayoutPolicy.DOUBLE_COLUMN_COUNT : 1');
  }
  if (name === 'util/TimeDisplayFormatter') {
    addImport('java.util.concurrent.TimeUnit');
    text = text.replaceAll('60', 'TimeUnit.MINUTES.toSeconds(1)');
  }
  if (name === 'util/ScreenMediaResourcePolicy') text = text.replace('screenNumber == 2 || screenNumber == 4', 'TvDefine.ScreenMapping.METADATA_ONLY.contains(screenNumber)');
  if (name === 'repository/MediaDownloadRetryPolicy') {
    addImport('java.util.concurrent.TimeUnit');
    text = text.replace('MAX_ATTEMPTS_PER_URL = 3', 'MAX_ATTEMPTS_PER_URL = TvDefine.MediaRetryPolicy.MAX_ATTEMPTS_PER_URL')
      .replace('MAX_DELAY_MS = 30_000L', 'MAX_DELAY_MS = TvDefine.MediaRetryPolicy.MAX_DELAY_MS')
      .replace('Math.min(failedAttempt - 1, 4)', 'Math.min(failedAttempt - 1, TvDefine.MediaRetryPolicy.MAX_BACKOFF_EXPONENT)')
      .replace('1_000L << exponent', 'TvDefine.MediaRetryPolicy.BASE_DELAY_MS << exponent')
      .replace('* 1_000L', '* TimeUnit.SECONDS.toMillis(1)');
    text = changeMethod(text, 'isRetryableStatus', 'return TvDefine.MediaRetryPolicy.RETRYABLE_STATUSES.contains(statusCode);');
  }
  if (name === 'repository/MediaDownloadRequestHeaders') {
    addImport('com.infini.tv.contracts.ApiDeclarations');
    const values = {'X-Infini-Media-Intent':'MEDIA_INTENT','X-Infini-Device-Id':'DEVICE_ID','X-Infini-Screen-Number':'SCREEN_NUMBER','X-Infini-Media-Checksum':'MEDIA_CHECKSUM','X-Infini-App-Version':'APP_VERSION'};
    for (const [value, symbol] of Object.entries(values)) literal(value, 'ApiDeclarations.Headers.' + symbol);
    literal('cache', 'TvDefine.HttpValues.MEDIA_INTENT');
  }
  if (red) {
    const blanks = {
      'EffectivePodScreen': {filterPlayableCards:'return new ArrayList<>();'},
      'player/TimelinePlanner': {build:'return new ArrayList<>();'},
      'util/TrainingProgressCalculator': {buildHorizontalWorkTimeline:'return new ArrayList<>();',getWorkTotalSeconds:'return 0;',resolveHorizontalWorkElapsedSeconds:'return 0;',buildHorizontalWorkTimings:'return new ArrayList<>();',getTrainingTotalSeconds:'return 0;',getFormalTrainingTotalSeconds:'return 0;',resolveFormalTrainingElapsedSeconds:'return 0;'},
      'util/TrainingLayoutCalculator': {calculateWideRowHeight:'return 0;',calculateGridRowHeight:'return 0;',calculateFitRowHeight:'return 0;',calculateRowGap:'return 0;',normalizeRowLayouts:'return new ArrayList<>();',calculateRowHeights:'return new ArrayList<>();'},
      'util/TimeDisplayFormatter': {formatCountdownSeconds:'return "";',formatClockCountdown:'return "";'},
      'util/LocalVideoPlaybackPolicy': {resolvePlayablePath:'return "";'},
      'util/ScreenMediaResourcePolicy': {forScreen:'return MediaPolicy.CACHE_REQUIRED;'},
      'repository/MediaDownloadRetryPolicy': {isRetryableStatus:'return false;',delayMs:'return 0L;'},
      'repository/MediaDownloadRequestHeaders': {create:'return new LinkedHashMap<>();'},
      'repository/ConnectionFallbackPolicy': {shouldUseBackup:'return false;',resolveMediaUrlCandidates:'return new ArrayList<>();',brokerUris:'return new String[0];'},
      'mvi/TvReducer': {reduce:'return state == null ? TvViewState.initial() : state;'},
    };
    for (const [method, body] of Object.entries(blanks[name] || {})) text = changeMethod(text, method, body);
  }
  return text;
}

function emitMain(red) {
  const files = Object.entries(sourceMap).map(([name,target]) => [path.join(root,'native/tv-core/src/main/java/com/infini/tv/core',target+'.java'), mainSource(name,red)]);
  files.push([path.join(root,'native/tv-core/src/main/java/com/infini/tv/core/timeline/LegacyTimelineText.java'), `package com.infini.tv.core.timeline;\n\n/** Compatibility display resources, not protocol values. Replace through a future l10n adapter. */\nfinal class LegacyTimelineText {\n  private LegacyTimelineText() {}\n  static final String BREAK_SUFFIX = " / BREAK";\n  static final String MOVE_ZONE_SUFFIX = " / MOVE ZONE";\n  static final String FINISH_SUFFIX = " / FINISH";\n  static final String ACTION_SEPARATOR = " / ";\n  static final String REST_SUFFIX = " / REST";\n  static final String SWITCH_A_SEPARATOR = " / SWITCH A / ";\n  static final String SWITCH_A_TO_B_SUFFIX = " / SWITCH A TO B";\n  static final String SWITCH_B_SEPARATOR = " / SWITCH B / ";\n  static final String SWITCH_SUFFIX = " / SWITCH";\n  static final String NEXT_STATION_SUFFIX = " / NEXT STATION";\n}\n`]);
  let patch = '*** Begin Patch\n';
  for (const [file,text] of files) {
    const old = fs.existsSync(file) ? read(file) : null;
    if (old === text) continue;
    if (old !== null) patch += `*** Update File: ${file}\n@@\n` + old.trimEnd().split('\n').map(l=>'-'+l).join('\n') + '\n';
    else patch += `*** Add File: ${file}\n`;
    patch += text.trimEnd().split('\n').map(l=>'+'+l).join('\n') + '\n';
  }
  console.log(patch + '*** End Patch');
}

const mode = process.argv[2];
if (mode === 'baseline') {
  const dir = path.join(evidence, 'baseline');
  if (fs.existsSync(path.join(dir, 'run.json'))) throw new Error('Baseline is immutable; do not overwrite a recorded run');
  const classes = path.join(dir, 'classes');
  const temp = path.join(dir, 'temp');
  fs.mkdirSync(classes, {recursive: true}); fs.mkdirSync(temp, {recursive: true});
  const allSources = [...Object.keys(sourceMap), ...Object.keys(enumMap)];
  const sources = allSources.map(name => path.join(oldJava, name + '.java'));
  const effective = path.join(oldJava, 'EffectivePodScreen.java');
  const original = read(effective);
  const importOnly = 'package com.infini.tv;\n\nimport com.infini.tv.model.CourseScript;\nimport java.util.List;\nimport java.util.ArrayList;\n\n' + original.slice(original.indexOf('class EffectivePodScreen'));
  const staged = path.join(dir, 'import-only/EffectivePodScreen.java');
  save(staged, importOnly);
  sources[sources.indexOf(effective)] = staged;
  const dependencyCache = path.join(oldRoot, 'apps/tv-android/.gradle-home/caches/modules-2/files-2.1');
  const junit = walk(path.join(dependencyCache, 'junit/junit/4.13.2')).find(f => f.endsWith('.jar'));
  const hamcrest = walk(path.join(dependencyCache, 'org.hamcrest/hamcrest-core/1.3')).find(f => f.endsWith('.jar'));
  if (!junit || !hamcrest) throw new Error('Baseline requires cached JUnit/Hamcrest, no dependency downloads');
  const cp = [junit, hamcrest].join(path.delimiter);
  const testSources = tests.map(([name]) => path.join(oldTest, name + 'Test.java'));
  testSources.push(path.join(oldTest, 'testutil/CourseScriptFixtures.java'));
  const compile = command(path.join(javaHome, 'bin/javac'), ['--release', '17', '-cp', cp, '-d', classes, ...sources, ...testSources]);
  save(path.join(dir, 'compile.json'), compile);
  if (compile.exitCode !== 0) { console.error(compile.stderr); process.exit(1); }
  // JUnitCore runs each original class, retaining the complete unmodified test methods.
  const runs = tests.map(([name]) => {
    const className = 'com.infini.tv.' + qualified(name) + 'Test';
    const result = command(path.join(javaHome, 'bin/java'), ['-Djava.io.tmpdir=' + temp, '-cp', classes + path.delimiter + cp, 'org.junit.runner.JUnitCore', className]);
    const log = path.join(dir, path.basename(name) + 'Test.log');
    save(log, result.stdout + result.stderr);
    const count = Number(result.stdout.match(/OK \((\d+) tests?\)/)?.[1] || 0);
    const expected = records.filter(r => r.baselineTest.startsWith(className + '#')).length;
    return {...result, className, testCount: count, passed: result.exitCode === 0 && count === expected, report: artifact(log)};
  });
  const baseline = {
    schemaVersion: 1, phase: 'baseline-characterization', recordedAt: new Date().toISOString(),
    sourceCommit: command('git', ['rev-parse', 'HEAD'], oldRoot).stdout.trim(),
    java: command(path.join(javaHome, 'bin/java'), ['-version']),
    note: 'Original source and original test bodies. EffectivePodScreen unused imports only removed in evidence copy. No old project writes; no Android runtime or network.',
    sources: [...allSources.map(n => path.join(oldJava, n + '.java')), ...testSources].map(artifact),
    importOnlySource: artifact(staged), dependencies: [artifact(junit), artifact(hamcrest)],
    compileReport: artifact(path.join(dir, 'compile.json')),
    testCount: runs.reduce((n, r) => n + r.testCount, 0), runs,
    cases: records.map(r => {
      const run = runs.find(x => r.baselineTest.startsWith(x.className + '#'));
      return {...r, result: run.passed ? 'passed' : 'failed', report: run.report};
    }),
  };
  save(path.join(dir, 'run.json'), baseline);
  console.log(JSON.stringify({tests: baseline.testCount, classes: runs.length, passed: runs.every(r => r.passed)}));
  if (!runs.every(r => r.passed)) process.exit(1);
} else if (mode === 'emit-tests') {
  const files = [];
  for (const [name] of tests) {
    const target = sourceMap[name] + 'Test';
    let text = relocate(read(path.join(oldTest, name + 'Test.java')), name, target);
    for (const r of records.filter(r => r.sourcePath === path.join(oldTest, name + 'Test.java'))) {
      const method = r.baselineTest.split('#')[1];
      text = text.replace(`@Test\n  public void ${method}`, `@LegacyCase("${r.legacyId}")\n  @Test\n  public void ${method}`);
    }
    text = text.replace(/^(package [^;]+;)/m, '$1\n\nimport com.infini.tv.core.testutil.LegacyCase;');
    // Keys are independent protocol oracles, not constants imported from production.
    if (name.endsWith('MediaDownloadRequestHeaders')) {
      const headers = {INTENT:'X-Infini-Media-Intent',DEVICE_ID:'X-Infini-Device-Id',SCREEN_NUMBER:'X-Infini-Screen-Number',CHECKSUM:'X-Infini-Media-Checksum',APP_VERSION:'X-Infini-App-Version'};
      for (const [key, value] of Object.entries(headers)) text = text.replaceAll('MediaDownloadRequestHeaders.HEADER_' + key, JSON.stringify(value));
    }
    if (name.startsWith('mvi/')) {
      text = text.replace(/assertEquals\(TvSurface\.(\w+), reduced.surface\)/g, 'assertEquals("$1", reduced.surface.wireValue)')
        .replace(/assertEquals\(LocalPlaybackStatus\.(\w+), reduced.playbackStatus\)/g, 'assertEquals("$1", reduced.playbackStatus.wireValue)');
    }
    if (name.endsWith('ScreenMediaResourcePolicy')) {
      text = text.replace(/assertEquals\(MediaPolicy\.(\w+), ScreenMediaResourcePolicy.forScreen\((\d)\)\)/g, 'assertEquals("$1", ScreenMediaResourcePolicy.forScreen($2).wireValue)');
    }
    files.push([path.join(root, 'native/tv-core/src/test/java/com/infini/tv/core', target + '.java'), text]);
  }
  const fixture = relocate(read(path.join(oldTest, 'testutil/CourseScriptFixtures.java')), 'testutil/CourseScriptFixtures', 'testutil/CourseScriptFixtures');
  files.push([path.join(root, 'native/tv-core/src/test/java/com/infini/tv/core/testutil/CourseScriptFixtures.java'), fixture]);
  files.push([path.join(root, 'native/tv-core/src/test/java/com/infini/tv/core/testutil/LegacyCase.java'), `package com.infini.tv.core.testutil;\n\nimport java.lang.annotation.Retention;\nimport java.lang.annotation.RetentionPolicy;\nimport java.lang.annotation.Target;\nimport java.lang.annotation.ElementType;\n\n@Retention(RetentionPolicy.RUNTIME)\n@Target(ElementType.METHOD)\npublic @interface LegacyCase { String value(); }\n`]);
  emitPatch(files);
} else if (mode === 'emit-main-red' || mode === 'emit-main-green') {
  emitMain(mode === 'emit-main-red');
} else if (mode === 'run-stage') {
  const phase = process.argv[3];
  if (!/^(red|green|refactor|boundary-red|boundary-green)(-\d+)?$/.test(phase || '')) throw new Error('Invalid evidence phase');
  const dir = path.join(evidence, phase);
  if (fs.existsSync(dir)) throw new Error('Phase evidence is immutable: ' + phase);
  fs.mkdirSync(dir, {recursive:true});
  const startedAt = new Date().toISOString();
  const sourceFiles = walk(path.join(root,'native/tv-core/src')).filter(f=>f.endsWith('.java'));
  const sources = sourceFiles.map(artifact);
  const generated = walk(path.join(root,'contracts/generated/java')).map(artifact);
  const tasks = [':tv-core:cleanTest', ':tv-core:test', ':tv-core:jacocoTestReport'];
  if (phase.startsWith('refactor')) tasks.push(':tv-core:jacocoTestCoverageVerification');
  const result = command(path.join(root,'android/gradlew'), tasks, path.join(root,'android'));
  save(path.join(dir,'gradle.log'), result.stdout + result.stderr);
  save(path.join(dir,'command.json'), {...result, startedAt, completedAt:new Date().toISOString(), javaHome, sources, generated});
  const build = path.join(root,'build/tv-core');
  for (const folder of ['reports','test-results']) {
    if (fs.existsSync(path.join(build,folder))) fs.cpSync(path.join(build,folder), path.join(dir,folder), {recursive:true});
  }
  const summaryFile = path.join(dir,'reports/verification/tests.json');
  const summary = fs.existsSync(summaryFile) ? JSON.parse(read(summaryFile)) : null;
  save(path.join(dir,'run.json'), {phase, startedAt, completedAt:new Date().toISOString(), exitCode:result.exitCode, summary, command:artifact(path.join(dir,'command.json')), report:fs.existsSync(summaryFile)?artifact(summaryFile):null, sources, generated});
  console.log(result.stdout + result.stderr);
  console.log(JSON.stringify({phase, exitCode:result.exitCode,total:summary?.total,passed:summary?.passed,failed:summary?.failed,skipped:summary?.skipped}));
  process.exit(result.exitCode ?? 1);
} else if (mode === 'inventory') {
  save(path.join(here, 'legacy-test-map.json'), {schemaVersion: 1, count: records.length, cases: records});
  console.log('Wrote 38-method legacy inventory');
} else {
  throw new Error('Expected baseline, emit-tests, or inventory');
}
