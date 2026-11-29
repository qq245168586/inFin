import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';

const output = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(output, '../../..');
const core = path.join(root, 'packages/tv_core');
const dart = process.env.DART || '/Users/chenruixin/flutter/bin/dart';
const flutter = process.env.FLUTTER_BIN || '/Users/chenruixin/flutter/bin/flutter';
const areas = ['playback', 'sync', 'http', 'presentation'];
const paths = [...areas.map(a=>`lib/src/${a}`), ...areas.map(a=>`test/${a}`)];
const steps = [
  {name:'define-lint', executable:process.execPath, args:['tools/define/lint.mjs'], cwd:root},
  {name:'analyze', executable:dart, args:['analyze','--fatal-infos', ...paths], cwd:core},
  {name:'root-flutter-analyze', executable:flutter, args:['analyze','--no-pub'], cwd:root},
  {name:'coverage', executable:dart, args:['run','coverage:test_with_coverage','--branch-coverage','--out',path.join(output,'coverage'),'--','--reporter=expanded',...areas.map(a=>`test/${a}`)], cwd:core},
];
const results = [];
for (const step of steps) {
  const result = spawnSync(step.executable, step.args, {cwd:step.cwd, encoding:'utf8', maxBuffer:20*1024*1024});
  fs.writeFileSync(path.join(output, `${step.name}.log`), (result.stdout||'')+(result.stderr||''));
  results.push({...step, exitCode:result.status, error:result.error?.message});
  console.log(`${step.name}: ${result.status}`);
}
const records = fs.readFileSync(path.join(output,'coverage/lcov.info'),'utf8').split('end_of_record');
const coverage = records.flatMap(record=> {
  const lines = record.trim().split('\n');
  const file = lines.find(l=>l.startsWith('SF:'))?.slice(3);
  if (!file || !areas.some(a=>file.startsWith(path.join(core, 'lib/src', a)+'/'))) return [];
  const lineHits = lines.filter(l=>l.startsWith('DA:')).map(l=>Number(l.split(',')[1]));
  const branchHits = lines.filter(l=>l.startsWith('BRDA:')).map(l=>Number(l.split(',')[3]));
  const linePercent = 100*lineHits.filter(n=>n>0).length/lineHits.length;
  const branchPercent = branchHits.length ? 100*branchHits.filter(n=>n>0).length/branchHits.length : 100;
  const critical = file.includes('/sync/policy/');
  return [{file:path.relative(root,file), lines:{hit:lineHits.filter(n=>n>0).length,total:lineHits.length,percent:linePercent}, branches:{hit:branchHits.filter(n=>n>0).length,total:branchHits.length,percent:branchPercent}, passed:linePercent >= (critical?90:85) && branchPercent >= (critical?85:75)}];
});
function files(dir) { return fs.readdirSync(dir,{withFileTypes:true}).flatMap(e=>e.isDirectory()?files(path.join(dir,e.name)):[path.join(dir,e.name)]); }
const sources = areas.flatMap(a=>files(path.join(core,'lib/src',a))).filter(f=>f.endsWith('.dart'));
const missing = sources.map(f=>path.relative(root,f)).filter(f=>!coverage.some(c=>c.file===f));
const forbidden = sources.filter(f=>/dart:io|package:flutter|\.java/.test(fs.readFileSync(f,'utf8'))).map(f=>path.relative(root,f));
const summary = {generatedAt:new Date().toISOString(), results, coverage, missing, forbidden, businessExclusions:[], snapshot:sources.map(file=>({file:path.relative(root,file),sha256:crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex')})), passed:results.every(r=>r.exitCode===0)&&coverage.every(c=>c.passed)&&!missing.length&&!forbidden.length};
fs.writeFileSync(path.join(output,'verification.json'),JSON.stringify(summary,null,2)+'\n');
console.log(JSON.stringify({passed:summary.passed,files:coverage.length,missing,forbidden}));
process.exitCode = summary.passed ? 0 : 1;
