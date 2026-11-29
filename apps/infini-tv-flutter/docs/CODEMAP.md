# Code Map

| Path | Responsibility | State |
| --- | --- | --- |
| `docs/application-integration/PUBLIC_IMPORT.md` | Public-source provenance, package-envelope and idle-plan regressions, current verification limits | Current integration record |
| `contracts/tv_define.yaml` | Single API/MQTT/policy/state source | Implemented |
| `contracts/lib/` | Generated `tv_contracts` pure Dart package | Implemented, Java generation removed |
| `tools/define/`, `tests/define/` | Generation/drift/literal checks and wire oracles | Implemented |
| `packages/tv_core/lib/src/course/` | Models and effective-screen rules | First batch implemented |
| `packages/tv_core/lib/src/timeline/` | Characterized helper timeline/progress/SWITCH, not actual evaluator | First batch implemented |
| `packages/tv_core/lib/src/playback/` | Pure layout and time formatting, no player | First batch implemented |
| `packages/tv_core/lib/src/sync/`, `http/` | Local-media/retry/header/fallback policies, no transport | First batch implemented |
| `packages/tv_core/lib/src/presentation/` | Display reducer, not session authority | First batch implemented |
| `packages/tv_core/lib/src/common/` | Explicit text compatibility normalization, no platform IO | Implemented |
| `packages/tv_core/lib/resources/` | Non-executable compatibility display strings, independently tested | Resource scope |
| `packages/tv_core/test/` | Legacy counterparts and boundary tests | Dart TDD |
| `docs/dart-migration/` | Current mappings and TDD evidence | Current evidence |
| `docs/native-implementation/` | Historical baseline/Java migration logs and hashes | Archive only, no executable Java core |
| `docs/testing/manifest.json`, `test_support/` | 27 Feature/131 Case inventory and original fixtures | Not feature completion |
| `scripts/verify-core.mjs`, `dart-evidence.mjs` | Dart tests/branch coverage/HTML | Implemented |
| `scripts/verify-portability.mjs`, `packages/tv_core/tool/` | Pure Dart AOT linkage smoke, not a performance benchmark | Implemented |
| `scripts/verify.mjs`, `case-progress.mjs` | Full gate and completion report | Implemented |
| `tests/tooling/`, `tests/acceptance/` | Hook/report/catalog safeguards | Implemented |
| `.githooks/`, `.github/workflows/` | All implemented checks | Local hook; remote CI not run |
| `packages/tv_runtime/` | Single Dart binding/session/checksum/heartbeat/clock owner | Implemented; race tests |
| `packages/tv_playback/` | Actual JSON codec, compiled stages, layouts and pure evaluator | Implemented; distinct from legacy helper |
| `packages/tv_infrastructure/` | Dio, mqtt_client, atomic storage, media integrity and diagnostic spool | Implemented; injected IO tests |
| `lib/application/` | Configuration, compatibility codecs, IO ports, native mapping, updates and composition | Integration/race tests |
| `pigeons/playback.dart`, `lib/platform/generated/` | Typed local bridge declaration and generated bindings | Pinned Pigeon; drift gate |
| `android/app/src/main/kotlin/com/infini/tv/flutter/platform/` | Whole-page playback, private files, installer, OS network and crash handoff | Platform execution only |
| `lib/features/`, `lib/presentation/` | Pairing/schedule/plan/settings/update, zh/en/ru and DPAD | Presentation; no transports |
| `integration_test/`, `scripts/device-smoke.mjs` | Explicit-device synthetic smoke and native captures | Not production/performance acceptance |
| `scripts/verify-package.mjs`, `verify-pigeon.mjs` | New-package coverage/inventory and isolated bridge generation checks | Commit/CI |
| `docs/native-audit/`, `docs/visual-baseline/` | Read-only source and visual inventories | No device verification |
| `docs/application-integration/LIVE_ACCEPTANCE_20261119.md` | Authorized live screen-role evidence, HTTP/session compatibility defects and limits | Separate from synthetic tests |

Current evidence and remaining acceptance: `docs/application-integration/` and the per-layer implementation directories. Windows/iOS hosts remain future work. Production operations and the old Android app remain outside the mutation boundary.
