# Public Import And Compatibility

## Scope And Provenance

Imported from independent Flutter repository commit
`f3af5f1c9ece7d41a983a0ccf6f272cd2b23bd5a`, using committed Git objects only.
The public monorepo owns this directory; it is not a submodule. No original
Git metadata/history, untracked application files, private configuration,
device credentials or signing material is imported.

497 committed files were selected; 696 old logs, coverage/build reports and
other generated artifacts were excluded. Required independent fixtures,
catalogs and baseline case metadata remain. The bundled Gradle wrapper JAR
is a pinned build bootstrap input, not an application build artifact.
Historical reports referenced elsewhere are not new verification evidence.
Documented live device/venue identifiers are redacted in this public copy.

The eight reviewed compatibility differences comprise five hand-maintained
files and three generated outputs. Generated Dart and protocol documents are
produced exclusively by `node tools/define/generate.mjs` from
`contracts/tv_define.yaml`; they are not copied or manually edited.

## Requirements And Case Mapping

| Requirement | Feature | Independent Regression | Expected Boundary |
| --- | --- | --- | --- |
| Read the server's `data.packages` envelope and retain legacy list support | FEAT-TV-UPDATE, FEAT-TV-HTTP | APP-CONTROLLER-049; existing APP-CONTROLLER-027 | Package ID/version reach ready UI; legacy, empty and error states retain their existing tests. |
| Show a course plan before a playback session exists | FEAT-TV-MQTT, FEAT-TV-PLAN | INF-MQTT-PLAN-IDLE; existing INF-MQTT-13 | Empty session ID is allowed only for display; malformed plan, wrong namespace and sessionless terminate are rejected. |

These regressions do not increase the historical 38/131 paired legacy count.
Display-only commands do not become playback authority. No production protocol,
runtime session ownership, signing policy or deployment is changed.

## TDD And Verification

1. Imported only the two new regression tests before implementation.
2. MQTT behavioral Red: display-only plan decoded to null instead of the
   expected message type.
3. Flutter's initial loopback-denied launch was an environment setup failure,
   not behavioral Red. With local test sockets enabled, APP-CONTROLLER-049
   failed with `LoadPhase.error` instead of `LoadPhase.ready`.
4. Applied the YAML/controller/MQTT deltas and regenerated contracts.
5. Focused Green: MQTT boundary tests 8/8; application controller tests 52/52.
   No further behavioral refactor was needed. The final full gate ran after
   generation; local logs live under ignored `outputs/public-integration/`.

The existing Flutter 3.29.2 / Dart 3.7.2, Android SDK and JDK 17 are used without
upgrades. Runtime/cache copies, temporary HOME and test directories stay under
ignored `.runtime/`, inside this application's write boundary. Dependencies
are resolved offline with existing lockfiles. The dependency-free contracts
package initially lacked a committed lockfile; its first offline resolution
creates one before subsequent locked verification.

### Final Measured Gate

On 2026-11-29, `node scripts/verify.mjs --layer=all` exited 0 with all 20/20
required checks passing. This is one final full-layer run, not a combination
of partial successful runs. Report directory:
`outputs/test-results/2026-11-29T10-36-15.563Z/`.

| Scope | Passing Tests | Line Coverage | Branch Coverage |
| --- | --- | --- | --- |
| Pure Dart core | 90/90 | 100.00% | 100.00% |
| Runtime | 59/59 | 100.00% | 97.30% |
| Playback | 33/33 | 99.77% | 98.54% |
| Infrastructure | 62/62 | 99.22% | 94.43% |
| Android native unit tests | 26/26 | Not collected by this gate | Not collected by this gate |
| Flutter/application/bridge/widgets | 224/224 | Application scope 93.49% | Not collected |

Android debug assembly/lint, all analyzers, contract/Pigeon/mapping drift,
literal lint, tooling/acceptance tests and AOT linkage also passed. Android's
first isolated build took 162 seconds. Existing Robolectric runtime artifacts
were copied read-only from the configured local Maven cache into `.runtime/`;
no dependency or SDK was upgraded. The debug APK was not installed.
Paired historical cases remain 38/131; paired device smoke is `not-run`.
Only this result documentation changed after the final gate.

### Public Candidate Audit

The final Git candidate inventory contains 499 files, including this record
and the dependency-free contracts lockfile. It excludes runtime/cache/build
directories, local SDK properties, private configuration and signing files.
The original source repository remained clean.

A redacted Gitleaks scan of imported committed text returned three
`generic-api-key` candidates: two in
`docs/infrastructure-implementation/run.json` and one in
`tests/define/dart-migration.test.mjs`. Each was checked as a source/baseline
SHA-256 digest, not a credential. No blanket suppression was added and the
scanner's finding exit code is not represented as a zero-finding scan.
This is a current-source check, not a full historical-secret audit.

## Remaining Limits

Device installs, production/broker requests, signing, release builds, target
hardware performance and full historical secret auditing are not performed.
The nested `.github/workflows/verify.yml` is retained reference configuration;
GitHub does not execute workflows nested under `apps/`. Root CI integration
belongs to the coordinating agent and must set this app's working directory.
The independent-repository pre-commit hook is not installed in the monorepo.
