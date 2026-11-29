// Only real testDone events count; a loader success is not a business test.
export function parseDartEvents(log) {
  const started = new Map();
  const completed = new Set();
  const names = new Set();
  const cases = [];
  let done = false;
  let loaderFailed = false;
  for (const line of log.split(/\r?\n/).filter((line) => line.trim())) {
    const event = JSON.parse(line);
    if (event.type === 'testStart') {
      if (started.has(event.test.id)) throw new Error('Duplicate test ID');
      started.set(event.test.id, event.test);
    }
    if (event.type === 'testDone') {
      const test = started.get(event.testID);
      if (!test || completed.has(event.testID)) throw new Error('Invalid or duplicate test completion');
      completed.add(event.testID);
      if (event.hidden || test.hidden) {
        if (event.result !== 'success' || event.skipped) loaderFailed = true;
        continue;
      }
      if (!test.name || names.has(test.name)) throw new Error(`Duplicate or empty test name: ${test.name}`);
      names.add(test.name);
      cases.push({ name: test.name, result: event.skipped || test.metadata?.skip ? 'SKIPPED' : event.result === 'success' ? 'SUCCESS' : 'FAILURE' });
    }
    if (event.type === 'done') done = event.success === true;
  }
  return {
    complete: done && !loaderFailed && started.size === completed.size,
    total: cases.length,
    passed: cases.filter((item) => item.result === 'SUCCESS').length,
    failed: cases.filter((item) => item.result === 'FAILURE').length,
    skipped: cases.filter((item) => item.result === 'SKIPPED').length,
    cases,
  };
}

const counter = (value) => {
  if (!/^\d+$/.test(value)) throw new Error(`Invalid coverage counter: ${value}`);
  const result = Number(value);
  if (!Number.isSafeInteger(result)) throw new Error('Invalid coverage counter range');
  return result;
};
const totals = (values) => ({ hit: values.filter((value) => value > 0).length, total: values.length });

export function parseLcov(text) {
  const files = [];
  let current;
  for (const line of text.split(/\r?\n/)) {
    if (line.startsWith('SF:')) {
      if (current) throw new Error('Unclosed coverage record');
      const file = line.slice(3).replaceAll('\\', '/');
      if (files.some((item) => item.path === file)) throw new Error(`Duplicate coverage file: ${file}`);
      current = { path: file, lineHits: {}, branchHits: {} };
    } else if (line.startsWith('DA:') || line.startsWith('BRDA:')) {
      if (!current) throw new Error('Invalid coverage without file');
      const branch = line.startsWith('BRDA:');
      const parts = line.slice(branch ? 5 : 3).split(',');
      const target = branch ? current.branchHits : current.lineHits;
      const key = branch ? parts.slice(0, 3).join(',') : parts[0];
      counter(parts[0]);
      if (Object.hasOwn(target, key)) throw new Error(`Duplicate coverage record: ${key}`);
      target[key] = branch && parts[3] === '-' ? 0 : counter(parts[branch ? 3 : 1]);
    } else if (line === 'end_of_record') {
      if (!current) throw new Error('Invalid coverage end');
      files.push({ ...current, lines: totals(Object.values(current.lineHits)), branches: totals(Object.values(current.branchHits)) });
      current = undefined;
    }
  }
  if (current) throw new Error('Unclosed coverage record');
  return { files, lines: totals(files.flatMap((file) => Object.values(file.lineHits))), branches: totals(files.flatMap((file) => Object.values(file.branchHits))) };
}

// Source inventory prevents a never-loaded business file disappearing from the denominator.
export function validateCoverage(report, requiredFiles, floors = { line: 85, branch: 75 }) {
  if (!report?.lines.total || !requiredFiles.length) return false;
  const passes = (count, floor) => count.total === 0 || count.hit * 100 / count.total >= floor;
  return requiredFiles.every((required) => {
    const file = report.files.find((item) => item.path === required);
    return file && file.lines.total > 0 && passes(file.lines, floors.line) && passes(file.branches, floors.branch);
  });
}

// These files also have independent source-level constant-only guards.
const nonExecutableResources = new Map([
  ['tv_core', ['resources/legacy_timeline_text.dart']],
  ['tv_playback', ['resources/playback_text.dart']],
]);

// Cross-check one package's LCOV against its complete raw VM line/branch data.
export function validateRawCoverage(raw, report, packageName = 'tv_core') {
  if (typeof packageName !== 'string' || !/^[a-z][a-z0-9_]*$/.test(packageName) ||
      !Array.isArray(raw?.coverage) || !Array.isArray(report?.files) || !report.files.length ||
      new Set(report.files.map(file => file.path)).size !== report.files.length) return false;
  const prefix = `package:${packageName}/`;
  const merged = new Map();
  for (const record of raw.coverage) {
    if (typeof record?.source !== 'string') return false;
    if (!record.source.startsWith(prefix)) continue;
    const relative = record.source.slice(prefix.length);
    if (relative.includes('\\') || relative.split('/').some(part => !part || part === '.' || part === '..')) return false;
    if (!relative.startsWith('src/')) {
      const approved = relative === `${packageName}.dart` ||
        (nonExecutableResources.get(packageName) ?? []).includes(relative);
      // Zero hits are still executable points; only genuinely empty evidence
      // may be excluded. Never blanket-exclude a resources directory.
      if (!approved || !Array.isArray(record.hits) || record.hits.length !== 0 ||
          !Array.isArray(record.branchHits) || record.branchHits.length !== 0 ||
          (record.funcHits !== undefined && (!Array.isArray(record.funcHits) || record.funcHits.length !== 0))) return false;
      continue;
    }
    if (!relative.endsWith('.dart')) return false;
    const file = `lib/${relative}`;
    const target = merged.get(file) ?? { lineHits: {}, branchHits: {} };
    for (const [input, output] of [['hits', 'lineHits'], ['branchHits', 'branchHits']]) {
      const values = record[input];
      if (!Array.isArray(values) || values.length % 2 !== 0) return false;
      for (let i = 0; i < values.length; i += 2) {
        if (!Number.isSafeInteger(values[i]) || values[i] <= 0 || !Number.isSafeInteger(values[i + 1]) || values[i + 1] < 0) return false;
        const key = input === 'hits' ? String(values[i]) : `${values[i]},0,0`;
        const sum = (target[output][key] ?? 0) + values[i + 1];
        if (!Number.isSafeInteger(sum)) return false;
        target[output][key] = sum;
      }
    }
    merged.set(file, target);
  }
  const equal = (left, right) => Object.keys(left).length === Object.keys(right).length &&
    Object.entries(left).every(([key, value]) => right[key] === value);
  return merged.size === report.files.length && report.files.every((file) => {
    const source = merged.get(file.path);
    return source && equal(source.lineHits, file.lineHits) && equal(source.branchHits, file.branchHits);
  });
}
