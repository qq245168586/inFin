# Post-evidence parity review and resolution

The independent policy reviewer reported these cases after final mapped evidence
was collected. They inspected the old Java implementation and probed its existing
baseline JVM classes against the Dart library. This worker additionally checked the
corresponding source paths. The original 15 LEG input/oracle pairs remain intact.

These were additional migration gaps, not failures of the original 37 mapped tests.
The user approved scoped fixes plus an explicit wider-integer migration difference.
The table below retains the observations **before** those fixes for provenance.

| Case | Java observation | Dart observation before fixes | Source |
| --- | --- | --- | --- |
| Non-SWITCH planner, empty cards and null sets | One FINISH step; no set access because no action loop executes | Eager `setConfigs!` throws | `packages/tv_core/lib/src/timeline/timeline_planner.dart` |
| Planner encounters group with null ID | Null receiver on `group.id.equals(...)` throws | Nullable equality accepts/skips it instead of throwing | `packages/tv_core/lib/src/timeline/timeline_planner.dart` |
| Card ID is NBSP-only, work is 10 seconds | Java trim retains NBSP; card contributes 10 seconds | Dart trim removes NBSP; card contributes 0 seconds | `packages/tv_core/lib/src/course/screen/effective_pod_screen.dart` |
| Card ID is NUL-only, work is 10 seconds | Java trim removes NUL; card contributes 0 seconds | Dart trim retains NUL; card contributes 10 seconds | `packages/tv_core/lib/src/course/screen/effective_pod_screen.dart` |
| Work total 2147483647 + 1 | Java int wraps to -2147483648 | Dart native int yields 2147483648 | `packages/tv_core/lib/src/timeline/training_progress_calculator.dart` |

Trim compatibility also affects metadata rotation's blank check, VideoCard target,
and every ScheduleDisplayFields string. Java String.trim removes code units at or
below U+0020, unlike Dart's Unicode-oriented trim. Fixing only the card filter would
leave these model boundaries inconsistent.

## Resolution

- `DART_TIMELINE_005`: moved set-config access inside the action loop. Empty cards
  with null sets now produce only FINISH for single/grid and NORMAL/SWITCH inputs.
- `DART_TIMELINE_006`: null group IDs now throw `StateError` before comparison,
  preserving the Java failure outcome for both null and non-null lookup IDs.
- `DART_TEXT_001..002`, `DART_MODEL_002..004`, `DART_SCREEN_001`,
  `DART_TIMELINE_007`: the shared `trimLegacyWhitespace` uses the contract-owned
  inclusive code-unit boundary, not Dart trim. Every owned trim caller now uses it.
  Tests cover all U+0000..U+0020, NBSP, EM SPACE, BOM, interior NUL and surrogate
  pairs. Existing caller-specific null normalization is unchanged.
- `DART_TIMELINE_008`: by explicit user instruction, timing arithmetic does **not**
  reproduce int32 overflow. Native Dart totals safely represent 2147483648 in the
  demonstrated case. This is a deliberate difference, not exact Java parity.
  Future authoritative runtime input validation must enforce duration bounds;
  this patch adds no decoder/schema layer and makes no arbitrary-precision claim.

Real TDD evidence is in `parity-red.log` (9 behavioral failures, 1 already-passing
approved-difference characterization), `parity-green.log` and `parity-refactor.log`
(47/47 scoped tests pass). Both this worker and the policy worker captured their
whitespace Red before the shared implementation was enabled. The policy owner was
notified READY after the helper and all 47 scoped tests passed.

Known old inconsistencies already preserved and explicitly tested are separate:
most-segment screen selection, the single-card SWITCH duration/work mismatch, and
single-screen SWITCH pair timings versus waterfall duration. DateTime versus
LocalDateTime remains a future adapter/timezone contract question, not a demonstrated
defect in an implemented scheduler.

Status: approved fixes complete, public model API stable. Wider timing integers
are the explicit accepted migration difference; other known legacy mismatches
remain untouched. The coordinator subsequently reported its core gate 90/90,
raw/LCOV coverage 100%/100% and strict lint passing, then deleted the new Java
module. The original Android baseline remains untouched. This worker performed
no deletion or additional source changes; no critical blocker remains in scope.
