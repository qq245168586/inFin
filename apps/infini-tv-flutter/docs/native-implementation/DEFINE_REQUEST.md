# Gate 1 Define Request

2026-11-19. Owner: Carson/coordinator. Native worker does not edit contracts or generated files.

Existing generated symbols cover TimelineStage, TransitionCue, PodEnding, StationFlow,
ScreenMapping, MediaRetryPolicy, Headers and HttpValues. Additional legacy policy symbols
requested before Green and now supplied by Carson with the names below:

| Proposed Java symbol | Legacy value | Source relative to old com/infini/tv | Meaning |
| --- | --- | --- | --- |
| CoursePolicy.DEFAULT_ROTATION_TYPE | REGION | model/CourseScript.java Metadata constructor | Missing/blank rotation fallback, not stationFlow |
| MediaRetryPolicy.MAX_BACKOFF_EXPONENT | 4 | repository/MediaDownloadRetryPolicy.java delayMs | Legacy shift exponent cap; without Retry-After, delay caps at 16000ms, not 30000ms |
| TrainingLayoutPolicy.VIDEO_ASPECT_WIDTH | 16 | util/TrainingLayoutCalculator.java | Video row aspect denominator |
| TrainingLayoutPolicy.VIDEO_ASPECT_HEIGHT | 9 | util/TrainingLayoutCalculator.java | Video row aspect numerator |
| TrainingLayoutPolicy.COMPACT_ROW_THRESHOLD | 5 | util/TrainingLayoutCalculator.java calculateRowGap | Dense row spacing threshold |
| TrainingLayoutPolicy.MEDIUM_ROW_THRESHOLD | 3 | util/TrainingLayoutCalculator.java calculateRowGap | Medium row spacing threshold |
| TrainingLayoutPolicy.LEGACY_SINGLE_COLUMN_CARD_COUNT | 3 | util/TrainingLayoutCalculator.java normalizeRowLayouts | Legacy three-card fallback uses single column |
| TrainingLayoutPolicy.DOUBLE_COLUMN_COUNT | 2 | util/TrainingLayoutCalculator.java | Allowed double-column row width |
| TimelinePolicy.SWITCH_PAIR_CARD_COUNT | 2 | util/SwitchPodSequence.java and timeline/progress | AB pair width; loopCount remains rounds, not number of pairs |

Logical screen count derives from ScreenMapping.LOGICAL_TO_PHYSICAL.size(); no duplicate
count define is requested. Seconds/minute and milliseconds/second use JDK TimeUnit.
URI schemes are standard syntax, not private protocol constants. Existing legacy title
fragments (BREAK/REST/SWITCH A/etc.) and countdown formatting are display text, preserved
verbatim for parity, not redefined as wire values; localization is outside Gate 1.

No private endpoint or ServerConfig value is required. The implementation uses
ApiDeclarations.Headers and TvDefine.HttpValues; it does not invent a MediaDownload API
declaration. No HTTP client or route is implemented here.

Final status: all nine symbols consumed from generated definitions. Independent test
oracles use the owner's narrowly scoped native/tv-core/src/test/ lint allowance.
LegacyTimelineText.java is the user-approved centralized compatibility display resource,
not protocol data; production define lint passes without exempting the timeline package.
MOVE_ZONE ending comparisons use PodEnding; overlays use TransitionCue, despite equal
wire strings. No unresolved new-define request remains for this migration scope.
