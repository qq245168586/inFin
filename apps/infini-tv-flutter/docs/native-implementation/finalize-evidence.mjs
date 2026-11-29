import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '../..');
const read = file => fs.readFileSync(file, 'utf8');
const json = file => JSON.parse(read(file));
const hash = file => crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
const artifact = file => ({path: file, sha256: hash(file)});
const save = (name, value) => fs.writeFileSync(path.join(here, name), JSON.stringify(value, null, 2) + '\n');
const check = (condition, message) => { if (!condition) throw new Error(message); };
const phaseFile = phase => path.join(here, 'evidence', phase, 'run.json');
const phases = Object.fromEntries(['baseline', 'red', 'green', 'boundary-green', 'refactor', 'refactor-2'].map(p => [p, json(phaseFile(p))]));
const final = phases['refactor-2'];
check(final.exitCode === 0 && final.summary.total === 65 && final.summary.passed === 65 && final.summary.skipped === 0, 'Final test run is not 65/65');
for (const source of [...final.sources, ...final.generated, ...phases.baseline.sources]) check(hash(source.path) === source.sha256, `Source changed since run: ${source.path}`);
const log = path.join(here, 'evidence/refactor-2/gradle.log');
check(/^> Task :tv-core:jacocoTestCoverageVerification\s*$/m.test(read(log)), 'Coverage task did not execute');
const manifestPath = path.join(root, 'docs/testing/manifest.json');
const manifest = json(manifestPath);
check(manifest.cases.length === 131, 'Frozen catalog count changed');
const catalog = new Map(manifest.cases.map(c => [c.id, c]));
const featureIds = new Set(manifest.features.map(f => f.id));
const byEntry = phase => new Map(phases[phase].summary.cases.map(c => [`${c.className}#${c.methodName}`, c]));
const finalCases = byEntry('refactor-2');
const original = json(path.join(here, 'legacy-test-map.json')).cases;
const sourceFor = entry => path.join(root, 'native/tv-core/src/test/java', entry.split('#')[0].replaceAll('.', '/') + '.java');
const caseResult = (phase, entry) => {
  const c = byEntry(phase).get(entry);
  check(c, `Missing executed case: ${phase} ${entry}`);
  return {...c, report: phases[phase].report, run: artifact(phaseFile(phase))};
};
const cases = original.map(c => {
  const baseline = phases.baseline.cases.find(b => b.legacyId === c.legacyId);
  check(baseline?.result === 'passed' && baseline.baselineTest === c.baselineTest, `Missing baseline: ${c.legacyId}`);
  const source = read(sourceFor(c.candidateTest));
  const annotated = [...source.matchAll(/@LegacyCase\("([^"]+)"\)\s+@Test\s+public void (\w+)/g)];
  check(annotated.some(m => m[1] === c.legacyId && m[2] === c.candidateTest.split('#')[1]), `Annotation mismatch: ${c.legacyId}`);
  check(catalog.has(c.legacyId), `Unknown frozen legacy ID: ${c.legacyId}`);
  return {legacyId:c.legacyId, baselineTest:c.baselineTest, candidateTest:c.candidateTest,
    sourcePath:c.sourcePath, sourceSha256:c.sourceSha256, featureId:catalog.get(c.legacyId).featureId,
    classification:'legacy-method-paired-characterization', featureComplete:false,
    baseline:{result:baseline.result, report:baseline.report, run:artifact(phaseFile('baseline')),
      observation:'Original JUnitCore class run: every enumerated method passed; no per-method duration was captured.'},
    red:caseResult('red',c.candidateTest), green:caseResult('green',c.candidateTest),
    candidate:caseResult('refactor-2',c.candidateTest), candidateSource:artifact(sourceFor(c.candidateTest))};
});
check(cases.length === 38 && new Set(cases.map(c=>c.legacyId)).size === 38, 'Expected 38 unique legacy mappings');

// Associations do not execute or complete the linked frozen catalog cases.
const relations = {
  G1_MODEL_001: ['FEAT-TV-TIMELINE', ['COURSE-06']],
  G1_MODEL_002: ['FEAT-TV-TIMELINE', ['LEG-TIMELINE-003','LEG-TIMELINE-004','COURSE-04']],
  G1_MODEL_003: ['FEAT-TV-SCHEDULE', []],
  G1_SCREEN_001: ['FEAT-TV-SCREEN', ['LEG-SCREEN-001','LEG-SCREEN-002']],
  G1_HTTP_001: ['FEAT-TV-HTTP', ['LEG-FALLBACK-002','LEG-FALLBACK-004']],
  G1_HTTP_002: ['FEAT-TV-HTTP', ['LEG-FALLBACK-003']],
  G1_LAYOUT_001: ['FEAT-TV-LAYOUT', ['LEG-LAYOUT-001','LEG-LAYOUT-002','COURSE-02']],
  G1_LAYOUT_002: ['FEAT-TV-LAYOUT', ['LEG-LAYOUT-004','COURSE-02']],
  G1_LAYOUT_003: ['FEAT-TV-LAYOUT', ['LEG-LAYOUT-003','LEG-LAYOUT-005','COURSE-02']],
  G1_REDUCER_001: ['FEAT-TV-SESSION', ['LEG-REDUCER-001','LEG-REDUCER-002','LEG-REDUCER-003']],
  G1_HEADERS_001: ['FEAT-TV-CACHE', ['LEG-MEDIAHEADERS-001','LEG-MEDIAHEADERS-002']],
  G1_RETRY_001: ['FEAT-TV-CACHE', ['LEG-RETRY-001','LEG-RETRY-002','CACHE-05']],
  G1_CACHE_001: ['FEAT-TV-PLAYER', ['LEG-LOCALVIDEO-001','LEG-LOCALVIDEO-002','CACHE-02']],
  G1_CACHE_002: ['FEAT-TV-SCREEN', ['LEG-MEDIAPOLICY-001','LEG-MEDIAPOLICY-002','COURSE-01']],
  G1_TIMELINE_001: ['FEAT-TV-PROGRESS', ['LEG-PROGRESS-002','LEG-PROGRESS-004']],
  G1_TIMELINE_002: ['FEAT-TV-PROGRESS', ['LEG-PROGRESS-001','LEG-PROGRESS-004','COURSE-06']],
  G1_TIMELINE_003: ['FEAT-TV-PROGRESS', ['LEG-PROGRESS-005','LEG-PROGRESS-006','LEG-PROGRESS-007','COURSE-03']],
  G1_TIMELINE_004: ['FEAT-TV-PROGRESS', ['LEG-PROGRESS-002','COURSE-06']],
  G1_TIMELINE_005: ['FEAT-TV-PROGRESS', ['LEG-PROGRESS-001','COURSE-01']],
  G1_TIMELINE_006: ['FEAT-TV-PROGRESS', ['LEG-PROGRESS-001','LEG-SCREEN-001']],
  G1_TIMELINE_007: ['FEAT-TV-PROGRESS', ['LEG-PROGRESS-002','LEG-PROGRESS-003','COURSE-04']],
  G1_TIMELINE_008: ['FEAT-TV-PROGRESS', ['LEG-SCREEN-002','LEG-PROGRESS-001']],
  G1_TIMELINE_009: ['FEAT-TV-SWITCH', ['LEG-TIMELINE-005','LEG-PROGRESS-007','COURSE-03']],
  G1_TIMELINE_010: ['FEAT-TV-TIMELINE', ['LEG-TIMELINE-003','LEG-TIMELINE-004','COURSE-04']],
  G1_TIMELINE_011: ['FEAT-TV-TIMELINE', ['LEG-TIMELINE-001','COURSE-01']],
  G1_TIMELINE_012: ['FEAT-TV-TIMELINE', ['LEG-TIMELINE-002','COURSE-06']],
  G1_TIMELINE_013: ['FEAT-TV-SWITCH', ['LEG-TIMELINE-005','LEG-TIMELINE-006','COURSE-03']],
};
const boundaries = [...finalCases.entries()].filter(([entry])=>entry.split('#')[1].startsWith('G1_')).map(([entry,c])=>{
  const id = c.methodName.match(/^(G1_[A-Z]+_\d{3})_/)[1];
  const [featureId, related] = relations[id] || [];
  check(featureIds.has(featureId) && related.every(id=>catalog.has(id)), `Invalid catalog association: ${id}`);
  return {id, method:entry, featureId, relatedLegacyIds:related.filter(id=>id.startsWith('LEG-')),
    relatedMainCaseIds:related.filter(id=>!id.startsWith('LEG-')),
    classification:'coverage-characterization', migratedLegacyCase:false, featureComplete:false,
    eligibleForPlaybackEvaluatorApproval:false, baseline:{result:'not-run',reason:'New candidate-only boundary test, not a migrated legacy method'},
    candidate:{...c,report:final.report,run:artifact(phaseFile('refactor-2'))},source:artifact(sourceFor(entry)),
    associationNote:id==='G1_MODEL_003'?'Schedule model normalization has no exact existing legacy/main case; feature-only association, no invented case ID.':'Related scope only; linked catalog cases are not executed or completed by this test.',
    ...(id==='G1_TIMELINE_004'?{knownRisk:'Legacy helper selects most work segments, not longest duration: 99s versus 2x5s selects 10s; this is not a correct-duration specification and cannot approve a real playback evaluator.'}:{})};
}).sort((a,b)=>a.id.localeCompare(b.id));
check(boundaries.length===27 && new Set(boundaries.map(c=>c.id)).size===27, 'Expected 27 unique boundaries');
const xml = path.join(here,'evidence/refactor-2/reports/jacoco/test/jacocoTestReport.xml');
const parsed = spawnSync('python3',['-c',`import json,sys,xml.etree.ElementTree as E
r=E.parse(sys.argv[1]).getroot()
def counters(e):
 return {c.get('type'):{'covered':int(c.get('covered')),'missed':int(c.get('missed'))} for c in e.findall('counter')}
print(json.dumps({'total':counters(r),'packages':[{'name':p.get('name').replace('/','.'),'counters':counters(p)} for p in r.findall('package')]}))`,xml],{encoding:'utf8'});
check(parsed.status===0,parsed.stderr);
const coverage=JSON.parse(parsed.stdout);
for(const p of coverage.packages){
  const critical=p.name.startsWith('com.infini.tv.core.timeline')||p.name==='com.infini.tv.core.sync.policy';
  p.thresholds={LINE:critical?0.90:0.85,BRANCH:critical?0.85:0.75};
  p.pass=true;
  for(const [kind,threshold]of Object.entries(p.thresholds)){
    const c=p.counters[kind]||{covered:0,missed:0};
    c.ratio=c.covered+c.missed?c.covered/(c.covered+c.missed):null;
    p.counters[kind]=c;p.pass&&=c.ratio===null||c.ratio>=threshold;
  }
  check(p.pass,`Coverage below gate: ${p.name}`);
}
const lint=spawnSync(process.execPath,['tools/define/lint.mjs'],{cwd:root,encoding:'utf8'});
save('evidence/source-check.json',{recordedAt:new Date().toISOString(),command:[process.execPath,'tools/define/lint.mjs'],exitCode:lint.status,stdout:lint.stdout,stderr:lint.stderr});
check(lint.status===0,'Define lint failed');
const prohibited=final.sources.filter(s=>s.path.includes('/src/main/')).filter(s=>/import\s+(android\.|io\.flutter\.)|ServerConfig|\/ai infini\//.test(read(s.path)));
check(prohibited.length===0,'Unexpected platform/legacy dependency in core');
save('legacy-test-map.json',{schemaVersion:1,count:38,cases});
save('boundary-test-map.json',{schemaVersion:1,count:27,classification:'coverage-characterization',catalog:artifact(manifestPath),frozenCatalogCount:131,changesCatalog:false,cases:boundaries});
save('run.json',{schemaVersion:1,gate:'Gate1',status:'worker-validation-passed-awaiting-coordinator-nativeverify',recordedAt:new Date().toISOString(),featureComplete:false,
  counts:{legacyPairedPassed:38,legacyMethodsInFrozenCatalog:72,newCoverageCharacterizationPassed:27,totalCandidateTests:65,failed:0,skipped:0,frozenCatalogCases:131},
  finalPhase:'refactor-2',phases:Object.entries(phases).map(([phase,r])=>({phase,run:artifact(phaseFile(phase)),...(r.summary?{total:r.summary.total,passed:r.summary.passed,failed:r.summary.failed,skipped:r.summary.skipped,exitCode:r.exitCode}:{total:r.testCount,passed:r.cases.filter(c=>c.result==='passed').length})})),
  cases,boundaryCases:boundaries,legacyMap:artifact(path.join(here,'legacy-test-map.json')),boundaryMap:artifact(path.join(here,'boundary-test-map.json')),
  coverage:{...coverage,xml:artifact(xml),html:artifact(path.join(here,'evidence/refactor-2/reports/jacoco/test/html/index.html')),verification:{result:'passed',log:artifact(log),command:final.command},excluded:['com/infini/tv/contracts/**'],excludedBusinessClasses:[],modelCarriersIncluded:true},
  dependencies:{production:['JDK 17 language/bytecode target','generated TvDefine','generated ApiDeclarations'],tests:['JUnit 4.13.2','Hamcrest 1.3 (transitive)'],coverage:['JaCoCo 0.8.12'],baseline:phases.baseline.dependencies},
  originalSourcesUnchanged:true,sourceArtifacts:final.sources,generatedArtifacts:final.generated,sourceCheck:artifact(path.join(here,'evidence/source-check.json')),
  risks:[{id:'G1_TIMELINE_004',classification:'legacy-characterization-not-duration-spec',eligibleForPlaybackEvaluatorApproval:false,description:boundaries.find(c=>c.id==='G1_TIMELINE_004').knownRisk},
    {id:'PLANNER-NOT-PRODUCTION',description:'Old Activity does not call TimelinePlanner; production playback evaluator and Activity timeline are not migrated or approved.'},
    {id:'ANDROID-LINT-BOUNDARY',description:'Coordinator app lint does not analyze external pure Java tv-core. Define lint passed; standalone Java static analysis remains separate.'}],
  excludedScope:['Activity','runtime/session implementation','production playback evaluator','bridge','MQTT','diagnostics migration','test manifest/catalog edits'],
  approval:{coordinatorNativeVerify:'pending',nextLayer:'not-started'},baselineBinaryPolicy:'Local .class files retained only; archive logs and hashes, not class files'});
console.log(JSON.stringify({legacyPaired:cases.length,boundaries:boundaries.length,total:final.summary.total,coverage:coverage.total,packages:coverage.packages.map(p=>({name:p.name,pass:p.pass}))},null,2));
