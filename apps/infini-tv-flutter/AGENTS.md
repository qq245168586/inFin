# Repository Instructions

Read `docs/DEVELOPMENT_PRINCIPLES.md`, `docs/IMPLEMENTATION_STATUS.md`, `docs/CODEMAP.md` and affected feature/case records before editing.

- Independent cross-platform TV rebuild. Companion native Android app is read-only. No production/database/signing/update-feed changes.
- Shared business is pure Dart in `packages/tv_core`; declarations are the pure Dart `contracts` package. Do not restore a Java/Kotlin duplicate of course, timeline, session or transport policy. Native code is platform glue/playback/system execution only.
- Proceed layer by layer with disjoint worker paths. Contracts and integration have explicit owners; do not edit another worker's files without handing off ownership.
- All API/MQTT/protocol/policy declarations are manually maintained only in `contracts/tv_define.yaml`. Generate Dart definitions, never repeat wire values/thresholds in features or edit generated files. UI text/design resources have separate owners.
- Stable Feature/Test IDs, independent input/mock/expected and tests before implementation. Record real Red/Green/Refactor. Never change the oracle to make the candidate pass. Original Java test excerpts are provenance, not a retained business implementation.
- Future Dart runtime exclusively owns session/sync/clock decisions and one HTTP/MQTT/heartbeat stack. Native hosts execute versioned plans and clock anchors; no second business owner, video-frame bridging or per-tile platform views.
- Commit/CI: `node scripts/verify.mjs --layer=all`. Includes all implemented Dart tests/coverage, contracts, analysis, Android scaffold build/lint and Flutter linkage tests. Pure core can run `--layer=core` without Android. These checks do not certify the full app.
- Missing tests, incomplete features and device smoke stay not-run. No performance equivalence claims without measurements.
- Update requirements, code map, case mapping and risks. No commits/push/installs/releases unless requested. No bypassing checks or upgrading shared SDKs to pass tests.
