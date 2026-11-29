export function caseProgress(manifest, mappings, baseline, candidate) {
  const unique = (items, key) => {
    const index = new Map();
    for (const item of items ?? []) {
      const id = key(item);
      if (index.has(id)) throw new Error(`Duplicate execution identity: ${id}`);
      index.set(id, item);
    }
    return index;
  };
  const catalog = unique(manifest.cases, (item) => item.id);
  const mapped = unique(mappings?.cases, (item) => item.legacyId);
  unique(mappings?.cases, (item) => item.baselineTest);
  unique(mappings?.cases, (item) => item.candidateTest);
  const previous = unique(baseline?.cases, (item) => item.legacyId);
  const current = unique(candidate?.cases, (item) => item.name);
  for (const id of mapped.keys()) if (!catalog.has(id)) throw new Error(`Unknown case ID: ${id}`);
  const rows = manifest.cases.map((item) => {
    const mapping = mapped.get(item.id);
    const oldRun = previous.get(item.id);
    const newRun = mapping && current.get(mapping.candidateTest);
    const prior = mapping && oldRun?.baselineTest === mapping.baselineTest
      ? oldRun.result : 'not-run';
    const next = newRun ? ({ SUCCESS: 'passed', FAILURE: 'failed', SKIPPED: 'skipped' })[newRun.result] ?? 'unknown' : 'not-run';
    return { id: item.id, group: item.group, baseline: prior, candidate: next, smoke: 'not-run' };
  });
  return {
    total: rows.length,
    pairedUnitPassed: rows.filter((row) => row.baseline === 'passed' && row.candidate === 'passed').length,
    rows,
  };
}
