import 'package:test/test.dart';
import 'package:tv_core/src/timeline/training_progress_calculator.dart';
import '../support/course_script_fixtures.dart';

void main() {
  test(
    'LEG-PROGRESS-001 buildHorizontalWorkTimeline_skipsRestAndMarksHydrateBreak',
    () {
      final c = CourseScriptFixtures.singleScreenHydrateCourse();
      final s = TrainingProgressCalculator.buildHorizontalWorkTimeline(c);
      expect(s, hasLength(8));
      assertSegment(s[0], 0, 20, false);
      assertSegment(s[1], 20, 15, false);
      assertSegment(s[7], 125, 15, true);
      expect(TrainingProgressCalculator.getWorkTotalSeconds(s), 140);
      expect(TrainingProgressCalculator.getTrainingTotalSeconds(c), 209);
    },
  );
  test(
    'LEG-PROGRESS-002 getFormalTrainingTotalSeconds_excludesHydrateBreaks',
    () {
      final c = CourseScriptFixtures.singleScreenHydrateCourse();
      expect(TrainingProgressCalculator.getFormalTrainingTotalSeconds(c), 201);
      expect(TrainingProgressCalculator.getTrainingTotalSeconds(c), 209);
    },
  );
  test(
    'LEG-PROGRESS-003 resolveFormalTrainingElapsedSeconds_freezesDuringHydrateBreak',
    () {
      final c = CourseScriptFixtures.singleScreenHydrateCourse();
      expect(
        TrainingProgressCalculator.resolveFormalTrainingElapsedSeconds(c, 200),
        200,
      );
      expect(
        TrainingProgressCalculator.resolveFormalTrainingElapsedSeconds(c, 201),
        201,
      );
      expect(
        TrainingProgressCalculator.resolveFormalTrainingElapsedSeconds(c, 205),
        201,
      );
      expect(
        TrainingProgressCalculator.resolveFormalTrainingElapsedSeconds(
          c,
          10000,
        ),
        201,
      );
    },
  );
  test(
    'LEG-PROGRESS-004 resolveHorizontalWorkElapsedSeconds_freezesDuringRestAndClampsAfterEnd',
    () {
      final c = CourseScriptFixtures.singleScreenHydrateCourse();
      expect(
        TrainingProgressCalculator.resolveHorizontalWorkElapsedSeconds(c, 25),
        20,
      );
      expect(
        TrainingProgressCalculator.resolveHorizontalWorkElapsedSeconds(c, 30),
        20,
      );
      expect(
        TrainingProgressCalculator.resolveHorizontalWorkElapsedSeconds(c, 40),
        30,
      );
      expect(
        TrainingProgressCalculator.resolveHorizontalWorkElapsedSeconds(
          c,
          10000,
        ),
        140,
      );
    },
  );
  test(
    'LEG-PROGRESS-005 buildHorizontalWorkTimings_switchPairSeparatesRealRestFromWorkProgress',
    () {
      final c = CourseScriptFixtures.switchPairCourse();
      final t = TrainingProgressCalculator.buildHorizontalWorkTimings(c);
      expect(t, hasLength(2));
      assertTiming(t[0], 0, 0, 30, false);
      assertTiming(t[1], 34, 30, 30, false);
      expect(
        TrainingProgressCalculator.getWorkTotalSeconds(
          TrainingProgressCalculator.buildHorizontalWorkTimeline(c),
        ),
        60,
      );
      expect(TrainingProgressCalculator.getTrainingTotalSeconds(c), 64);
    },
  );
  test(
    'LEG-PROGRESS-006 buildHorizontalWorkTimings_reportsRealStartOffsetsAcrossSwitchRest',
    () {
      final t = TrainingProgressCalculator.buildHorizontalWorkTimings(
        CourseScriptFixtures.switchPairCourse(),
      );
      expect(t.map((t) => t.realStartSeconds).toList(), [0, 34]);
    },
  );
  test(
    'LEG-PROGRESS-007 buildHorizontalWorkTimings_switchRoundsDoNotMultiplyByPairCount',
    () {
      final c = CourseScriptFixtures.switchRotationCourse();
      final t = TrainingProgressCalculator.buildHorizontalWorkTimings(c);
      expect(t, hasLength(8));
      expect(t.map((t) => t.realStartSeconds).toList(), [
        0,
        34,
        68,
        102,
        136,
        170,
        204,
        238,
      ]);
      expect(
        TrainingProgressCalculator.getWorkTotalSeconds(
          TrainingProgressCalculator.buildHorizontalWorkTimeline(c),
        ),
        240,
      );
      expect(TrainingProgressCalculator.getTrainingTotalSeconds(c), 268);
    },
  );
}

void assertSegment(WorkSegment s, int start, int duration, bool marker) {
  expect(s.startOffsetSeconds, start);
  expect(s.durationSeconds, duration);
  expect(s.markerAfter, marker);
}

void assertTiming(WorkTiming t, int real, int work, int duration, bool marker) {
  expect(t.realStartSeconds, real);
  expect(t.workStartSeconds, work);
  expect(t.durationSeconds, duration);
  expect(t.markerAfter, marker);
}
