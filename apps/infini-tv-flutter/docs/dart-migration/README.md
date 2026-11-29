# Shared Dart Migration

## Completed scope

The previously implemented Java business batch is now pure Dart in `packages/tv_core`; protocol/API definitions are the `tv_contracts` package. No hand-written Java business module or Gradle `:tv-core` dependency remains. Flutter's generated Android glue and Kotlin host are platform scaffolding, not duplicate business.

The old Android project is unchanged and remains the separately maintained reference. Only its source-test provenance, hashes and historical logs remain here, not an active Java implementation. Prior `docs/native-implementation/` results are archived evidence and are not current build commands or Dart measurements.

## Evidence

- 90/90 shared business tests: 38 original legacy counterparts + 52 boundaries (all 27 previous boundaries retained).
- 18 executable business files: 576/576 lines, 211/211 Dart VM branch coverage points. Raw VM evidence is cross-checked against LCOV. Generated constants/constant-only resources have separate tests, not artificial executable lines.
- 16 unique contract tests, 10 catalog/mapping checks, 24 tooling tests and 2 Flutter linkage tests.
- Full 12-step gate includes pure Dart AOT smoke and Android scaffold build/lint. Reports: `outputs/test-results/<run>/index.html`, with immutable per-run `dart-coverage/` HTML/source views, counts and raw evidence.
- Current catalog completion: 38/131 paired unit cases; all device/paired smoke remains not-run. Boundary count is not additional legacy-feature completion.
- TDD: [course/timeline](course-timeline/README.md), [policies/presentation](policies-presentation/README.md), [contracts](contracts/README.md), tooling Red logs and regression tests.

## Reviewed compatibility boundaries

- Preserve U+0000..U+0020 trimming via one pure Dart helper and central threshold. NBSP/NUL cases cover models, card validity/timing, media paths, headers and retry input.
- Empty cards must not eagerly dereference absent set configuration. Malformed null group IDs fail explicitly instead of silently matching.
- Normal timing outputs preserve frozen fixtures. Course time accumulation deliberately does not reproduce Java int32 wrapping into negative values at extreme durations; the upcoming codec/runtime must bound duration inputs. This is not a database or API change.
- Retry-only integer conversion compatibility has separately named widths; it is not the course duration policy.
- Legacy most-work-segments selection and single-card/SWITCH inconsistencies are characterized, not approved specifications for the real playback evaluator.
- `DateTime` timezone decoding remains future adapter work; field transfer tests do not establish scheduling timezone correctness.

## Architecture and next layer

Shared Dart owns future course/session/sync/clock business and one transport stack. Native adapters own actual player/system execution. Pages and native hosts cannot create duplicate session state owners. Plans/time anchors cross the bridge; video frames and per-frame UI updates do not.

Still pending: real playback evaluator, application runtime and transport adapters, Pigeon, native playback host, Flutter pages, Windows/iOS hosts, real hardware/focus/visual/performance verification. This migration does not turn the scaffold into a usable TV replacement.

No commits, push, production changes, installation or release were performed.
