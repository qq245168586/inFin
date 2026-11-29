# Application Feature Matrix

Review snapshot: 2026-11-19. Read-only production audit; controller tests are in
`test/application/application_controller_test.dart`. This maps all 27 IDs from
`docs/testing/manifest.json`; it does not change case status or the 131-case
paired numerator. New controller/package tests add **zero** paired completions.

## Production Test Authorization

The user has now authorized real production testing against the F45 test venue,
rotating screens 1 through 5. This supersedes the earlier production-test
restriction; it is permission, not evidence of execution. The user has confirmed
the venue as [test venue redacted], namespace `[redacted]`, and confirmed the authentication approval.
The earlier mapping-confirmation blocker is resolved. Parent owns the authorized
screen 1..5 production/device testing. This review performs no production
requests or binding changes. Production/target-board verification columns remain
unverified until actual scoped test evidence is recorded.

## Reading The Matrix

- Implemented means executable code exists, not complete parity or acceptance.
- Partial means a known functional/integration limitation remains.
- Approved scope is Android application integration plus reusable pure Dart
  business code. Future platform hosts and discretionary enhancements are not
  counted as missing approved features. Compatibility text is compared with the
  old TV behavior, not an assumed new localization requirement.
- Device `S` means only the relevant subset of the Sony G8142 / Android 9 synthetic
  smoke was exercised: `outputs/device-smoke/2026-11-19T09-37-40.010Z/result.json`
  records exit 0, local 6/8/10 grids and information-page commands/captures.
  The original ten-stream overflow was subsequently fixed in native code; that
  older smoke does not verify the fix. No device commands were run by this review.
- Device `N` means no qualifying per-feature device evidence reviewed. Host tests,
  fake native acknowledgments and screenshots of synthetic Flutter fixtures are
  not device verification.
- **No row is certified end-to-end in production or on the target board.** The
  narrow live connection/binding observations in the addendum below do not
  certify command delivery, completed cache, playback, update signing or
  endurance. Sony is not the target board. Later parent evidence can supersede
  this dated snapshot.

Paths below are repository relative. `A` = `lib/application/`, `R` =
`packages/tv_runtime/lib/src/`, `P` = `packages/tv_playback/lib/src/`, `I` =
`packages/tv_infrastructure/lib/src/`, `N` =
`android/app/src/main/kotlin/com/infini/tv/flutter/platform/`.
`Cnnn` means `APP-CONTROLLER-nnn` in the controller test file.

## All 27 Features

| Catalog ID | Implementation And Actual Files | Candidate Tests | Device | Remaining Gap / Acceptance |
| --- | --- | --- | --- | --- |
| FEAT-TV-DEFINE | Implemented: `contracts/tv_define.yaml`, `contracts/lib/src/tv_define.dart`, `tools/define/` | `tests/define/`, DEFINE-01..05 | N | Generation/literal gates are not protocol-server acceptance. |
| FEAT-TV-PAIRING | Implemented: `A/application_controller.dart`, `A/runtime_ports.dart`, `lib/features/pairing/pairing_page.dart` | C001..004, C020..023; `test/presentation/app_widget_test.dart` | S: page only | Real QR scan, credentials and assignment handshake unverified; no public production defaults. |
| FEAT-TV-BINDING | Implemented: `R/runtime.dart`, `A/runtime_ports.dart`, `I/mqtt_transport.dart` | C002..005, C012, C023, C030; runtime SESSION-08/race tests | N | Device namespace changes and interrupted persistence need real-system acceptance. |
| FEAT-TV-SCHEDULE | Implemented: `A/schedule_codec.dart`, `A/runtime_ports.dart`, `R/runtime.dart`, `lib/features/schedule/schedule_page.dart` | `test/application/schedule_codec_test.dart`, `runtime_ports_test.dart`; C009, C030 | S: fixture page | Real date/catalog/cache content and failed-download UX unverified. |
| FEAT-TV-PLAN | Implemented: `A/application_controller.dart::_showPlan`, `P/codec.dart`, `lib/features/course_plan/course_plan_page.dart` | C029; playback PB-PLAN-CODEC; presentation tests | S: fixture page | Legacy geometric/text parity requires matched real plans. |
| FEAT-TV-SESSION | Implemented: `R/runtime.dart`, `A/session_codec.dart`, `A/application_controller.dart` | C005..017, C024, C031..032, C036; runtime SESSION-01..09 | S: direct native commands | Smoke bypasses real server authority. Preview training-duration mismatch reproduced by C036 and fixed by mapper owner; see findings below. |
| FEAT-TV-HEARTBEAT | Implemented: `R/runtime.dart`, `A/runtime_ports.dart`, `A/application_controller.dart::_presence` | runtime SESSION-05; C019..024, C034; ports heartbeat tests | N | Online/reconnect/HTTPS presence tested with fakes; broker and OS lifecycle endurance unverified. |
| FEAT-TV-CLOCK | Implemented: `R/clock.dart`, `R/runtime.dart`, `N/PlaybackExecution.kt` | `packages/tv_runtime/test/clock_test.dart`; TIME-01..04; C014/C017; native execution tests | S: pause/resume anchors | Device suspend/reboot/wall-jump and cross-device drift not measured. |
| FEAT-TV-TIMELINE | Implemented: actual evaluator `P/compiler.dart`, `P/evaluator.dart`, `P/course_rules.dart`; display projection in `A/schedule_codec.dart`/controller | playback PB-NORMAL/PB-ENDING/PB-EVALUATE; COURSE-04/05/06 candidates | N | `stationRules` is a display-field container resolved into CourseUi metrics, not a timing rule. No missing stationRules duration behavior is claimed. Full timeline/cue visual acceptance remains. |
| FEAT-TV-SWITCH | Implemented: `P/compiler.dart`, `P/course_rules.dart`, `A/native_plan_mapper.dart` | playback PB-SWITCH-6/8/10, PB-SWITCH-ODD, PB-TRANSITION | N | Fullscreen information-screen transition priority and cue presentation require final mapper/native acceptance. |
| FEAT-TV-SCREEN | Implemented: `P/course_rules.dart`, `A/runtime_ports.dart`, `A/native_plan_mapper.dart` | playback PB-SCREEN/PB-INFO-IDLE; ports metadata-screen cases; `test/application/native_plan_mapper_test.dart` | S: information page | Three physical-screen venue mapping and no-MP4 policy require real multi-screen acceptance. |
| FEAT-TV-LAYOUT | Implemented: `P/layout.dart`, `N/PlaybackPage.kt`, `N/PlaybackGridGeometry.kt` | playback PB-LAYOUT/PB-ROWS; native `PlaybackGridGeometryTest.kt`, lifecycle layout tests | S: pre-fix 6/8/10 | Static viewport-fit fix has native host tests; post-fix device screenshots and legacy visual match remain pending. |
| FEAT-TV-WATERFALL | Partial: `P/compiler.dart`, `P/evaluator.dart`, `N/PlaybackPage.kt`, `N/LocalPlaybackMedia.kt` | playback PB-WATERFALL/PB-WATERFALL-CUTOFF; native lifecycle tests | N | Current sliced/dimmed active window does not establish old smooth scrolling/prebind continuity. |
| FEAT-TV-PLAYER | Implemented: `N/LocalPlaybackMedia.kt`, `N/NativePlaybackActivity.kt`, `N/PlaybackHostRegistry.kt` | C006/C010/C015/C031..033; `NativePlaybackLifecycleTest.kt` | S: local test frames | Real codecs, prepare latency, long-run reuse and preview video animation remain unverified; fake API acceptance is not native plan validation. |
| FEAT-TV-CACHE | Implemented approved cache path: `I/media_cache.dart`, `I/atomic_io.dart`, `A/runtime_ports.dart` | infrastructure cache/storage boundary tests; ports cache clear/path tests; C030 | N | Hash/size/dedupe/bounded queue and coordinated clear exist. Automatic 5GB/LRU was not established as an old-TV or approved requirement; do not import the course-web requirement. Disk-pressure acceptance remains. |
| FEAT-TV-HTTP | Implemented with live compatibility fix pending: `I/api_gateway.dart`, `A/app_configuration.dart`, `A/application_controller.dart` | `packages/tv_infrastructure/test/api_boundary_test.dart`, `fallback_test.dart`; APP-CONFIG cases | Live: controlled header comparison only | Legacy client-selector header caused INVALID_CLIENT/400; same heartbeat without it returned 200. New-adapter-only omission and live reconciliation retest are parent-owned; see addendum. |
| FEAT-TV-MQTT | Implemented: `I/mqtt_transport.dart`, controller `_ensureMqttConnection`/`_presence`/onConnected | C020..024; infrastructure `mqtt_boundary_test.dart`, `mqtt_connected_test.dart`, `mqtt_fallback_test.dart` | N | Explicit broker fallback was added during review; onConnected reconciliation and initial failure retry are host-tested, not broker/device acceptance. |
| FEAT-TV-PROGRESS | Implemented: `P/evaluator.dart`, `A/native_plan_mapper.dart`, `N/PlaybackExecution.kt`, `N/PlaybackPage.kt` | runtime TIME-04; playback PB-EVALUATE; mapper tests; native execution tests | S: information page | Full multi-stage progress semantics and timing precision need matched hardware capture. |
| FEAT-TV-NAV | Implemented: `lib/presentation/infini_tv_app.dart`, `A/application_controller.dart`, native Activity/registry | C007..016, C029/C031; presentation widget tests; native lifecycle tests | S: page/return commands | Physical DPAD/focus, background process death and resume acceptance incomplete. Same-version current may repair after local Back by documented design. |
| FEAT-TV-SETTINGS | Implemented: `lib/features/settings/settings_page.dart`, `connection_page.dart`, `A/app_configuration.dart`, controller | C025/C026, C037..041; configuration and widget tests | S: fixture page | Boot UI/API and updatedConnection/restore are wired. Matching endpoints retain permitted fallback/auth; changed endpoints clear them. Changing broker with preserve mode clears the old password rather than forwarding it. Real provisioning acceptance pending. |
| FEAT-TV-UPDATE | Implemented safe manual flow: `A/update_coordinator.dart`, controller, `lib/features/update/update_overlay.dart`, `N/ApkIdentity.kt` | C027/C028/C035; `test/application/update_coordinator_test.dart`; native APK identity tests | N | Old-feed MQTT installs are intentionally excluded for isolation, not an accidental stub. Real isolated feed/signing/permissions require acceptance. Installer launch is not claimed as completed installation. C035 was parent-fixed. |
| FEAT-TV-SYSTEM | Implemented adapters with acceptance pending: `N/NativeBootAutostart.kt`, `NativePlaybackResources.kt`, `LocalPlaybackMedia.kt`, controller/mapper | C037..041; `NativeBootAutostartTest.kt`, `NativeSystemGlueTest.kt` | N | Boot opt-in and audio paths now wired. Audibility, screen-on and real boot restrictions need device tests. No guarantee of process-death recovery or old keepalive/watchdog equivalence. |
| FEAT-TV-DIAGNOSTICS | Implemented: `I/diagnostic_spool.dart`, controller `report`, `N/NativeCrashStore.kt` | C018/C032/C033/C039..041; infrastructure diagnostics tests; native system glue tests | N | Durable redaction/spool and compare-clear tested. Real upload/recovery pending; native crash slot does not capture ANRs/signals/OS kills. |
| FEAT-TV-I18N | Implemented UI localization and legacy playback text compatibility: `lib/presentation/l10n/ui_strings.dart`, controller; `packages/tv_playback/lib/resources/playback_text.dart` | C025; `test/presentation/state_smoke_test.dart`, `visual_smoke_test.dart`, playback resource tests | S: fixture pages only | Ordinary UI supports zh/en/ru. Fixed playback English/Chinese labels preserve the old TV convention; locale-driven replacement is not assumed approved. Long-text and exact legacy visual match remain acceptance work. |
| FEAT-TV-ISOLATION | Implemented: `A/app_configuration.dart`, `A/runtime_ports.dart`, `I/mqtt_transport.dart`, `N/ApkIdentity.kt`, Android app ID | C001..005/C012/C023/C028/C035; storage/topic/APK identity tests | S: separate test app | Synthetic install is not side-by-side real-venue acceptance. Original app/storage/feed remain untouched by this review. |
| FEAT-TV-BRIDGE | Implemented Android boundary: `pigeons/playback.dart`, `lib/platform/generated/playback.g.dart`, `N/NativePlaybackPlugin.kt`, `N/PlaybackExecution.kt` | `test/platform/native_playback_bridge_test.dart`; C010/C015/C031/C036; native executor/lifecycle tests | S: Android local commands | Preview validation issue caught and fixed. Windows/iOS hosts are future, outside this authorized implementation; reusable Dart does not certify runnable apps there. |
| FEAT-TV-PERFORMANCE | Partial: bounded cache queue, native view reuse and grid geometry; `I/media_cache.dart`, `N/LocalPlaybackMedia.kt`, `N/PlaybackPage.kt` | C006/C024; native reuse/geometry tests; `integration_test/` | S: short synthetic 6/8/10 | No target-board decoder admission/resource budget, FPS/drops/memory/thermal/endurance report. No performance equivalence claim. |

## Remaining Functional Work

1. C036 reproduced `trainingTotalMs=1200000` in a `totalMs=600000` preview;
   Android `PlaybackExecution.kt` rejects it. Mapper owner now supplies zero
   preview training total. This was a real functional bug, not a scope change.
   Fullscreen transition priority was also corrected; cooldown-ready visuals
   remain covered by the native parity review and require final acceptance.
2. Audio assets are read during initialization and passed into both local and
   remote plan mapping; explicit stage audio paths are now selected. This closes
   the earlier missing assembly, but audibility/latency still need device proof.
3. Boot is opt-in/default off and uses the actual value read after set; it is not
   a keepalive service. Device restart, restrictions and actual launch unverified.
4. Settings-save fallback/authorization preservation was a real configuration
   issue, now parent-fixed through updatedConnection/restore: preserve only for
   matching endpoints; clear on replacement. A changed broker with preserve mode
   also clears the old password. Waterfall smooth-scroll/prebind parity remains
   a real residual acceptance gap; the configuration finding was fixed, not waived.
5. Controller C035 failed before the parent's epoch/request/gateway guard and
   passed afterward. No controller production code was edited by this reviewer.

## Out Of Scope, Not Missing Features

- No automatic 5GB/LRU requirement was found in the read-only old TV media-cache
  search (`TvScriptRepositoryMediaCache.java`); diagnostic-outbox quotas are a
  different concern. No course-web cache requirement is imposed on this TV task.
- stationRules contributes display metrics through `ScheduleCodec.display`,
  `CourseUi` and `schedule_page.dart`; it is not supposed to change duration.
- Windows/iOS native hosts, new locale-sensitive playback wording, general
  eviction/lease machinery and installer completion telemetry are not silently
  added to this round's approved scope.

## Controller Evidence

- Initial retry/reconnect batch: 24/24 passed, including C020 initial-offline
  HTTP/MQTT gating, C021 independent HTTPS presence, C022 manual retry, C023 late
  presence vs assignment and C024 onConnected reconciliation.
- C037 real Red: expected one asset read, observed zero. After parent wiring,
  C037..041 passed, including successful actual-state reads, busy rejection,
  native false for both initial states, and thrown failure recovery.
- C031's original no-reentry expectation was corrected against the pre-existing
  runtime API/SESSION-06 contract; C017 now awaits both native close and UI state
  publication. These are test-oracle/synchronization corrections, not production
  fixes or fabricated Red/Green evidence.
- Controller coverage before final boot additions: 559/615 executable lines
  (90.89%), from an explicitly failing expanded run. Coverage is not Green or
  branch evidence. Flutter line collection does not establish branch thresholds.
- Final expanded rerun: **42/42 passed**, no skipped tests. C035/C036/C037 now
  Green after their owners' source changes; C038..041 boot behavior also Green.
  `dart analyze test/application/application_controller_test.dart`: no issues.
- C042 real Red: persisted identity and heartbeat body were `DEVICE-NATIVE`,
  while API header, diagnostics and UI incorrectly used raw `device-Native`.
  After the parent's persisted-identity getter fix, all five observations match
  `DEVICE-NATIVE`; the new test and full 42-case rerun passed.
- Post-identity-fix controller-only coverage: **591/649 lines (91.06%)**, no business
  exclusions. LCOV: `/tmp/controller-review.lcov`. Command:
  `flutter test --no-pub test/application/application_controller_test.dart --reporter=expanded --coverage --coverage-path=/tmp/controller-review.lcov`.
  Parent owns the application HTML report/full-suite aggregation; this temporary
  LCOV must not replace a broader report or imply unmeasured branch coverage.
- Controller test source SHA256 at final run:
  `a5d76faf0f6f533e246a15e89c5897fd450e3a76e00a6bfcd60de5653fce4909`.
  All IO is temporary storage, injected Dio/MqttWire and fake native APIs;
  no production/device calls. This review made no source changes or commits.
- Freeze handoff: all 42 controller tests reran after normalized identity,
  updatedConnection/restore and broker-password safety integration:
  **42/42 passed**, analysis clean. This test file and feature matrix
  are frozen for the parent's final gate/device work; no further expansion is
  planned. Production screen 1..5 testing and authentication are authorized for
  confirmed venue [test venue redacted], namespace `venue-redacted`; execution/evidence remain parent-owned.

## Live Connection Addendum

2026-11-19 live observations supersede the earlier no-live-evidence wording only
within the tested boundaries. Full evidence: `LIVE_ACCEPTANCE_20261119.md`.

| Feature Boundary | Observed Evidence | Not Yet Established |
| --- | --- | --- |
| Binding | Backend rotations 1-5 returned 200 and each role was observed in the app. | Multi-device simultaneous synchronization. |
| MQTT | Authorized private configuration; real connection observed. Remote session acceptance is separately recorded. | Long-duration reconnect/endurance on target TV boards. |
| HTTP / heartbeat | Legacy selector caused INVALID_CLIENT/400; omission returned 200 and restored binding/media sync. Real loopback adapter regression added. | Broad old-server compatibility outside this deployment. |
| Cache / player | Real local previews observed for all five roles; 2/4 map only a logo, video roles map downloaded assets. | Full original/native visual parity and decoder FPS on target hardware. |
| Session | Distinct daily/content hashes reproduced a preview timeout in C005; content-aware runtime fix and all 55 controller/ports tests passed. | See live report for actual remote-command result; test success alone is not device acceptance. |

Fixes are confined to the new Flutter project: omit the browser auth selector,
select MQTT 3.1.1 explicitly, and distinguish daily vs selected-content hashes.
Server, DB schema and old Android source remain unchanged; central definition
descriptions document existing wire semantics, not a protocol change.

Credential handling is recorded without values: user approval confirmed; parent
reports stdin directly into device-private storage, no temporary file. Do not
print credentials or include them in source, documentation, logs or Git.

This addendum adds no completed one-to-one legacy cases and makes no full-delivery
or target-board performance claim. Live and synthetic results remain separate.
