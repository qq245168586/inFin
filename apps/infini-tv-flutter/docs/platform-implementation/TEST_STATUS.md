# Platform verification

Tests initially added before executor implementation: PlaybackExecutionTest. Compilation/setup failures are not behavioral Red; no fabricated Red/Green history is claimed. JUnit covers monotonic interpolation, split-stage countdown, pause, revision/session rejection including stale reopen, callback invalidation, local path traversal/symlinks and schema/geometry validation. ApkIdentityTest checks old package, foreign/empty/partial signer sets and inspection rejection.

NativePlaybackLifecycleTest (Robolectric API 28) covers stop/restart, explicit close while stopped, old Activity destruction after replacement, stable VideoView identity across clock/anchor updates, and prepared-after-release. NativeSystemGlueTest covers crash message exclusion/compare-clear and network callback detachment. Device codec/Activity behavior and screenshots remain separate acceptance, not certified by host tests.

Build owner added JUnit 4.13.2 and Robolectric 4.14.1/includeAndroidResources. No existing SDK/player dependency was upgraded by this worker.

Execution evidence so far:

- Pigeon 22.7.0 Dart/Kotlin/test handler generation: passed; earlier generation drift check produced identical hashes.
- `flutter test --no-pub test/platform/native_playback_bridge_test.dart`: 2/2 passed after adding the system API. This uses generated mock-host handlers, not a real device bridge.
- Scoped Flutter analysis for `lib/platform test/platform pigeons`: passed before final system API additions; final rerun recorded in task output.
- Kotlin production compilation passed before the final network/crash/inspection additions. Initial layout type errors were fixed, not classified as behavioral Red.
- Native JUnit/Robolectric run reached dependency resolution/test task but was stopped at parent request to avoid concurrent Gradle output writes. Latest complete native compile/test gate is parent-owned and must not be reported passed from this worker's partial run.
- Native tests defined after parity review: 19 (6 executor, 1 APK identity, 7 lifecycle/media, 3 system glue, 2 boot opt-in). Final executed count must come from parent JUnit XML, not this inventory. Parent reported the preceding native build/test gate passed; newly added parity/boot tests still require rerun.
- APK installation, device screenshots, real media codecs, permission/installer behavior, memory/performance: not run by this worker.

Foreground-screen follow-up: MainActivity now sets its own FLAG_KEEP_SCREEN_ON at onResume and focused foreground entry, and clears it onPause/focus loss. It does not acquire a WakeLock, wake the device, dismiss keyguard, or change system timeout. Parent device smoke session owns verification; no Gradle/device command was run for this follow-up.

## Completed Native Gate: 2026-11-19

This execution supersedes the earlier pending native compilation/test notes above.

- `:app:assembleDebug`: passed with the static-grid fix and existing audio/boot/screen-on changes. No installation or device command was run.
- Initial combined build/test run: 21/22 tests passed. The existing local-video test incorrectly compared a noncanonical macOS `/var/...` fixture path to the deliberately canonical `/private/var/...` player path. The assertion now checks `File(...).canonicalPath`; no production path validation was relaxed.
- `:app:testDebugUnitTest` rerun: BUILD SUCCESSFUL, 22 tests, zero failures/errors/skips (6 executor, 1 APK identity, 8 lifecycle/media/layout, 3 system glue, 2 boot opt-in, 2 grid geometry).
- `node tools/define/lint.mjs`: passed after final edits. Contract resources remain exactly two files; all new layout ratios live in PlaybackTokens.
- Grid coverage includes five viewport/density combinations, six dense/mixed row shapes, Sony ten-stream bottom inset/header bounds, and measured Android child bounds with no ScrollView. Existing clock/anchor tests still verify stable VideoView identity.
- Parent's pre-fix six/ten-stream screenshots show actual local frames. Post-fix screenshot, actual cue audibility/latency, boot launch and screen-on behavior remain device acceptance tasks. Audio paths still need parent Dart mapper selection via `getPlaybackAssets()`; native does not choose course cue policy.
- Build/test processes exited before handoff. Parent owns all subsequent Gradle/device runs; this worker will not start another build after handoff.
