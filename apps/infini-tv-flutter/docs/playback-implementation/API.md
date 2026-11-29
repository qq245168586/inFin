# Playback API handoff

Owned paths: `packages/tv_playback/**`, `docs/playback-implementation/**` only.
No root integration, contracts modification, native player, IO or session owner.

Public entry point: `package:tv_playback/tv_playback.dart`.

```dart
final codec = const CourseJsonCodec();
final course = codec.decode(rawCourseJson); // String -> tv_core CourseScript
final compiler = PlaybackCompiler(policy: PlaybackPolicy.standard);
final plan = compiler.compile(course, physicalScreen: 3);
final snapshot = const PlaybackEvaluator().evaluate(plan, elapsedMs: 42000);
final json = plan.toJson(); // local bridge-neutral, JSON-compatible DTO
final restored = PlaybackPlan.fromJson(json);
```

`PlaybackPolicy.standard` and `.contracts()` use generated tv_contracts values.
`PlaybackCompiler()` selects standard policy. Explicit custom policy remains
available. `const CourseJsonCodec()` is the standard codec, with CourseFields
directly referenced; no giant field mapping or CourseJsonKeys is necessary.

Plan fields: schemaVersion, courseId/courseName/courseVersion, physicalScreen,
logicalScreen, informationOnly, stages, preview, coursePlan, totalMs,
trainingStartMs/trainingTotalMs, warnings. Stages have stable index ID, startMs,
durationMs, countdownEndMs, phase, podIndex, roundIndex/setIndex, and `view`.
The stage exposes convenience getters label/cue/tiles/rowLayouts/fullScreen and
countdownDurationMs. `PlaybackView` fields are layout, label, stageLabel,
secondaryText, cue, fullScreen, work, tiles, rowLayouts, activeTileIndex,
waterfallWindowStart, completedDots/totalDots. Stage intervals are
half-open. Finish is a zero-duration terminal stage at totalMs. Negative elapsed
clamps to zero; elapsed beyond total clamps to finish. Transitions have already
been split into first-third and tail stages with one countdownEndMs. Do not
split them again. `fullScreen` is the complete per-stage decision; information
screens keep transitions full-screen for their entire duration. Pause/clock/seek authority
belongs to the caller; evaluating never emits side effects.

Tiles contain action identity/name, media identity (opaque original cache key,
not a playable source), station label, reps text, one-based row/column and source
index. Waterfall tiles contain only the visible window (local rows 1..windowSize),
while activeTileIndex/sourceIndex refer to the complete repeated action sequence.
Grid tiles contain all display cards, not just the active SWITCH pair.
The host must resolve media identity through a verified-local-file port;
no remote fallback is authorized. Information screens 2/4 have no video tiles.
Portrait 1/3/5 maps to logical 1/2/3; info 2/4 evaluates logical 1 as old Activity.

Preview is separate from timed stages. Portrait uses only the first pod, whereas
information preview searches the first playable pod. Course-plan sections keep
order, with portrait one column and landscape alternating two columns.

Production timing follows actual Activity controllers, NOT TimelinePlanner.
Global progress duration and per-screen rendering duration can disagree. The
compiler preserves global cutoff and explicit idle gaps and records warnings;
it does not silently choose longest duration or repair waterfall multi-set bugs.

Integration status: API implemented; all 33 package tests, strict analysis and
per-file coverage gates pass. Current evidence is in results.json and coverage.html.
`previewRemainingMs` preserves information-screen
preview countdown. Native finish return delay belongs to the adapter; do not add
it to totalMs or trainingTotalMs. Root dependency and native typed DTO conversion are
coordinator-owned. No package consumer should interpret a Green unit run as
device/playback/performance acceptance.
