import 'package:test/test.dart';
import 'package:tv_core/src/timeline/timeline_planner.dart';
import '../support/course_script_fixtures.dart';

void main() {
  test(
    'LEG-TIMELINE-001 build_singleScreenCourseMaterializesWorkForAllThreeScreens',
    () {
      final steps = TimelinePlanner().build(
        CourseScriptFixtures.singleScreenHydrateCourse(),
      );
      expect(
        steps
            .where(
              (s) =>
                  s.stage == 'POD_WORK' &&
                  s.actionName == 'Burpee' &&
                  s.startOffsetSeconds == 10,
            )
            .map((s) => s.screenIndex)
            .toList(),
        [1, 2, 3],
      );
    },
  );
  test(
    'LEG-TIMELINE-002 build_placesHydrateAfterLongestMaterializedTrainingScreen',
    () {
      final steps = TimelinePlanner().build(
        CourseScriptFixtures.singleScreenHydrateCourse(),
      );
      final hydrate = steps.where((s) => s.stage == 'POD_HYDRATE').toList();
      expect(hydrate, hasLength(1));
      expect(hydrate.first.startOffsetSeconds, 211);
      expect(hydrate.first.durationSeconds, 8);
    },
  );
  test('LEG-TIMELINE-003 build_usesPodEndingSecondsInsteadOfCourseDefault', () {
    final hydrate =
        TimelinePlanner()
            .build(CourseScriptFixtures.singleScreenHydrateCourse(13))
            .where((s) => s.stage == 'POD_HYDRATE')
            .toList();
    expect(hydrate, hasLength(1));
    expect(hydrate.first.durationSeconds, 13);
  });
  test('LEG-TIMELINE-004 build_fallsBackToCourseDefaultForLegacyPod', () {
    final hydrate =
        TimelinePlanner()
            .build(CourseScriptFixtures.singleScreenHydrateCourse(-1))
            .where((s) => s.stage == 'POD_HYDRATE')
            .toList();
    expect(hydrate, hasLength(1));
    expect(hydrate.first.durationSeconds, 8);
  });
  test(
    'LEG-TIMELINE-005 build_switchRoundsRotatePairsAndMoveStationBetweenRounds',
    () {
      final steps = TimelinePlanner().build(
        CourseScriptFixtures.switchRotationCourse(),
      );
      expect(
        steps
            .where((s) => s.stage == 'POD_WORK')
            .map((s) => s.actionName)
            .toList(),
        [
          'Ski Erg',
          'Sled Push',
          'Row',
          'Burpee',
          'Ski Erg',
          'Sled Push',
          'Row',
          'Burpee',
        ],
      );
      expect(
        steps
            .where(
              (s) =>
                  s.stage == 'POD_REST' && (s.overlayText?.isNotEmpty ?? false),
            )
            .map((s) => s.overlayText)
            .toList(),
        [
          'SWITCH',
          'MOVE_STATION',
          'SWITCH',
          'MOVE_STATION',
          'SWITCH',
          'MOVE_STATION',
          'SWITCH',
        ],
      );
    },
  );
  test('LEG-TIMELINE-006 build_switchPodDisplaysSetRestAsSwitch', () {
    final steps = TimelinePlanner().build(
      CourseScriptFixtures.switchPairMultiSetCourse(),
    );
    expect(
      steps
          .where(
            (s) =>
                s.stage == 'POD_REST' && (s.overlayText?.isNotEmpty ?? false),
          )
          .map((s) => s.overlayText)
          .toList(),
      ['SWITCH', 'SWITCH', 'SWITCH'],
    );
  });
}
