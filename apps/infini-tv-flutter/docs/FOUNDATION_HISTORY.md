# Historical Layer Gates

## Application Integration (Current)

The application implementation now lives in `packages/tv_runtime`, `tv_playback`, `tv_infrastructure`, `lib/application`, `lib/features`, and the typed Android platform adapter. Foundation-only descriptions below are historical. Current evidence is under `docs/application-integration/` and the per-layer implementation directories.

On 2026-11-19 the first Sony G8142 / Android 9 smoke passed five scenarios: Flutter page states, six/eight/ten local-video grids and the information-only horizontal page. Commands covered preview/start/pause/resume, stale revisions, close and return. Evidence: `outputs/device-smoke/2026-11-19T09-37-40.010Z`. Screenshot review identified five-row overflow; follow-up fix/verification is required. Synthetic smoke is not real-venue or target-board performance acceptance. The test runner removes its test installation; a normal APK is installed separately for user testing.

Final full gate, normal APK installation and commits are in progress. No production deployment, database mutation, old-TV replacement or Windows/iOS host certification is claimed. Paired legacy-case completion stays separate from new candidate tests.

## Current Dart revision (2026-11-19)

User approved pure Dart shared business for Android/Windows/future iOS. The first implemented Java business batch has been replaced and its 41 source/test/build files removed, not retained in parallel. Contract generation, commit/CI and coverage now use Dart. Unique application-scoped session/sync/clock authority will be Dart, while native hosts only execute platform capabilities.

Current migration passed independent verification: 90/90 Dart business tests (38 paired legacy + 52 boundary), 576/576 executable lines and 211/211 VM branch coverage points across 18 business files. All 27 prior boundaries remain mapped. Constant-only display resources have separate literal/architecture tests, no fabricated coverage denominator. Dart metrics cannot be compared directly with JaCoCo's counters.

Full gate passed: definitions, catalog/mapping integrity, hardcode checks, tooling safeguards, Dart analysis/test/coverage/AOT, Android scaffold build/lint, Flutter analysis and 2 package linkage tests. Current unique contract count is 16; tooling count 24; catalog checks 10. AOT is local host linkage, not Windows/iOS or performance certification. No commits, installs, pushes or releases.

The historical results below describe the superseded Java batch, not Dart results. Real runtime/transport, actual production playback evaluator, Pigeon, playback host, Flutter pages, other platforms and device smoke remain unimplemented/unverified. Case completion remains 38/131 paired catalog units; 52 new boundaries do not increase that numerator. See `docs/dart-migration/README.md` and verification HTML under `outputs/test-results/`.

Original Android `app/src` fingerprint is unchanged: 174 files, `a390bf78f384115519d87ab554cd401ecea4728df3d9cd2e498a8eb9bb672b82` (sorted paths relative to the companion workspace root, each path + NUL + raw bytes + NUL).

Current worker ownership is in `AGENTS.md`; current code paths are in `CODEMAP.md`. The old ownership/build commands below are historical. Current gate is `node scripts/verify.mjs --layer=all`.

## Historical Java foundation (superseded)

This is an isolated implementation. No old Android files or production services may be changed.

| Gate | Scope | Status | Required evidence |
| --- | --- | --- | --- |
| 0 | Define/API declarations and Feature/Test inventory | Passed | 11 define + 10 inventory/mapping + 14 tooling tests; generated drift and literal lint |
| 1 | First pure native migration batch | Passed | 38 original methods paired + 27 new boundaries = 65/65; package coverage floors and independent coordinator verification passed |
| 2 | Remaining core, runtime and transport | Not started | Remaining 34 legacy methods; actual playback evaluator, session/clock races, HTTP/MQTT adapters |
| 3 | Pigeon bridge and native playback host | Pending gate 2 | Real bridge, lifecycle and resource tests |
| 4 | Flutter pages | Pending gate 3 | ViewModel tests, all page states, screenshots |
| 5 | Hardware acceptance | Pending gate 4 | Same-board playback, native parity, device smoke |

## Write ownership

- Protocol worker: `contracts/`, `tools/define/`, `tests/define/`.
- Acceptance worker: `docs/testing/`, `test_support/`, `tests/acceptance/`.
- Native worker: completed `docs/native-audit/`, first `native/tv-core/src/` batch and `docs/native-implementation/`; no next-layer code has started. Build files remain coordinator-owned.
- Coordinator: bootstrap, root configuration, integration, reporting and layer approval.

Production URLs, secrets, old app private data and real venue bindings are not inputs to automated tests. No remote push, APK distribution or device installation occurs without a separate request.

## Toolchain baseline

- Available local Flutter: 3.29.2 / Dart 3.7.2. Do not upgrade the user's shared SDK during this task.
- Native reference: source commit `503ce5ae47802228cb4c6a4d2170ccb3d0b927fc`.
- Tooling dependencies use pnpm. Flutter/Android dependencies use Pub/Gradle.
- All pending and unavailable checks must stay visibly pending; a successful lower layer does not certify the full application.

## Gate 0 evidence

Coordinator independently ran `node scripts/verify.mjs --layer=contracts` on 2026-11-19: all five checks passed. The inventory has 27 features / 131 tracked cases (41 designed + 18 protocol + 72 legacy); inventory validation is not execution of those business cases. Evidence: `outputs/test-results/2026-11-19T05-08-28.122Z/index.html`.

The scaffold debug APK built successfully with Flutter 3.29.2, but it is not a functioning TV replacement and was not installed. Native audits identified that the legacy `TimelinePlannerTest` does not cover the Activity's actual playback evaluator; its migration alone cannot certify playback parity.

The visual audit inventoried 8 pages / 94 states and boundaries / 40 XML resources under `docs/visual-baseline/`. These are static source observations. Device screenshots, actual installed APK identity, DPAD/Back behavior and same-board rendering acceptance remain unverified.

Latest contract rerun: `outputs/test-results/2026-11-19T05-19-02.534Z/index.html`. Android scaffold plus core dependency also passed `:app:assembleDebug :app:lintDebug`. Android lint explicitly treats the plain Java core as an external dependency; that pass does not certify Android API compatibility inside core. Java compilation, unit tests and define checks cover separate boundaries. No release signing key is configured.

## Gate 1 evidence and remaining scope

Independent coordinator verification: `outputs/test-results/2026-11-19T05-29-14.411Z/index.html`, seven required checks passed. All 38 approved legacy method identities were executed; new boundary tests do not count as additional old-case migrations. Native coverage is 746/755 lines (98.81%) and 539/596 branches (90.44%), with generated definitions excluded and no business/model exclusions. See `docs/native-implementation/run.json` for immutable worker evidence and `build/tv-core/reports/` for latest reports.

The source catalog remains 131 planned cases. Paired legacy units cover 38/131 catalog cases; all device/bridge smoke remains not-run. A working Flutter TV app has **not** been completed: the current APK is only a scaffold carrying the tested core library. It must not be installed as a replacement or distributed as a release.

Current hook/CI run `--layer=native`, covering every implemented test plus Android build/lint. Advance both entry points to the full gate before bridge/Flutter behavior lands. No commits, remote pushes, installs or production operations occurred.

Final foundation rerun after wrapper/hook/report protections: `outputs/test-results/2026-11-19T05-31-00.799Z/index.html`, 7/7 required checks passed (11 definition, 10 inventory/mapping, 14 tooling and 65 native tests). These are 100 automated test methods/check cases across different scopes, not 100 migrated feature cases. Team review decisions are in `docs/TEAM_REVIEW.md`.

Before Gate 2, specify and test the actual Activity playback evaluator rather than substituting the unused legacy planner. `G1_TIMELINE_004` also preserves a helper's selection of most work segments rather than longest duration; that observation is not approval of the timing rule. Keep this difference explicit when defining authoritative runtime timing.
