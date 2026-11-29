# Implementation Status

Public monorepo import and compatibility work: see
`application-integration/PUBLIC_IMPORT.md`. The dated evidence below is
historical; it is not evidence of a device run or release from this checkout.

2026-11-29 public-import gate: 20/20 required checks passed; Dart package
tests 90/59/33/62, Android native tests 26, Flutter tests 224. Application line
coverage is 93.49%. Debug build/lint passed; no device install or release ran.

Updated 2026-11-19. Earlier foundation and superseded Java evidence is retained
in `FOUNDATION_HISTORY.md`, not a description of the current executable.

## Implemented

- Shared Dart: contracts, models/rules, actual course compiler, server-clock,
  session/sync runtime, Dio HTTP, MQTT, verified local cache and diagnostic spool.
- Application: configuration/identity persistence, binding, schedule and plan,
  native mapping, safe updates, diagnostics, boot opt-in and ordinary zh/en/ru UI.
- Android: Pigeon, whole-page local video, frozen preview clock with looping
  media, lifecycle release, fitted grids, local audio, crash handoff and installer.
- No retained Java business, duplicate native HTTP/MQTT, production default
  credentials, or automatic old-app replacement.

## Evidence

- Full gate: 20/20 required checks passed in
  `outputs/test-results/2026-11-19T13-39-32.385Z/`. Commit hooks rerun the full
  gate against the staged snapshot; subsequent fixes require that rerun.
- Core/runtime/playback/infrastructure: 90/53/33/59 tests. Line/branch coverage:
  100/100%, 100/97.28%, 99.77/98.54%, 99.22/94.43%, with per-file gates.
- That run passed 213 Flutter/application/bridge/widget tests; application line
  coverage was 93.39%, excluding widgets/generated code. Branches not collected.
- Sony G8142 / Android 9: 5/5 synthetic UI/native scenarios passed in
  `outputs/device-smoke/2026-11-19T13-32-33.483Z/`. Six/eight/ten local-video
  grids and the information page were captured. Ten video regions changed
  between samples; five rows fit without scrolling.
- Real controller/runtime/compiler/Pigeon smoke: 1/1 passed, including cache,
  MQTT-triggered current reconciliation and PREVIEW/RUNNING/PAUSED/TERMINATED.
  Evidence: `outputs/device-smoke/application-20261119/final-run.log`.
- Normal app `com.infini.tv.flutter` 0.1.0 is independently installed on the
  attached device. The delivered entry point is not the smoke-test runner.

## Live Acceptance

The user authorized real-environment testing on F45, confirmed as
[test venue redacted] (`venue-redacted`), rotating this device through screens 1-5.
They permit removing that venue's obsolete offline bindings, not other venues
or active devices. Bindings were backed up before mutation. Use authenticated
APIs, never direct live DB edits. Live results are recorded separately.

See `application-integration/LIVE_ACCEPTANCE_20261119.md`: all five screen roles
were observed with the real course; remote preview/start/terminate converged on
screen 1 after fixing HTTP browser-selector and course-vs-daily checksum scope.
Runtime regression now contains 59 cases (100% line / 97.30% branch); controller
and ports passed 55 tests at the checksum-fix checkpoint. Final commit hook
results supersede checkpoint counts; no full feature/performance claim follows.
The subsequent local-preview ownership fix passed 51 controller tests, including
terminal-baseline, pending-open, rebind and rejected-open regressions. Its normal
APK was installed and local preview retested after termination. Startup-time
remote binding race remains documented, not silently counted as passed.

## Remaining Acceptance

All 27 boundaries are mapped in `application-integration/FEATURE_MATRIX.md`.
Paired legacy completion remains 38/131, not a fabricated 100%. Matched old/new
visual/waterfall comparison, target-board codecs/FPS/thermal/endurance, OS boot
restrictions and real update-feed installation remain separate acceptance work.
Windows/iOS native hosts are not implemented; shared Dart is not host certification.

Reference Android source remains unchanged: 174 files, SHA-256
`a390bf78f384115519d87ab554cd401ecea4728df3d9cd2e498a8eb9bb672b82`.
