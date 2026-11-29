# Production Playback Implementation

Implemented package: `packages/tv_playback`, pure Dart 3.7.2; depends on tv_core
and generated tv_contracts, with no Flutter, IO, network, player or clock owner.
Public usage and precise native mapper fields: [API.md](API.md).
No commits or changes outside the two assigned paths were made by this worker.

## What runs

* Raw JSON codec follows repository parser field defaults, optional duration
  sentinels, numeric coercion, target aliases, playable-card filtering and the
  distinct repository/message course-plan dialects.
* Compiler follows actual Activity TrainingState/TrainingTimeline/TrainingLayout
  controllers. It does not call TimelinePlanner or TrainingProgressCalculator.
* Warmup/workout ready, warmup, station/SWITCH work and rests, station/zone moves,
  per-pod hydration, cooldown-ready FINISH, cooldown and terminal finish.
* Independent physical 1/3/5 projections, metadata-only 2/4, grid rows 1..5 with
  one/two columns and mixed layouts, visible waterfall windows, preview and
  alternating landscape course-plan columns.
* Immutable versioned plan, typed JSON round-trip, contiguous half-open stages,
  transition-head/tail compilation, exact elapsed-ms lookup and ceil countdown.

Local media identity is an opaque cache lookup key. The compiler never resolves
it into a path or attempts playback. The native adapter must require verified
local files; an unresolved key is not authorization for remote fallback.
Transition cue is semantic display data, not an automatic sound effect. Native
audio playback/deduplication, textures, dimensions, animations, host lifecycle,
finish-return delay, and session/pause/clock authority remain outside this package.

## Verification

Run from repository root:

```sh
node docs/playback-implementation/verify.mjs
```

The runner executes analysis, all package tests, and real VM branch coverage;
it cross-checks LCOV against raw VM data and inventories every `lib/src` file.
Per-file floors: 85% line / 75% branch; compiler/rules/evaluator: 90% / 85%.
No business coverage exclusions. Pure constant display resources have no VM
executable points; their exact values are separately asserted.

Results: [coverage.html](coverage.html), [results.json](results.json),
[tests.jsonl](tests.jsonl), [coverage.json](coverage.json), [lcov.info](lcov.info).
Final package run: 33/33 tests, clean strict analysis, 884/886 executable lines
(99.77%) and 202/205 VM branch points (98.54%); all per-file floors pass.
Generated-definition literal lint also passes. No outstanding contracts requests.
These are Dart unit/characterization results, NOT paired native execution or
completion of catalog device cases. The old checkout is unnecessary to run tests.

## Test-First Evidence

* `red.log`: initial 10 tests load, then fail on stubbed codec. An earlier fixture
  syntax error was setup-only and is not counted as behavioral Red.
* `green.jsonl`: original 10 tests pass without changing the expected fixtures.
* `boundary-red.log`: independent subtitle case exposes missing station context;
  implementation fixed, not the oracle.
* `coercion-red.log`: numeric string overflow incorrectly wrapped; codec fixed
  to Android's double-to-int clamp, while integer JSON Number keeps intValue.
* `rotation-red.log`: final native-source checks expose raw rotation case and
  missing information-screen idle label. Both are fixed. Rotation validation
  consumes the generated allowed values and default from CoursePolicy.
* `tests.jsonl`: final expanded regression suite after formatting/resource and
  generated-field refactors. See machine report for the current exact counts.

## Known Controller Conflicts

| Behavior | Preserved outcome |
| --- | --- |
| Global progress chooses most positive work segments, not longest duration | Ties keep first logical screen. Local stage stream is clipped to global training total or padded with explicit idle. `screen-duration-mismatch` warnings expose divergence. |
| Waterfall duration includes every set but actual evaluator uses first set only | First-set action/rest rendering is preserved; remaining declared duration becomes idle with zero countdown. Warning `waterfall-multiple-sets`. |
| SWITCH loopCount counts rounds, not pairCount times rounds | Round N selects N modulo pairCount; A-work/stationRest/B-work, optional setRest, then stationRest between rounds. Final set rest omitted. |
| Odd SWITCH tail and one-card SWITCH | Odd final card stays displayed but never becomes active. Single-card pod duration is zero, although preview can use station fallback. |
| Empty display screen on multi-screen group | Progress screen provides timing with message-only running stages; ending may preview next display screen, or current progress screen if next is null. |
| Portrait versus information preview | Portrait inspects only first pod. Info searches first playable logical-1 pod. Info never serializes video tiles. |
| Cooldown-ready renders FINISH | It remains a timed readyCooldown phase labelled FINISH before cooldown, not the final terminal. Terminal has zero duration. |
| Ending HYDRATE/MOVE_ZONE only | Missing endingSeconds falls back to metadata. Explicit zero/negative parsed value disables ending. Unknown ending adds no invented finish time. |
| stationRules | Repository parser ignores it. Timing and normalized codec output do not invent support for its presentation fields. Training panel metadata remains in CourseScript for the UI owner. |
| Rows | Layout normalization fills missing explicit rows with single columns, trims excess rows to card count, and does not impose a new five-row cap. Five-row cases are tested. |

Warnings are descriptions of observed legacy behavior, not approvals or repairs.
Overflow across enormous raw workloads and hardware resource limits are not
certified by these synthetic unit fixtures. Any intentional change to these
semantics needs a versioned specification and independently updated fixtures.

## Source and Case Map

Source provenance and hashes: `source-manifest.json`. Actual methods used:

| Source controller | Methods / responsibility |
| --- | --- |
| RepositoryCourseParser / RepositoryTrainingParser | parseCourseScript, readOptionalNonNegativeSeconds, parseWaterfallSection, parseVideoGroups, parsePods, readVideoCardTarget |
| TrainingTimeline | buildSwitchPodRunningState, buildStationPodRunningState, buildPodEndingState, isInFirstTransitionThird |
| TrainingState | buildTrainingPlaybackState, buildEmptyScreenTransitionState, buildWaterfallPodRunningState, buildPlaybackContext |
| TrainingLayout | materializePodScreen, getPodDurationSeconds, getPodEndingDurationSeconds |
| HorizontalWorkTimeline / HorizontalSchedule | materializeProgressPodScreen, countHorizontalProgressWorkSegments, getCourseTotalSeconds, refreshPlayback |
| ReadyResponsive / Base | ready defaults, section presence guards, ready presentations |
| PreviewTransition / RemotePlayback | showVerticalPreviewState, buildPreviewTrainingState, showHorizontalPreviewState |
| WaterfallPlayback / TrainingCardRenderer | window start, visible rows, grid row/column order, target display |
| CoursePlan | message dialect and landscape alternating columns |

| Existing catalog | New independent package cases (not claims of paired completion) |
| --- | --- |
| COURSE-01 / FEAT-TV-SCREEN | PB-SCREEN, PB-EMPTY-SCREEN, PB-PREVIEW |
| COURSE-02 / FEAT-TV-LAYOUT | PB-LAYOUT, PB-ROWS, PB-DTO-FACADE |
| COURSE-03 / FEAT-TV-SWITCH | PB-SWITCH-6/8/10, PB-SWITCH-ODD, PB-TRANSITION |
| COURSE-04 / FEAT-TV-TIMELINE | PB-ENDING, exact multi-pod boundary assertions |
| COURSE-05 | stationRules is ignored by actual repository parser, not newly implemented display support |
| COURSE-06 / FEAT-TV-TIMELINE/WATERFALL | PB-NORMAL, PB-WATERFALL, PB-ZERO-WARMUP, PB-DEFAULTS, PB-MISMATCH |
| FEAT-TV-PLAN | PB-PLAN-CODEC, course-plan column assertions |
| BRIDGE-01 (pure DTO only) | PB-DTO, PB-DTO-REJECT; actual typed/native bridge not executed here |

Root manifests, scripts and catalog counts are coordinator-owned and unchanged
by this worker. Existing LEG-TIMELINE tests target a different helper and are not
used as the oracle or counted again as production playback acceptance.
