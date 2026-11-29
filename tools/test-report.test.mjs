import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";

const generator = fileURLToPath(new URL("./generate-test-report.mjs", import.meta.url));

function fixture(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "infini-test-report-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const reportDir = path.join(root, "outputs/test-results/run");
  fs.mkdirSync(reportDir, { recursive: true });
  const rows = [];
  return {
    manifest(name, data) {
      const dir = path.join(root, "apps/infini-tv-flutter/outputs/test-results", name);
      fs.mkdirSync(dir, { recursive: true });
      if (data !== undefined) fs.writeFileSync(path.join(dir, "manifest.json"), typeof data === "string" ? data : JSON.stringify(data));
      return path.join(dir, "index.html");
    },
    suite(name, log, status = "PASS") {
      const logFile = path.join(reportDir, `${name}.log`);
      fs.writeFileSync(logFile, log);
      rows.push(`${name}\t${status}\t${logFile}`);
    },
    generate() {
      fs.writeFileSync(path.join(reportDir, "status.tsv"), rows.join("\n"));
      const result = spawnSync(process.execPath, [generator, reportDir, "coverage"], {
        cwd: root, encoding: "utf8", env: {}, timeout: 5000
      });
      assert.equal(result.error, undefined);
      assert.equal(result.status, 0, result.stderr);
      return fs.readFileSync(path.join(reportDir, "test-report.md"), "utf8");
    }
  };
}

const flutterManifest = {
  passed: true, passedChecks: 20, requiredChecks: 20,
  caseProgress: { total: 131, pairedUnitPassed: 38, pairedSmoke: "not-run" },
  hardwareAcceptance: "not-run"
};
const nodeSummary = "ℹ tests 17\nℹ pass 17\nℹ fail 0\n";

test("Flutter reads the last report manifest, not the first nested Node summary", t => {
  const f = fixture(t);
  const older = f.manifest("old", { ...flutterManifest, passedChecks: 3, requiredChecks: 3 });
  const latest = f.manifest("latest with spaces", flutterManifest);
  f.suite("tv-flutter", `${nodeSummary}Report: ${older}\nApplication lines 10.00%; old.html\n`
    + `All files | 100 | 100 | 100 | 100 |\nApplication lines 83.27%; application.html\nReport: ${latest}\n`);
  const report = f.generate();
  assert.match(report, /20\/20 checks passed; paired units 38\/131; hardware not-run/);
  assert.match(report, /Application lines 83\.27%/);
  assert.doesNotMatch(report, /17\/17|3\/3|line 100%|Application lines 10\.00%/);
  assert.match(report, /Executed suite pass rate: 100%/);
  assert.match(report, /not functional coverage or feature completion/i);
  assert.doesNotMatch(report, /Test completion:/);
});

for (const [name, data] of [["missing", undefined], ["malformed", "{broken"], ["invalid counts", { ...flutterManifest, passedChecks: 21 }]]) {
  test(`Flutter ${name} manifest cannot imply a passing full suite`, t => {
    const f = fixture(t);
    const old = f.manifest("old", flutterManifest);
    const latest = f.manifest("latest", data);
    f.suite("tv-flutter", `${nodeSummary}Report: ${old}\nReport: ${latest}\n`);
    const report = f.generate();
    assert.match(report, /\| tv-flutter \| INCOMPLETE \|/);
    assert.match(report, /manifest (?:unavailable|invalid).*checks unverified/i);
    assert.match(report, /Suites passed: 0\/1/);
    assert.match(report, /Executed suite pass rate: 0%/);
    assert.doesNotMatch(report, /17\/17|20\/20/);
  });
}

test("Flutter without a report path does not use nested Node metrics or coverage", t => {
  const f = fixture(t);
  f.suite("tv-flutter", `${nodeSummary}All files | 100 | 100 | 100 | 100 |\n`);
  const report = f.generate();
  assert.match(report, /\| tv-flutter \| INCOMPLETE \| See log \|/);
  assert.match(report, /checks unverified/);
  assert.doesNotMatch(report, /17\/17|line 100%/);
});

test("Flutter failed manifest retains real counts and is not promoted by process PASS", t => {
  const f = fixture(t);
  const latest = f.manifest("failed", { ...flutterManifest, passed: false, passedChecks: 19 });
  f.suite("tv-flutter", `${nodeSummary}Report: ${latest}\n`);
  const report = f.generate();
  assert.match(report, /\| tv-flutter \| FAIL \|/);
  assert.match(report, /19\/20 checks passed; paired units 38\/131; hardware not-run/);
  assert.match(report, /Suites passed: 0\/1/);
});

test("a passing Flutter manifest cannot override a failing process status", t => {
  const f = fixture(t);
  f.suite("tv-flutter", `Report: ${f.manifest("latest", flutterManifest)}\n`, "FAIL");
  assert.match(f.generate(), /\| tv-flutter \| FAIL \|/);
});

test("iOS uses the last Executed aggregate rather than a sub-suite or timing footer", t => {
  const f = fixture(t);
  f.suite("coach-ios", "Executed 3 tests, with 0 failures (0 unexpected) in 0.1 seconds\n"
    + "Executed 42 tests, with 0 failures (0 unexpected) in 1.2 seconds\n** TEST SUCCEEDED **\n");
  const report = f.generate();
  assert.match(report, /\| coach-ios \| PASS \| See log \| 42\/42 passed, 0 failed \|/);
  assert.doesNotMatch(report, /3\/3 passed/);
});

test("iOS reports final failures instead of an earlier passing aggregate", t => {
  const f = fixture(t);
  f.suite("coach-ios", "Executed 2 tests, with 0 failures\nExecuted 9 tests, with 2 failures (1 unexpected)\n", "FAIL");
  assert.match(f.generate(), /7\/9 passed, 2 failed/);
});

test("native Node coverage and executed suite denominator remain unchanged", t => {
  const f = fixture(t);
  f.suite("server", "Tests 12 passed (12)\nAll files | 91 | 72 | 81 | 88 |\n");
  f.suite("coach-ios", "Executed 4 tests, with 1 failure\n", "FAIL");
  const report = f.generate();
  assert.match(report, /line 88%, branch 72%, funcs 81%/);
  assert.match(report, /12\/12 passed, 0 failed/);
  assert.match(report, /3\/4 passed, 1 failed/);
  assert.match(report, /Suites passed: 1\/2/);
  assert.match(report, /Executed suite pass rate: 50%/);
});
