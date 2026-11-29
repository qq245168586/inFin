import 'package:test/test.dart' hide group;
import 'package:tv_core/resources/legacy_timeline_text.dart';
import 'package:tv_core/src/course/model/course_script.dart';
import 'package:tv_core/src/timeline/switch_pod_sequence.dart';
import 'package:tv_core/src/timeline/timeline_planner.dart';
import 'package:tv_core/src/timeline/training_progress_calculator.dart';
import '../support/boundary_courses.dart';

void main() {
  test(
    'DART_TIMELINE_004 legacyTimelineDisplayResourcesRetainLiteralValues',
    () {
      expect(
        {
          'break': LegacyTimelineText.breakSuffix,
          'moveZone': LegacyTimelineText.moveZoneSuffix,
          'finish': LegacyTimelineText.finishSuffix,
          'action': LegacyTimelineText.actionSeparator,
          'rest': LegacyTimelineText.restSuffix,
          'switchA': LegacyTimelineText.switchASeparator,
          'switchAToB': LegacyTimelineText.switchAToBSuffix,
          'switchB': LegacyTimelineText.switchBSeparator,
          'switch': LegacyTimelineText.switchSuffix,
          'nextStation': LegacyTimelineText.nextStationSuffix,
        },
        {
          'break': ' / BREAK',
          'moveZone': ' / MOVE ZONE',
          'finish': ' / FINISH',
          'action': ' / ',
          'rest': ' / REST',
          'switchA': ' / SWITCH A / ',
          'switchAToB': ' / SWITCH A TO B',
          'switchB': ' / SWITCH B / ',
          'switch': ' / SWITCH',
          'nextStation': ' / NEXT STATION',
        },
      );
    },
  );
  test('DART_TIMELINE_001 singleCardSwitchRetainsLegacyDurationMismatch', () {
    final c = one(
      2,
      'SWITCH',
      'FINISH',
      0,
      1,
      4,
      [card('a', 'A', '')],
      [const PodSetConfig(workSeconds: 10)],
    );
    expect(TrainingProgressCalculator.getTrainingTotalSeconds(c), 0);
    expect(starts(c), [0]);
    expect(
      TrainingProgressCalculator.getWorkTotalSeconds(
        TrainingProgressCalculator.buildHorizontalWorkTimeline(c),
      ),
      10,
    );
  });
  test(
    'DART_TIMELINE_002 waterfallSwitchKeepsPairTimingsAndWaterfallDuration',
    () {
      final c = one(
        1,
        'SWITCH',
        'FINISH',
        0,
        1,
        4,
        [card('a', 'A', ''), card('b', 'B', ''), card('c', 'C', '')],
        [const PodSetConfig(workSeconds: 10)],
      );
      expect(starts(c), [0, 14]);
      expect(TrainingProgressCalculator.getTrainingTotalSeconds(c), 38);
      expect(
        TrainingProgressCalculator.getWorkTotalSeconds(
          TrainingProgressCalculator.buildHorizontalWorkTimeline(c),
        ),
        20,
      );
      final timing = WorkTiming(
        realStartSeconds: -5,
        workStartSeconds: -4,
        durationSeconds: -3,
      );
      expect(
        [
          timing.realStartSeconds,
          timing.workStartSeconds,
          timing.durationSeconds,
        ],
        [0, 0, 0],
      );
      final screen = ProgressPodScreen(rule: const PodScreen());
      expect(screen.videoCards, isEmpty);
    },
  );
  test('DART_TIMELINE_003 plannerKeepsStableOrderForZeroDurationTies', () {
    final base = one(
      2,
      'NORMAL',
      'UNKNOWN',
      0,
      1,
      0,
      [card('a', 'A', ''), card('b', 'B', '')],
      [const PodSetConfig()],
    );
    final c = CourseScript(
      metadata: base.metadata,
      videoGroups: base.videoGroups,
      pods: base.pods,
      warmup: const WaterfallSection(
        title: 'warmup',
        items: [WaterfallItem(actionName: 'Warm', cue: 'W')],
      ),
      cooldown: const WaterfallSection(
        title: 'cooldown',
        items: [WaterfallItem(actionName: 'Cool', cue: 'C')],
      ),
    );
    final steps = TimelinePlanner().build(c);
    expect(steps.map((s) => s.stage).toList(), [
      'WARMUP_WATERFALL',
      'POD_FINISH',
      'COOLDOWN_WATERFALL',
      'POD_WORK',
      'POD_WORK',
    ]);
    expect(steps.map((s) => s.actionName).toList(), [
      'Warm',
      '',
      'Cool',
      'A',
      'B',
    ]);
    expect(steps.map((s) => s.startOffsetSeconds).toList(), [0, 0, 0, 0, 0]);
  });
  final pair = [card('a', 'A', ''), card('b', 'B', '')];
  test('G1_TIMELINE_001 nullAndEmptyCoursesHaveNoProgress', () {
    for (final c in [null, course(null, null), course(null, [])]) {
      expect(TrainingProgressCalculator.buildHorizontalWorkTimings(c), isEmpty);
      expect(TrainingProgressCalculator.getTrainingTotalSeconds(c), 0);
      expect(TrainingProgressCalculator.getFormalTrainingTotalSeconds(c), 0);
      expect(
        TrainingProgressCalculator.resolveFormalTrainingElapsedSeconds(c, 5),
        0,
      );
      expect(
        TrainingProgressCalculator.resolveHorizontalWorkElapsedSeconds(c, -5),
        0,
      );
    }
    expect(TrainingProgressCalculator.getWorkTotalSeconds(null), 0);
    expect(TrainingProgressCalculator.getWorkTotalSeconds([]), 0);
    expect(
      TrainingProgressCalculator.getWorkTotalSeconds([
        null,
        WorkSegment(startOffsetSeconds: -4, durationSeconds: -3),
        WorkSegment(durationSeconds: 4, markerAfter: true),
      ]),
      4,
    );
  });
  test('G1_TIMELINE_002 regularGridCountsLoopsNotCardsAndFreezesAtRest', () {
    final c = one(2, 'NORMAL', 'FINISH', 0, 2, 3, pair, [
      const PodSetConfig(workSeconds: 10, restSeconds: 5),
      const PodSetConfig(workSeconds: 20),
    ]);
    expect(TrainingProgressCalculator.getTrainingTotalSeconds(c), 73);
    expect(
      TrainingProgressCalculator.getWorkTotalSeconds(
        TrainingProgressCalculator.buildHorizontalWorkTimeline(c),
      ),
      60,
    );
    expect(starts(c), [0, 15, 38, 53]);
    expect(
      TrainingProgressCalculator.resolveFormalTrainingElapsedSeconds(c, -1),
      0,
    );
    expect(
      TrainingProgressCalculator.resolveFormalTrainingElapsedSeconds(c, 100),
      73,
    );
    expect(
      TrainingProgressCalculator.resolveHorizontalWorkElapsedSeconds(c, 12),
      10,
    );
    expect(
      TrainingProgressCalculator.resolveHorizontalWorkElapsedSeconds(c, 16),
      11,
    );
  });
  test('G1_TIMELINE_003 switchMultipleSetsAndLoopsKeepIndependentPauses', () {
    final c = one(2, 'SWITCH', 'MOVE_ZONE', 6, 2, 4, pair, [
      const PodSetConfig(workSeconds: 10, restSeconds: 3),
      const PodSetConfig(workSeconds: 5),
    ]);
    expect(TrainingProgressCalculator.getTrainingTotalSeconds(c), 92);
    expect(TrainingProgressCalculator.getFormalTrainingTotalSeconds(c), 86);
    expect(
      TrainingProgressCalculator.resolveFormalTrainingElapsedSeconds(c, 89),
      86,
    );
    expect(starts(c), [0, 14, 27, 36, 45, 59, 72, 81]);
    final timings = TrainingProgressCalculator.buildHorizontalWorkTimings(c);
    expect(timings[7].markerAfter, isTrue);
    expect(
      TrainingProgressCalculator.getWorkTotalSeconds(
        TrainingProgressCalculator.buildHorizontalWorkTimeline(c),
      ),
      60,
    );
  });
  test('G1_TIMELINE_004 screenWithMostWorkSegmentsWinsNotLongestDuration', () {
    // Characterization, not approval for the future authoritative runtime.
    final g = group(3, [screen(1, pair), screen(2, pair), screen(3, pair)]);
    final p = pod('NORMAL', 'FINISH', 0, [
      rule(1, 1, 0, [const PodSetConfig(workSeconds: 99)]),
      rule(2, 2, 0, [const PodSetConfig(workSeconds: 5)]),
      rule(3, 2, 0, [const PodSetConfig(workSeconds: 8)]),
    ]);
    final c = course([g], [p]);
    expect(TrainingProgressCalculator.getTrainingTotalSeconds(c), 10);
    expect(starts(c), [0, 5]);
  });
  test('G1_TIMELINE_005 missingGroupsAndScreensDoNotInventWork', () {
    final p = pod('NORMAL', 'FINISH', 0, [
      rule(1, 1, 0, [const PodSetConfig(workSeconds: 3)]),
    ]);
    final cases = [
      course(null, [p]),
      course([null], [p]),
      course([], [p]),
      course([group(2, null)], [p]),
      course([group(1)], [p]),
      course(
        [
          group(1, [null]),
        ],
        [p],
      ),
      course(
        [
          group(2, [screen(2, pair)]),
        ],
        [p],
      ),
      course(
        [
          group(1, [screen(1, pair)]),
        ],
        [pod('NORMAL', 'FINISH', 0, null)],
      ),
      course(
        [
          group(1, [screen(1, pair)]),
        ],
        [pod('NORMAL', 'FINISH', 0)],
      ),
      course(
        [
          group(2, [screen(1, pair)]),
        ],
        [
          pod('NORMAL', 'FINISH', 0, [null]),
        ],
      ),
      course(
        [
          group(1, [screen(1, pair)]),
        ],
        [null],
      ),
      course(
        [
          group(1, [screen(1, pair)]),
        ],
        [
          const Pod(
            name: 'P',
            videoGroupId: null,
            ending: 'FINISH',
            stationFlow: 'NORMAL',
            screens: null,
          ),
        ],
      ),
    ];
    for (final c in cases) {
      expect(TrainingProgressCalculator.buildHorizontalWorkTimings(c), isEmpty);
      expect(TrainingProgressCalculator.getTrainingTotalSeconds(c), 0);
    }
  });
  test('G1_TIMELINE_006 blankCardsAndEmptySetListsStayEmpty', () {
    for (final cards in <List<VideoCard?>?>[
      null,
      [],
      [null, card(null, null, null), card(' ', ' ', ' ')],
    ]) {
      final c = one(1, 'NORMAL', 'FINISH', 0, 1, 0, cards, [
        const PodSetConfig(workSeconds: 3),
      ]);
      expect(TrainingProgressCalculator.buildHorizontalWorkTimings(c), isEmpty);
      expect(TrainingProgressCalculator.getTrainingTotalSeconds(c), 0);
    }
    for (final count in [1, 2]) {
      for (final sets in <List<PodSetConfig?>?>[null, []]) {
        final c = one(count, 'NORMAL', 'FINISH', 0, 1, 0, pair, sets);
        expect(
          TrainingProgressCalculator.buildHorizontalWorkTimings(c),
          isEmpty,
        );
        expect(TrainingProgressCalculator.getTrainingTotalSeconds(c), 0);
      }
    }
  });
  test('G1_TIMELINE_007 zeroWorkStillPreservesRealRestAndEnding', () {
    for (final count in [1, 2]) {
      final c = one(count, 'NORMAL', 'HYDRATE', 4, 0, 0, pair, [
        const PodSetConfig(),
      ]);
      expect(TrainingProgressCalculator.buildHorizontalWorkTimings(c), isEmpty);
      expect(TrainingProgressCalculator.getTrainingTotalSeconds(c), 4);
      expect(
        TrainingProgressCalculator.resolveFormalTrainingElapsedSeconds(c, 2),
        0,
      );
    }
    final c = one(2, 'SWITCH', 'FINISH', 0, 1, 0, pair, [
      const PodSetConfig(restSeconds: -2),
    ]);
    expect(TrainingProgressCalculator.buildHorizontalWorkTimings(c), isEmpty);
    expect(TrainingProgressCalculator.getTrainingTotalSeconds(c), 0);
  });
  test('G1_TIMELINE_008 cardFilterAcceptsIdNameOrMediaIndependently', () {
    final cards = [
      card('id', null, null),
      card(null, 'name', null),
      card(null, null, '/file.mp4'),
    ];
    final c = one(1, 'NORMAL', 'FINISH', 0, 1, 0, cards, [
      const PodSetConfig(workSeconds: 2),
    ]);
    expect(starts(c), [0, 2, 4]);
    expect(TrainingProgressCalculator.getTrainingTotalSeconds(c), 6);
  });
  test('G1_TIMELINE_009 switchPairBoundariesAndInvalidRoundClamp', () {
    expect(SwitchPodSequence.getPairCount(-1), 0);
    expect(SwitchPodSequence.getPairCount(1), 0);
    expect(SwitchPodSequence.getPairCount(3), 1);
    expect(SwitchPodSequence.getPairIndexForRound(0, 0), -1);
    expect(SwitchPodSequence.getPairIndexForRound(-4, 2), 0);
    expect(SwitchPodSequence.getPairIndexForRound(3, 2), 1);
  });
  test(
    'G1_TIMELINE_010 legacyPlannerTitlesAndEndingKindsRemainDisplayText',
    () {
      for (final ending in ['HYDRATE', 'MOVE_ZONE', 'UNKNOWN']) {
        final c = one(
          2,
          'NORMAL',
          ending,
          6,
          1,
          0,
          [card('a', 'Action', '')],
          [const PodSetConfig(workSeconds: 2)],
        );
        final steps = TimelinePlanner().build(c);
        expect(steps, hasLength(2));
        final end = steps[1];
        expect(end.startOffsetSeconds, 2);
        expect(
          end.label,
          ending == 'HYDRATE'
              ? 'Pod / BREAK'
              : ending == 'MOVE_ZONE'
              ? 'Pod / MOVE ZONE'
              : 'Pod / FINISH',
        );
        expect(
          end.stage,
          ending == 'HYDRATE'
              ? 'POD_HYDRATE'
              : ending == 'MOVE_ZONE'
              ? 'POD_MOVE_ZONE'
              : 'POD_FINISH',
        );
        expect(
          end.overlayText,
          ending == 'HYDRATE'
              ? 'BREAK'
              : ending == 'MOVE_ZONE'
              ? 'MOVE_ZONE'
              : 'CONGRATULATE',
        );
        expect(end.durationSeconds, ending == 'UNKNOWN' ? 0 : 6);
      }
    },
  );
  test(
    'G1_TIMELINE_011 plannerSkipsMissingLinkedGroupsAndMissingPhysicalScreen',
    () {
      final p = pod('NORMAL', 'UNKNOWN', 0, [
        rule(1, 1, 0, [const PodSetConfig(workSeconds: 3)]),
      ]);
      for (final groups in <List<VideoGroup>>[
        [],
        [
          group(2, [screen(2, pair)]),
        ],
      ]) {
        final steps = TimelinePlanner().build(course(groups, [p]));
        expect(steps, hasLength(1));
        expect(steps[0].stage, 'POD_FINISH');
      }
    },
  );
  test('G1_TIMELINE_012 plannerSameActionDoesNotEmitMoveStation', () {
    for (final name in [null, 'same']) {
      final c = one(
        2,
        'NORMAL',
        'UNKNOWN',
        0,
        1,
        4,
        [card('a', name, ''), card('b', name, '')],
        [const PodSetConfig(workSeconds: 3)],
      );
      final steps = TimelinePlanner().build(c);
      expect(steps, hasLength(4));
      expect(steps[1].overlayText, '');
      expect(steps[1].durationSeconds, 4);
    }
    final c = one(
      2,
      'NORMAL',
      'UNKNOWN',
      0,
      1,
      4,
      [card('a', null, ''), card('b', 'B', '')],
      [const PodSetConfig(workSeconds: 3)],
    );
    expect(TimelinePlanner().build(c)[1].overlayText, 'MOVE_STATION');
  });
  test('G1_TIMELINE_013 zeroSwitchRestsAndFallbackLoopDoNotAddTransitions', () {
    final c = one(2, 'SWITCH', 'FINISH', 0, 0, 0, pair, [
      const PodSetConfig(workSeconds: 2),
      const PodSetConfig(workSeconds: 3),
    ]);
    final steps = TimelinePlanner().build(c);
    expect(steps, hasLength(5));
    expect(steps[4].startOffsetSeconds, 10);
    expect(starts(c), [0, 2, 4, 7]);
    expect(TrainingProgressCalculator.getTrainingTotalSeconds(c), 10);
  });
}

List<int> starts(CourseScript c) =>
    TrainingProgressCalculator.buildHorizontalWorkTimings(
      c,
    ).map((t) => t.realStartSeconds).toList();
