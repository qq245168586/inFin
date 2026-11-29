# Infini TV Flutter

Independent Flutter TV rebuild with a pure Dart shared business core and platform-native playback adapters. Existing `ai infini/apps/tv-android` is a read-only baseline.

Start with [development principles](docs/DEVELOPMENT_PRINCIPLES.md), [code map](docs/CODEMAP.md), [layer gates](docs/IMPLEMENTATION_STATUS.md) and [feature/test inventory](docs/testing/README.md).

## Implementation Status

Implemented layers include shared Dart session/sync/clock ownership, course compilation, HTTP/MQTT/private cache, diagnostics, Pigeon, native whole-page Android playback, and Flutter pairing/schedule/plan/settings/update pages. See the status document for actual verification and outstanding acceptance. This is an independent test application, not an automatic production replacement.

## Ownership

- Protocol worker: `contracts/`, `tools/define/`, `tests/define/` only.
- Acceptance worker: `docs/testing/`, `test_support/`, `tests/acceptance/` only.
- Course/timeline worker: `packages/tv_core/lib/src/course/`, `timeline/` and matching tests only.
- Policy/presentation worker: other `packages/tv_core/lib/src/` feature directories and matching tests only.
- Flutter worker: `lib/`, `test/`, `integration_test/` only, after bridge contracts are approved.
- Coordinator: repository/bootstrap/build configuration, bridge, integration, and gate verification.

No worker edits another owner's paths. Public APIs and protocol constants come from `contracts/tv_define.yaml`. The user authorized a local commit and independent Android test installation. Production binding, server changes, old-app replacement and production distribution are outside this task.

## Verification

Run `dart pub get --enforce-lockfile` in `contracts` and each package, then `flutter pub get --enforce-lockfile` at the root. Run `node scripts/verify.mjs --layer=all` for every implemented gate, or `--layer=core` for foundation checks without Android. Use Flutter 3.29.2 / Dart 3.7.2. Reports include per-package line/branch coverage and separately tracked legacy-case completion.

## Run On Android

```sh
flutter run -d <explicit-adb-serial>
node scripts/device-smoke.mjs <explicit-adb-serial>
```

Package `com.infini.tv.flutter` has independent storage and device identity. A fresh launch opens pairing/settings, with no built-in production URLs or credentials. Configure an HTTPS API base (including its API prefix) and WSS broker in Settings, or provision the declared environment keys in `contracts/generated/docs/`. Explicit secure backups are optional. Updates require matching package ID and signer; the old TV feed cannot replace this app.

The small bundled synthetic video is used only by `integration_test`; normal navigation never displays mock courses. Device smoke does not certify target-board multi-stream performance. Windows/iOS native hosts remain separate future work; shared Dart logic alone does not implement those platforms.
