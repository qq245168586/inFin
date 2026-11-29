# Controller Integration Review

## Latest Result

**20/20 passed**, complete command exit code 0; **test-file analysis clean**.
No skipped or expected-failure cases. Parent native/binding/initial-network fixes
resolve every reproduced issue in this bounded review. Update flow remains
parent-owned and is not covered by this suite.

Final commands (existing Flutter 3.29.2 / Dart 3.7.2 toolchain):

```sh
flutter test --no-pub test/application/application_controller_test.dart --reporter=expanded
flutter analyze --no-pub test/application/application_controller_test.dart
```

Final observed source SHA-256:
- Controller: `2fc7e1c4b346d26d59396384241e91df9c4f3c7b035358bc47cf54acc1ca281a`
- Owned tests: `dccc9d229083b97792900e23aa797f037ea9a00380cd79ba66639bf611c319fe`

Resolved 020: initial runtime online state is now sampled and set before start.
Its historical failure was 2 HTTP requests before the held native probe returned
false, expected 0. Final test passes with zero requests. The post-probe
configuration/disposal guard and network-revision selection are present in source.

Scope: read-only production audit. Only this document and
`test/application/application_controller_test.dart` are owned by this task.
The parent owns controller/update fixes. No production network, device or install.

The tests use a temporary real `JsonStore`, injected real `ApiGateway` with a fake
Dio adapter, injected `MqttWire`, and a fake Pigeon `NativePlaybackApi` subclass.
They exercise real application ports, codecs, runtime, playback compiler and MQTT
validation. `TestWidgetsFlutterBinding` initializes global Pigeon registration;
platform orientation calls are mocked. Unexpected HTTP routes are test failures.
No private controller accessor, skip, expected-failure or relaxed assertion.

Command: `flutter test --no-pub test/application/application_controller_test.dart`.

## Historical Findings (Resolved)

First runnable execution: **7 passed / 4 failed** (001..011); failures are real
assertions, not load/setup errors. Root production code was not edited.

1. **[P1] Late local preview resurrects playback after Back or synchronization.**
   `previewCourse` (reviewed lines 402..414) awaits `nativeApi.openPlayback` then
   unconditionally sets `_nativeSession/_localPreview`. Tests 008 and 009 hold
   that acknowledgment, issue Back or force sync, then release it. Both observe
   `UiSurface.nativePlayback` instead of `UiSurface.schedule`.
   Suggested fix: a native-intent generation, captured runtime/config identity,
   binding/bundle identity and post-await revalidation. Back, refresh/rebind,
   remote authority and disconnect must invalidate local preview. A successful
   stale open needs a scoped compensating close, not just ignored Dart state.

2. **[P1] Remote open publishes stale playback after authoritative terminal.**
   `_queuePlayback` checks revision before native await (reviewed line 279), but
   not after it (299..310). Test 010 delivers TERMINATED current while open is
   pending, then releases open. Recorded surfaces are `[nativePlayback, schedule]`.
   Final-state-only assertions would falsely pass this bug. Recheck the runtime
   instance, binding/session identity and native-intent generation after await,
   then close obsolete native work without publishing a resurrected surface.

3. **[P1] Old-session terminate closes a different active native session.**
   `valueTerminateCourse` (reviewed lines 237..242) unconditionally calls
   `_closeNative()` after the correctly scoped runtime hint. Test 011 has
   `new-session` active and emits valid `terminate_course` for `old-session`;
   native closes contain `new-session`. Match the terminal session against the
   active/pending native owner; otherwise only request authoritative current.

These reviewed line references correspond to the controller observed alongside
UpdateCoordinator wiring, SHA-256
`4bca7824b8e26df603245fdea6c884030cd3e26c005b3cf2b0200d71b76de93c`.
Parent edits may move lines; method names are the stable review references.

## Prioritized Additional Races

Second runnable execution: **7 passed / 9 failed** (001..016). In addition to
008..011, actual failure observations were:

| Test | Observed failure | Parent fix boundary |
| --- | --- | --- |
| 012 | Old registration acknowledgment after unbind restored screen 4 instead of null | Separate binding-intent generation, invalidate on unbind/disconnect |
| 013 | Back closed `local:12`, not `remote-session`, after late local acknowledgment | Local and remote native intents share invalidation ownership |
| 014 (original) | Duplicate finished current increased native opens from 1 to 4 | Reject opening already elapsed plans |
| 015 | Disposed owner left accepted local open with no compensating close | Post-await disposed/intent check plus exact-plan close |
| 016 | Old-configuration preview republished nativePlayback after replacement | Capture and recheck configuration/runtime identity |

After parent production fixes, **17/17 passed** in a real rerun. The original
014 precondition required an unnecessary initial open-close even for an already
elapsed plan. It was corrected transparently: 014 now asserts zero opens for
already-exhausted current (including duplicates). Separate 017 advances a valid
running session close to its observed plan end, waits for the real finish Timer,
then returns a later server timestamp and asserts no reopen. This avoids both a
false failure on the stronger no-open implementation and a false claim that the
no-open case executed a timer. Expected no-resurrection behavior was not relaxed.

Back test 008 also allows serialized closure by awaiting its completion after
releasing the pending open, rather than requiring a particular internal queue
strategy. Its no-native-surface and exact obsolete plan revision close assertions
remain strict. No private test hooks were introduced.

One parent intermediate revision failed to compile because `SessionFields`
was not exported. Parent corrected it; the loader failure is not behavioral Red.
The requested unnecessary `typed_data` import was removed.

## Recovery Checks

018 checks native crash data is durably spooled and secret-redacted before the
exact native record is acknowledged. 019 checks offline notifications gate HTTP
and reconnect keeps the existing MQTT/native ownership. 020 checks the initial
connectivity probe precedes runtime HTTP work. Actual results are recorded below
after execution; these do not exercise real network, native storage or hardware.

Initial recovery run: 018 PASS, 019 PASS, 020 FAIL (expected request count 0,
actual 2 before native probe resolution), complete command exit code 1. After the
parent moved the probe before runtime start, the final complete suite is 20/20
PASS, exit code 0. No production files were modified by this review task.

## Remaining Verification Scope

These are coverage limits, not newly asserted feature defects:
- Real broker/TLS/HTTP behavior, media bytes and native platform execution are
  replaced by injected fakes here; other owners' suites and device smoke apply.
- Physical playback, native host lifecycle, focus/DPAD, process-death recovery,
  multi-stream performance and endurance remain outside these unit tests.
- Package updates, APK inspection/install and permission flow belong to the
  parent/update owner and need their own acceptance evidence.
- The new networkRevision last-callback-wins branch and post-probe config-epoch
  guard were inspected in source, but this suite does not separately interleave
  a connectivity callback or configuration replacement inside the initial probe.
  Test 019 covers later offline/recovery; 020 covers the initial offline barrier.

No full-feature gap audit is claimed or added outside the two owned files. All
reproduced controller issues above have regression evidence and are resolved.

Registration tests deliberately accept the same returned binding even when
`bindingChanged` is false. Only absent/mismatched acknowledgment is rejection.
Catalog relations: SESSION-01..09, LIFE-01/02, MQTT-02/04/05/08, CACHE-01.
These are candidate integration-unit checks, not device or paired-legacy evidence.

Initial harness compile correction: Dio `HttpClientAdapter` is implemented, not
extended (its factory has no generative superclass constructor). That failed load
is setup evidence only and is not counted as behavioral Red.
