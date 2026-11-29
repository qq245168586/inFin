# Course and timeline Dart migration

## Scope and status

**The approved parity fixes are complete and the scoped suite is green.** See
`REVIEW_FINDINGS.md` for the review findings, regression tests and explicit decision
to retain wider native Dart integer arithmetic instead of Java int32 wrapping.
The public model API remains stable. The coordinator reports the independent core
gate passed 90/90, raw/LCOV coverage 100%/100% for every required source file, and
strict lint passed. The coordinator has deleted the new Java module; the original
`apps/tv-android` remains untouched and available as the read-only baseline. This
worker performed no Java deletion. No unresolved critical blocker remains in this
scope; no further source changes are planned.

The user's pure-Dart business/runtime direction supersedes the older native-authority
rule for this migration. This worker implements only course models, effective screen
filtering, the legacy planner and training-progress rules. Runtime authority, real
playback evaluation, platform adapters, transport, decoding and Flutter UI remain out
of scope. There are no new Android or Flutter imports/dependencies in these files.

Source API is stable: all model constructors use named optional/default parameters;
Java nested model classes are top-level Dart classes. `TvScheduleItem` and its top-level
`ScheduleDisplayFields` are available from `src/course/model/tv_schedule_item.dart`.
`CourseScript` and its nested-model equivalents are in `src/course/model/course_script.dart`.
The planner's private nested `EffectivePodScreen` becomes private `_PlannerScreen` to
avoid confusing it with the distinct public screen-filter model.

No Java files were removed or modified by this worker. The old Android repository
was read-only. Package manifests, generated contracts, exports, integration tooling,
AOT smoke and other workers' code were not edited. Java cleanup was completed by
the coordinator after independent integration and parity review.

## Exact tests and evidence

The final scoped suite is **47/47 passed**, with no skipped tests:

- 15 migrated legacy methods: `LEG-SCREEN-001..002`, `LEG-TIMELINE-001..006`,
  `LEG-PROGRESS-001..007`. These are the owned subset of the 38-method native batch.
- 17 preserved native boundary methods: `G1_MODEL_001..003`, `G1_SCREEN_001`,
  `G1_TIMELINE_001..013`.
- 5 added characterization cases: `DART_MODEL_001`, `DART_TIMELINE_001..004`.
  These do not count as additional migrated legacy cases or completed features.
- 9 parity regressions: `DART_TEXT_001..002`, `DART_MODEL_002..004`,
  `DART_SCREEN_001`, `DART_TIMELINE_005..007`.
- 1 approved migration-difference test: `DART_TIMELINE_008` preserves the wider
  integer total 2147483648 rather than reproducing Java's negative int32 overflow.

`test-map.json` contains all exact ungrouped Dart test titles and repository-relative
candidate source paths. `legacy-test-map.json` and `boundary-test-map.json` separate
the 15 legacy identities from the 32 boundary/characterization identities. Historical
source SHA-256 values were checked against the actual read-only Android test files.
Historical baseline execution is retained in `docs/native-implementation/`; this
worker did not rerun or fabricate a new Android/JVM baseline execution.

Evidence sequence:

1. `setup-attempt.log`: a fixture helper named `group` collided with package:test.
   This is a setup failure, not valid Red evidence.
2. `red.log` and `red-run.json`: runnable model shells and behavior stubs, 32 tests,
   **27 behavioral failures / 5 passes**, no compilation or load errors. Already
   correct model normalization/empty-input cases were not forced to fail.
3. `green.log` and `green-run.json`: original 32 tests passed after implementation.
4. `refactor.log` / `coverage-final/`: 36 passed after extra characterization and
   formatting; retained as the pre-resource-move checkpoint.
5. `resource-refactor.log` / `coverage-resource-final/`: pre-review 37 passed, including
   an independent literal map oracle for all ten timeline display resources.
6. `tests.jsonl` and `test-results.json`: actual JSON reporter output; all 37 mapping
   titles were matched exactly once to successful non-skipped executions.
7. `analyze.log` and `analyze-run.json`: scoped `dart analyze --fatal-infos` result.
8. `parity-red.log`: ten added tests ran before fixes, **9 real behavioral failures
   / 1 pass**, no compilation errors. The wider-integer characterization already
   passed; its implementation was not intentionally broken to manufacture Red.
9. `parity-green.log` and `parity-refactor.log`: **47/47 passed** after planner and
   shared-whitespace fixes; final coverage is in `coverage-parity-final/`.
10. `parity-tests.jsonl` and `parity-test-results.json`: final machine results with
    all 47 exact test-map titles verified once; `parity-analyze.log` is the final
    fatal-infos analysis including `common/text_normalization.dart`.

The initial five Red passes were `G1_MODEL_001`, `G1_MODEL_003`, `LEG-SCREEN-001`,
`G1_TIMELINE_005`, `G1_TIMELINE_006`. The five new cases characterize already-correct
behavior; no artificial Red was manufactured for them.

Final commands from `packages/tv_core`:

```sh
dart test test/course test/timeline --reporter=json --concurrency=1
dart run coverage:test_with_coverage --branch-coverage --out=../../docs/dart-migration/course-timeline/coverage-parity-final -- test/course test/timeline --reporter=expanded --concurrency=1
dart analyze --fatal-infos lib/src/common/text_normalization.dart lib/src/course lib/src/timeline lib/resources/legacy_timeline_text.dart test/course test/timeline test/support
```

`coverage-summary.json` reports the measured eight executable source files. All are
100% line and branch coverage: **359/359 lines, 128/128 branches**. These are Dart VM
coverage counters, not proof of all possible inputs or actual-player equivalence.
`lib/resources/legacy_timeline_text.dart` contains only static const strings, so the
VM emits no executable coverage record. It was moved out of `lib/src` at the
coordinator's explicit request; no business code is excluded or fake execution added.
The independent resource test validates literal values; coordinator owns the static
resource-only guard and complete source inventory gate.

## Preserved behavior and risks

- All timeline durations and offsets are integer seconds. Progress starts at formal
  training, excluding warmup/cooldown; the planner includes them.
- `G1_TIMELINE_004` preserves most-positive-work-segments selection, not longest
  duration. Equal counts retain the first screen. This is characterization only,
  not approval for authoritative runtime timing.
- A one-card grid SWITCH has legacy duration zero but can have a nonempty work
  timeline (`DART_TIMELINE_001`). A single-screen SWITCH uses pair work timings but
  waterfall duration (`DART_TIMELINE_002`). Both inconsistencies are preserved.
- SWITCH loops rotate pairs; they do not multiply by pair count. Rest and ending
  intervals freeze work progress; formal progress includes rests but not endings.
- The planner deliberately uses raw cards; the progress/screen models filter cards
  with no ID, action text or media. Java stable-sort ties are explicitly retained.
- An empty planner action sequence does not read null set configs. A null video
  group ID throws explicit `StateError`, retaining the Java failure outcome without
  silently matching a null link. Exception classes are platform-specific.
- Shared `trimLegacyWhitespace` removes boundary UTF-16 code units U+0000..U+0020
  using generated `TextCompatibilityPolicy.maxTrimmedCodeUnit`. It retains NBSP,
  Unicode spaces, surrogate pairs and interior controls. Model-specific null
  defaults remain at the call site. Policy modules reuse the same helper.
- Wider native Dart integer arithmetic is an explicitly approved migration
  difference. Work/duration sums beyond signed int32 do not wrap negative. This is
  not arbitrary-precision arithmetic or approval of unbounded external durations:
  the future runtime must validate duration bounds before accepting course data.
- Models retain mutable list aliases, including nullable collections/elements.
  `DART_MODEL_001` records that compatibility risk rather than silently freezing lists.
- Progress guards cover the old tested null course, null groups/pods/screens, missing
  links and empty lists. This is not a general schema validator. Nonempty lists with
  null set configs and incomplete planner inputs still violate legacy preconditions.
- Metadata only replaces missing/blank rotation; explicit nonblank whitespace is
  retained. Ending zero is explicit, negative ending uses a nonnegative fallback,
  and unknown ending has no duration. The planner still emits a finish for unknown.
- `DateTime` schedule values are stored unchanged. Parsing and timezone conversion
  belong to a future adapter, not an implicit model migration.

Actual playback runtime, device smoke, Android/Windows/iOS adapter reuse and UI
rendering are **not implemented or certified by this suite**. All mappings keep
`featureComplete: false`; the frozen feature catalog was not expanded.

## Changed source files

See `changed-files.json` for the final complete worker-owned file inventory and
`source-manifest.json` for hashes of the implementation, resource and test files.
The nine implementation/resource files are:

- `packages/tv_core/lib/src/common/text_normalization.dart`
- `packages/tv_core/lib/src/course/model/course_script.dart`
- `packages/tv_core/lib/src/course/model/tv_schedule_item.dart`
- `packages/tv_core/lib/src/course/screen/effective_pod_screen.dart`
- `packages/tv_core/lib/src/timeline/model/playback_step.dart`
- `packages/tv_core/lib/src/timeline/switch_pod_sequence.dart`
- `packages/tv_core/lib/src/timeline/timeline_planner.dart`
- `packages/tv_core/lib/src/timeline/training_progress_calculator.dart`
- `packages/tv_core/lib/resources/legacy_timeline_text.dart`

The nine test/support files are:

- `packages/tv_core/test/course/effective_pod_screen_test.dart`
- `packages/tv_core/test/course/model_boundary_test.dart`
- `packages/tv_core/test/course/text_normalization_test.dart`
- `packages/tv_core/test/timeline/parity_boundary_test.dart`
- `packages/tv_core/test/timeline/timeline_boundary_test.dart`
- `packages/tv_core/test/timeline/timeline_planner_test.dart`
- `packages/tv_core/test/timeline/training_progress_calculator_test.dart`
- `packages/tv_core/test/support/boundary_courses.dart`
- `packages/tv_core/test/support/course_script_fixtures.dart`
