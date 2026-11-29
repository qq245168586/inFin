# Development Contract

## Purpose and precedence

This independent rebuild prioritizes Android/Windows/future iOS reuse. Ordinary pages use Flutter; playback/system integration use platform adapters. Existing Android reference `503ce5ae47802228cb4c6a4d2170ccb3d0b927fc` remains unchanged and independently maintained.

The approved Dart revision supersedes Java-core/native-runtime ownership proposals. Companion requirement: `docs/requirements/REQ-20261119-tv-flutter-dart-shared-core.md`. `docs/native-implementation/` contains historical evidence, not build inputs or proof of Dart execution.

## Ownership and layering

1. Contracts: central definitions and independent wire fixtures.
2. Shared business: pure Dart models/rules, no Flutter/platform dependencies.
3. Shared runtime: one serialized Dart session/binding/sync/clock owner; transports and filesystem/player capabilities implement injected ports.
4. Platform execution: typed Pigeon adapters, playback hosts, lifecycle/resources. No duplicate course rules or session authority.
5. Flutter presentation: feature ViewModels project shared state.
6. Acceptance: matched old/new scenarios on identical hardware, then other platforms.

Pass the preceding gate before dependent implementation. Workers own disjoint paths; contracts/build integration have owners. Use feature directories, not numbered chunks or giant managers. Explain units, ownership and non-obvious business conditions in comments.

## Shared definitions

`contracts/tv_define.yaml` is the only manual API/MQTT/policy/state source. Generate `tv_contracts` and reference docs. API method/path/parameters/headers/body/response keys are centralized. Environment endpoints/credentials are injected, never public production defaults.

Distinct concepts with identical values retain distinct names. Unknown states never implicitly start playback. Compatibility aliases live in one codec. Server JSON/MQTT protocols do not change; Pigeon is a local bridge, not Protobuf server migration. Literal lint detects known values, not all possible magic numbers; review new literals and metadata.

UI text belongs to localization, visual values to design tokens. Existing helper labels are documented compatibility data until the actual evaluator/localization work, not new UI text to duplicate.

## TDD and provenance

1. Select stable Feature/Test IDs from the 27-feature/131-case catalog.
2. Freeze independent input/expected, fake clocks/transports/files/player observations and forbidden side effects.
3. Read the original Android behavior; record conflicts rather than approve bugs silently.
4. Write runnable failing Dart tests before implementation. SDK/compile errors are setup failures, not behavioral Red.
5. Implement Green, refactor and rerun affected gates.
6. Keep one-to-one legacy mappings distinct from new boundary tests and device smoke.

No duplicate Java business source remains in the new project. Historical hashes, original test excerpts and logs remain traceability only. Legacy `TimelinePlanner` is not the Activity evaluator; its tests cannot certify actual playback timing. `G1_TIMELINE_004` records most-segments selection, not a correct longest-duration specification.

## Runtime and playback boundary

The runtime is application-scoped, independent of Flutter pages and native Activities. Engine/host lifecycle and recovery require tests before playback integration.

- Server current session is authority; Dart applies it. MQTT triggers reconciliation, not queued starts.
- A serialized dispatcher owns transitions. Async results carry binding/session/generation context; stale results cannot restart terminated playback.
- Sync completion rechecks current. Monotonic progress is anchored to server time, not wall-clock jumps.
- Native executes a versioned plan/time anchor without per-frame bridge messages or per-tile Flutter views.
- Host detach releases views/players/callbacks, not transport/session state.
- Play validated local files only; physical screens 2/4 never require MP4 downloads. Downloads are bounded/deduplicated with no remote-play fallback.
- Preserve screen mapping, SWITCH rounds/cues, explicit row layout and per-Pod hydration.

HTTP/MQTT use locked Dio and mqtt_client behind shared Dart ports. No duplicate native communication/retry stack. Platform-only background work requires reviewed adapters/lifecycle tests. URL composition preserves the configured API prefix.

## Safety and verification

App ID `com.infini.tv.flutter` has separate storage, identity and update eligibility. No server/DB/web/old Android changes or production bindings/distribution. Independent device installation and local commits were authorized on 2026-11-19. Updates require checksum/size, matching package and signer, and explicit confirmation; old-feed automatic installs are rejected. Player-engine replacement is outside language migration.

```sh
pnpm install --frozen-lockfile
# First run dart pub get --enforce-lockfile in contracts and packages/tv_core.
flutter pub get --enforce-lockfile
node scripts/verify.mjs --layer=contracts
node scripts/verify.mjs --layer=core
node scripts/verify.mjs --layer=all
```

Use existing Flutter 3.29.2/Dart 3.7.2, never upgrade shared SDKs. `DART`, `FLUTTER_BIN`, `JAVA_HOME` select tools. Hooks/CI run all implemented checks, not future runtime/page acceptance.

Business coverage uses `package:coverage` line/branch data for all `packages/tv_core/lib/src` files. Generated declarations and UI are separate scopes. File floors: 85% line/75% branch; timeline and sync policy 90%/85%. Missing files/tests, skipped tests, absent/stale reports fail closed. HTML has actual counts and source hit/miss views; case-completion is separately tracked.

`lib/resources/legacy_timeline_text.dart` contains compile-time strings only, verified by independent literal tests and a strict no-executable-code guard. The VM emits no coverage points for these constants; no artificial denominator is assigned. LCOV is cross-checked against the raw VM line/branch records, and Dart's coverage-point counts are not directly compared with JaCoCo's instruction/branch metrics.

Synthetic Sony Android smoke has been run; see IMPLEMENTATION_STATUS.md. Target-board performance still requires profile/release on identical board/media/layout with 6/8/10 streams; capture APK/media hashes, decoder, drops, memory and endurance. No Dart/Java/C++ equivalence promise.
