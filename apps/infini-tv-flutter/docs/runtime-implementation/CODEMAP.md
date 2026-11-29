# Runtime Code Map Fragment

This fragment is integration-owned input to root `docs/CODEMAP.md`; this worker
does not edit root documentation or other owners' paths.

| Path | Responsibility | State |
| --- | --- | --- |
| `packages/tv_runtime/lib/tv_runtime.dart` | Public portable Dart API | Implemented |
| `packages/tv_runtime/lib/src/runtime.dart` | Single application coordinator: lifecycle, identity, session reconciliation, heartbeat/checksum pipelines, request leases, subscriptions, persistence ordering | Implemented |
| `packages/tv_runtime/lib/src/clock.dart` | Monotonic server RTT anchor, elapsed computation, injectable scheduler, pure Dart Timer/Stopwatch adapters | Implemented |
| `packages/tv_runtime/lib/src/models.dart` | Immutable DTOs, binding validation, contract-derived policy defaults and projections | Implemented |
| `packages/tv_runtime/lib/src/ports.dart` | Async identity/current/heartbeat/schedule/offline ports with scoped contexts | Implemented |
| `packages/tv_runtime/test/` | Fake monotonic clock, manual async completions, races, boundaries, DTO and scheduler tests | Executed |
| `docs/runtime-implementation/API.md` | Composition contract and deliberate legacy corrections | Current |
| `docs/runtime-implementation/verify.mjs` | Owned test/analyze/VM coverage evidence and HTML generator | Executable |
| `docs/runtime-implementation/boundary-test-map.json` | Exact candidate test identities; catalog IDs where directly covered | Generated from successful test events |

No concrete network/filesystem adapter, course evaluator, UI, native or player
implementation exists in this package. Those are separate owners' responsibilities.
