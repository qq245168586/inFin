import fs from "node:fs";
import path from "node:path";

const reportDir = process.argv[2];
const mode = process.argv[3] || "test";

if (!reportDir) {
  throw new Error("Usage: node tools/generate-test-report.mjs <report-dir> [mode]");
}

const statusPath = path.join(reportDir, "status.tsv");
const rows = fs.existsSync(statusPath)
  ? fs
      .readFileSync(statusPath, "utf8")
      .trim()
      .split("\n")
      .filter(Boolean)
      .map((line) => {
        const [name, status, logFile] = line.split("\t");
        return { name, status, logFile };
      })
  : [];

const workspaceRoot = path.resolve(reportDir, "../../..");

const coverageHints = rows.map((row) => {
  const log = fs.existsSync(row.logFile) ? fs.readFileSync(row.logFile, "utf8") : "";
  if (row.name === "tv-flutter") {
    const flutter = readFlutterSummary(log, workspaceRoot);
    return {
      ...row,
      status: row.status === "PASS" ? flutter.status : row.status,
      coverageLine: readApplicationCoverage(log),
      testLine: flutter.testLine
    };
  }
  const coverageLine = row.name === "tv-android" ? readJacocoCoverage(workspaceRoot) : readNodeCoverage(log);
  const testLine = row.name === "tv-android" ? readJUnitSummary(workspaceRoot)
    : row.name === "coach-ios" ? readIosTestSummary(log) : readNodeTestSummary(log);
  return { ...row, coverageLine, testLine };
});

const passCount = coverageHints.filter((row) => row.status === "PASS").length;
const suitePassRate = rows.length === 0 ? 0 : Math.round((passCount / rows.length) * 100);
const generatedAt = new Date().toISOString();

const lines = [
  "# Infini Test Report",
  "",
  `- Generated at: ${generatedAt}`,
  `- Mode: ${mode}`,
  `- Suites passed: ${passCount}/${rows.length}`,
  `- Executed suite pass rate: ${suitePassRate}%`,
  "- This is the pass rate of recorded suite executions, not functional coverage or feature completion.",
  "",
  "## Suite Results",
  "",
  "| Suite | Status | Coverage signal | Test signal | Log |",
  "| --- | --- | --- | --- | --- |",
  ...coverageHints.map((row) => {
    const logName = path.basename(row.logFile || "");
    const coverage = row.coverageLine || "See log";
    const test = row.testLine || "See log";
    return `| ${row.name} | ${row.status} | ${escapeCell(coverage)} | ${escapeCell(test)} | ${logName} |`;
  }),
  "",
  "## Coverage Scope",
  "",
  "- Unit tests intentionally target business logic, data transforms, validation, scheduling, playback planning, and fallback behavior.",
  "- UI component rendering tests are intentionally out of scope for this pass.",
  "- TV Android JaCoCo reports only business-testable packages; Activity/View/lifecycle/media UI code is excluded from the denominator.",
  "- Flutter checks, paired unit cases, application line coverage, and hardware acceptance are separate signals; passing checks do not certify device acceptance.",
  "- A missing or invalid Flutter manifest is INCOMPLETE and is not counted as a passing suite.",
  "- Reports are generated from each app's native test output; detailed logs live beside this file.",
  "",
];

fs.writeFileSync(path.join(reportDir, "test-report.md"), lines.join("\n"));

function escapeCell(value) {
  return String(value).replaceAll("|", "\\|");
}

function readFlutterSummary(log, root) {
  const unavailable = (reason) => ({
    status: "INCOMPLETE",
    testLine: `Flutter manifest ${reason}; checks unverified; paired units unavailable; hardware unknown`
  });
  const reportLine = log.split("\n").reverse().map((line) => line.trim())
    .find((line) => /^Report:\s+.+index\.html$/.test(line));
  if (!reportLine) return unavailable("unavailable");
  const reportPath = reportLine.replace(/^Report:\s+/, "");
  const indexPath = path.resolve(root, "apps/infini-tv-flutter", reportPath);
  const manifestPath = path.join(path.dirname(indexPath), "manifest.json");
  if (!fs.existsSync(manifestPath)) return unavailable("unavailable");

  let manifest;
  try {
    manifest = JSON.parse(fs.readFileSync(manifestPath, "utf8"));
  } catch {
    return unavailable("invalid");
  }
  if (!manifest || typeof manifest.passed !== "boolean"
    || !Number.isSafeInteger(manifest.passedChecks) || manifest.passedChecks < 0
    || !Number.isSafeInteger(manifest.requiredChecks) || manifest.requiredChecks <= 0
    || manifest.passedChecks > manifest.requiredChecks) return unavailable("invalid");

  const progress = manifest.caseProgress;
  const paired = Number.isSafeInteger(progress?.pairedUnitPassed) && progress.pairedUnitPassed >= 0
    && Number.isSafeInteger(progress?.total) && progress.total >= progress.pairedUnitPassed
    ? `${progress.pairedUnitPassed}/${progress.total}` : "unavailable";
  const hardware = typeof manifest.hardwareAcceptance === "string" && manifest.hardwareAcceptance.trim()
    ? manifest.hardwareAcceptance.trim() : "unknown";
  return {
    status: manifest.passed && manifest.passedChecks === manifest.requiredChecks ? "PASS" : "FAIL",
    testLine: `${manifest.passedChecks}/${manifest.requiredChecks} checks passed; paired units ${paired}; hardware ${hardware}`
  };
}

function readApplicationCoverage(log) {
  const match = [...log.matchAll(/^\s*Application lines\s+([\d.]+)%;.*$/gm)].at(-1);
  return match ? `Application lines ${match[1]}%` : "See log";
}

function readIosTestSummary(log) {
  const match = [...log.matchAll(/Executed\s+(\d+)\s+tests?,\s+with\s+(\d+)\s+failures?\b/g)].at(-1);
  if (!match) return "See log";
  const total = Number(match[1]);
  const failed = Number(match[2]);
  return `${total - failed}/${total} passed, ${failed} failed`;
}

function readNodeCoverage(log) {
  const allFilesLine = log
    .split("\n")
    .find((line) => /^\s*(all files|All files)\s+\|/.test(line));
  if (!allFilesLine) return "See log";

  const match = allFilesLine.match(
    /(?:all files|All files)\s+\|\s*([\d.]+)\s*\|\s*([\d.]+)\s*\|\s*([\d.]+)(?:\s*\|\s*([\d.]+))?/
  );
  if (!match) return allFilesLine.trim();

  const lineCoverage = match[4] || match[1];
  return `line ${lineCoverage}%, branch ${match[2]}%, funcs ${match[3]}%`;
}

function readNodeTestSummary(log) {
  const vitestMatch = log.match(/Tests\s+(?:(\d+)\s+failed\s+\|\s+)?(\d+)\s+passed\s+\((\d+)\)/);
  if (vitestMatch) {
    const fail = Number(vitestMatch[1] || 0);
    const pass = Number(vitestMatch[2] || 0);
    const total = Number(vitestMatch[3] || pass + fail);
    return `${pass}/${total} passed, ${fail} failed`;
  }

  const tests = readMetric(log, /ℹ tests\s+(\d+)/);
  const pass = readMetric(log, /ℹ pass\s+(\d+)/);
  const fail = readMetric(log, /ℹ fail\s+(\d+)/);
  if (tests || pass || fail) {
    return `${pass || 0}/${tests || 0} passed, ${fail || 0} failed`;
  }
  return (
    log
      .split("\n")
      .reverse()
      .find((line) => /tests? passed|passing|failed|duration/i.test(line)) || "See log"
  ).trim();
}

function readMetric(log, regex) {
  const match = log.match(regex);
  return match ? Number(match[1]) : 0;
}

function readJUnitSummary(root) {
  const dir = path.join(root, "apps/tv-android/app/build/test-results/testDebugUnitTest");
  if (!fs.existsSync(dir)) return "See log";
  const files = fs.readdirSync(dir).filter((file) => file.endsWith(".xml"));
  let tests = 0;
  let failures = 0;
  let errors = 0;
  let skipped = 0;
  for (const file of files) {
    const xml = fs.readFileSync(path.join(dir, file), "utf8");
    tests += Number(xml.match(/tests="(\d+)"/)?.[1] || 0);
    failures += Number(xml.match(/failures="(\d+)"/)?.[1] || 0);
    errors += Number(xml.match(/errors="(\d+)"/)?.[1] || 0);
    skipped += Number(xml.match(/skipped="(\d+)"/)?.[1] || 0);
  }
  return `${tests - failures - errors}/${tests} passed, ${failures + errors} failed, ${skipped} skipped`;
}

function readJacocoCoverage(root) {
  const xmlPath = path.join(
    root,
    "apps/tv-android/app/build/reports/jacoco/jacocoDebugUnitTestReport/jacocoDebugUnitTestReport.xml"
  );
  if (!fs.existsSync(xmlPath)) return "See JaCoCo report";
  const xml = fs.readFileSync(xmlPath, "utf8");
  const counters = [...xml.matchAll(/<counter type="(LINE|BRANCH|METHOD)" missed="(\d+)" covered="(\d+)"\/>/g)];
  const lastByType = new Map();
  for (const match of counters) {
    lastByType.set(match[1], { missed: Number(match[2]), covered: Number(match[3]) });
  }
  const line = percent(lastByType.get("LINE"));
  const branch = percent(lastByType.get("BRANCH"));
  const method = percent(lastByType.get("METHOD"));
  return `line ${line}%, branch ${branch}%, methods ${method}%`;
}

function percent(counter) {
  if (!counter) return "0.00";
  const total = counter.missed + counter.covered;
  return total > 0 ? ((counter.covered / total) * 100).toFixed(2) : "100.00";
}
