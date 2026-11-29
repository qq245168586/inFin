# Native Parity Review

This is source/API review plus inspection of parent-provided device screenshots, not a new device run. Native build/test execution is recorded in TEST_STATUS.md. No device operation was performed by this worker.

## Remaining Integration Findings

- P1: Mapper still leaves `audioLocalPath` null. Exported cue files alone do not schedule sound. Call `getPlaybackAssets()` once, then Dart selects explicit `audioLocalPath` at the precompiled cue boundary; leave a split tail null so an ongoing cue is not restarted. Do not infer course transitions again in Kotlin. Parent now supplies cached course `logoLocalPath`; the legacy logo is dynamic course data, not a packaged bitmap.
- P1: Preview maps the whole course `trainingTotalMs` into a shorter preview plan; native rejects trainingTotalMs > totalMs. Preview should supply zero training total/progress (or otherwise a consistent explicit preview plan).
- P1: Mapper currently gives information-only layout precedence over fullscreen transition. Horizontal fullscreen hydration/rest/SWITCH can therefore be suppressed before reaching native. Preserve the compiler's fullscreen choice first.
- P2: Mapper collapses readyCooldown into READY. Legacy cooldown-ready FINISH has a distinct blue/teal visual and must not be mapped to red READY. The native renderer deliberately does not parse server cue strings to recover erased phase semantics.
- P2: `playing=false` freezes VideoViews as well as the timeline. This follows the current supplied preview plan, but old preview binding started looping local videos. Independent preview-media animation needs an explicit Dart-selected execution flag if that behavior is required.
- P2: Waterfall uses the supplied sliced active window with dimming, not the old smooth scroll animation/prebind window. Exact geometry, typography, SurfaceView z-order and decoder continuity require matched screenshots/device acceptance.
- P2: Cue bytes and media/sonification audio attributes now match the old resources, but current local cue playback uses MediaPlayer while old code used SoundPool. Startup latency and audio overlap behavior are not measured equivalent; no third-party player/library was upgraded.

## Fixed In This Review

- Added original warm/cool/ding/end MP3 bytes unchanged and typed `NativePlaybackAssets` private-path export. SHA256 source equality verified without decoding. Old code loads only warm/cool/ding; end.mp3 is included as an available resource, not automatically played. Warm and ding are identical in the old source; their semantic identities remain distinct.
- Audio generation is separate from video generation. A same-session layout/stage split does not cut off the current explicit cue; a new cue, session replacement or host stop releases it. Pause does not start preparing audio; late callbacks after release are invalidated.
- Restored vertically centered finish content, no-logo centered fallback, legacy logo bounds and title sizing. Labels still come from Dart; no fixed course logo or fabricated FINISH wording is supplied.
- Repaired the Dart codec fixture: head/tail stages now cover [0,totalMs) contiguously. Native lifecycle fixtures validate through the real boundary validator. Added local prepared/pause and audio split/stop callback tests using test doubles.

## Exact Crash Bridge

`readNativeCrash(): Future<String?>` returns the raw UTF-8 JSON string from app-private `noBackupFilesDir/native-crash.json`, or null on missing/unreadable/oversized file. It does not parse JSON for the caller or upload it. The native writer emits:

```json
{"recordId":"UUID","occurredAtMs":1790000000000,"exceptionType":"java.lang.IllegalStateException","frames":["package.Class.method:123"]}
```

`occurredAtMs` is wall-clock Unix milliseconds for diagnostics, unrelated to playback's elapsedRealtime. `frames` has at most 64 entries, each at most 512 characters. Exception messages, causes/suppressed exceptions, credentials, session IDs and media paths are not captured. The read limit is 65536 bytes. It is a latest-record slot, not a multi-record spool. AtomicFile writes happen before chaining the prior uncaught handler. This catches uncaught Java/Kotlin exceptions, not native signals, ANRs, OS process kills or every out-of-memory failure.

Dart durably appends the raw/parsed record first, then invokes `clearNativeCrash(expectedRecord)` with the exact returned string. Only an exact current-file match is deleted; a newer crash survives. The clear method returns void and performs no network action.

## Actual Local Video Evidence

Parent-provided `outputs/device-smoke/2026-11-19T09-37-40.010Z/grid-6-playing-1.png` and `grid-10-playing-1.png` visibly contain local test-pattern frames in all six/ten tiles. Still screenshots do not establish sustained playback, synchronization or decoder endurance. Source binds canonical private paths to native VideoView, starts muted looping playback after current-generation prepare, and fit-centers it inside the card. Host tests use placeholder file bytes and captured/fake prepared callbacks; they prove control/lifecycle behavior, not decoded pixels. There is no player-success event in the current bridge, only playerFailure and hostClosed.

## Static Grid Fit Follow-up

The ten-stream screenshot showed a ScrollView scrollbar and excessive header space. PlaybackPage now uses a non-scrolling FrameLayout with one bounded pixel budget for header, row gaps, cards and bottom inset. Dense headers are capped at 14% of page height; row sizes round down without a minimum height that can overflow. Cards retain 16:9 bounds and VideoView keeps its intrinsic aspect fit. At 1080x1920/density 3 the reserved outer inset is 54px and header is 268px. No bridge/schema or parent-controller change is required. Geometry boundary tests and Android view measurement cover dense/mixed rows; a fresh parent device screenshot remains required for post-fix visual acceptance. Ordinary clock ticks still retain existing VideoViews.

## Boot And Background Scope

New methods: `getBootAutostartEnabled()` and `setBootAutostartEnabled(bool) -> bool`. Default preference and manifest receiver state are disabled. Explicit enable affects only this app's private preference and own component. BOOT_COMPLETED/MY_PACKAGE_REPLACED schedule an inexact one-shot 3500ms launch of this app; disable cancels pending launch, and delivery checks opt-in again. No old package preferences/debug action/OEM quickboot aliases are used. No locked/direct-boot launch accesses credential-protected data.

Android background-activity limits can deny launch, and inexact alarms are not a timing guarantee. This is not equivalent to the old foreground KeepAliveService: no watchdog, native recovery heartbeat, repeated relaunch, boot HTTP/MQTT, or second runtime was copied. Keeping the Dart engine/transports alive after application process removal remains a separate runtime/platform lifecycle design, not silently certified by this boot adapter. The native contract-resource directory still contains exactly BridgePolicy.kt and NativeDiagnosticResources.kt.
