# Source Provenance

## Native reference

- User-authorized source: companion repository `ai infini/apps/tv-android`.
- Reference commit: `503ce5ae47802228cb4c6a4d2170ccb3d0b927fc`.
- Inspected working-tree source: 174 files under `app/src`.
- Source fingerprint before and after the foundation migration: `a390bf78f384115519d87ab554cd401ecea4728df3d9cd2e498a8eb9bb672b82`.
- Fingerprint algorithm: sort original repository-relative paths; SHA256 of each `path + NUL + file bytes + NUL` in order.
- This is not an APK hash or a device baseline. No original source files were modified.

## Migration evidence

`docs/native-implementation/gate1-evidence.mjs` records the explicitly selected legacy source/test mapping. `legacy-test-map.json` maps 38 original methods to candidate methods and stable LEG IDs. Baseline, Red, Green and refactor evidence includes source hashes and actual command results. The baseline runner reads the old checkout only when explicitly invoked; routine builds/tests use independent new source files and declared dependencies.

Production methods preserve the characterized behavior while moving to feature packages and replacing protocol/policy literals with generated declarations. The isolated baseline copy of `EffectivePodScreen` removes unused Android imports only. Display label compatibility strings are centralized separately from protocol values. Differences and unverified production paths remain documented rather than silently labeled equivalent.

The feature catalog also retains reviewed test/helper and requirement snapshots under `test_support/source-snapshots/`. Production credentials/configuration and real user datasets are not migration fixtures.

## Licensing and dependencies

No project license/notice file was found by the scoped search of `apps/tv-android`. This document does not assign a new open-source license to that code. Public redistribution requires retaining the user's applicable ownership/license terms. Third-party code is resolved through Pub, Gradle or pnpm with its own license; generated Pigeon code will retain the generator's notices when that layer is implemented.

Do not copy old `ServerConfig`, signing files, device identity, cached media or production tokens. New HTTP/MQTT configuration is injected, and package/update identity stays separate from the old application.
