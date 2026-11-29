# Native platform implementation

Scope: Pigeon local interface, Dart event endpoint, Kotlin playback/system execution, Android-owned views and tests. No business Java, HTTP, MQTT, download manager, automatic install, service or per-tile PlatformView was added. Old app sources remain read-only. Main manifest includes Internet/network-state permission, backup disabled, optional touchscreen/Leanback support, and whole-window fullscreen handling. A separate default-disabled opt-in boot receiver performs one-shot launch only; it is not the old keepalive service.

## Entry Points

- `pigeons/playback.dart`: Pigeon 22.7.0 schema; regenerate with `dart run pigeon --input pigeons/playback.dart` from repository root.
- `lib/platform/native_playback_client.dart`: optional application-scoped event stream endpoint; caller retains business authority.
- `MainActivity.configureFlutterEngine`: registers the engine/Activity-aware plugin.
- `NativePlaybackPlugin`: typed host calls, private directory and AndroidID snapshot, explicit installer/permission handoff.
- `PlaybackHostRegistry` / `PlaybackExecution`: presentation lease, ordered revisions, receive-time monotonic anchor, selection of supplied ranges only.
- `NativePlaybackActivity`: whole-page navigation/lifecycle; stop releases without terminating Dart session.
- `PlaybackPage` / `LocalPlaybackMedia`: native Canvas chrome and fit-center local VideoViews/audio, generation-guarded callbacks.
- `NativeNetworkMonitor`: engine-owned default transport callback, explicitly unregistered at detach, no HTTP probes or reconnect logic.
- `NativeHostApplication` / `NativeCrashStore`: bounded private atomic last-crash record before chaining Android's prior handler; Dart performs durable append then compare-and-clear.

## Visual Provenance

Read `docs/visual-baseline/README.md`, `baseline.json`, and native audit before implementation. Layout references are old `MainActivityTrainingCardRendererController`, `MainActivityReadyResponsiveController`, `MainActivityPreviewTransitionController`, and `MainActivityHorizontalProgressController`. No business/controller Java was copied.

Three nonsecret bitmap assets were copied unchanged from old `app/src/main/res/drawable-nodpi`: `icon_heart.png`, `icon_water.png`, `icon_cicle.png`. Labels, SET text, dots and active windows are supplied by Dart. Optional private local audio/logo paths are executable capabilities; there is no remote media fallback.

Four original MP3s now live in `res/raw` and are exposed as private paths by `getPlaybackAssets()`. Their byte hashes are tested against the read-only source. Dart still selects cue boundaries and supplies cached course logos. See `PARITY_REVIEW.md` for integration blockers and exact crash/video evidence boundaries.

Portrait uses a 28/72 timer/state header, 16:9 fit-center single/double columns, station/reps/title overlays and active dimming. Landscape uses ring/state plus continuous progress. Fullscreen transitions use countdown ring, supplied title, legacy icons and animated two-track SWITCH arrows. Finish uses bounded local logo and supplied label. Small-view constraints prevent overlap; exact same-device visual parity is pending parent screenshot comparison.

## Boundaries Still Unverified

Real codec preparation/error/recovery, 6/8/10 concurrent streams, performance/endurance, OS permission/installer UI, signer extraction from actual APKs, package installation, engine-process death restoration and old/new screenshot equality require device acceptance. This worker did not install anything or touch the connected Sony device. Native lease data is deliberately process-local; after process death Dart must reconcile and submit a fresh plan.

This work does not establish complete visual or migrated legacy-case acceptance. Test counts here are new bridge/lifecycle boundaries, not additions to the paired 131-case business catalog.
