import 'package:test/test.dart' hide group;
import 'package:tv_core/src/course/model/course_script.dart';
import 'package:tv_core/src/timeline/timeline_planner.dart';
import 'package:tv_core/src/timeline/training_progress_calculator.dart';
import '../support/boundary_courses.dart';

void main() {
  test('DART_TIMELINE_005 plannerSkipsNullSetsWhenThereAreNoCards', () {
    for (final count in [1, 2]) {
      for (final flow in ['NORMAL', 'SWITCH']) {
        final c = one(count, flow, 'UNKNOWN', 0, 1, 0, [], null);
        final steps = TimelinePlanner().build(c);
        expect(steps, hasLength(1));
        expect(steps.single.stage, 'POD_FINISH');
        expect(steps.single.startOffsetSeconds, 0);
      }
    }
  });
  test(
    'DART_TIMELINE_006 plannerRejectsNullGroupIdInsteadOfMatchingOrSkipping',
    () {
      for (final linkedId in <String?>[null, 'valid']) {
        final c = course(
          [
            const VideoGroup(id: null, screenCount: 2),
            group(2, [
              screen(1, [card('a', 'A', '')]),
            ]),
          ],
          [
            Pod(
              name: 'Pod',
              videoGroupId: linkedId,
              ending: 'UNKNOWN',
              screens: [
                rule(1, 1, 0, [const PodSetConfig(workSeconds: 10)]),
              ],
            ),
          ],
        );
        expect(() => TimelinePlanner().build(c), throwsStateError);
      }
    },
  );
  test('DART_TIMELINE_007 progressUsesLegacyWhitespaceForPlayableCards', () {
    final nbsp = one(
      2,
      'NORMAL',
      'FINISH',
      0,
      1,
      0,
      [card('\u00a0', null, null)],
      [const PodSetConfig(workSeconds: 10)],
    );
    final nul = one(
      2,
      'NORMAL',
      'FINISH',
      0,
      1,
      0,
      [card('\x00', null, null)],
      [const PodSetConfig(workSeconds: 10)],
    );
    expect(TrainingProgressCalculator.getTrainingTotalSeconds(nbsp), 10);
    expect(TrainingProgressCalculator.getTrainingTotalSeconds(nul), 0);
    expect(
      TrainingProgressCalculator.buildHorizontalWorkTimings(nbsp),
      hasLength(1),
    );
    expect(TrainingProgressCalculator.buildHorizontalWorkTimings(nul), isEmpty);
  });
  test('DART_TIMELINE_008 widerIntegerTotalsDoNotReplicateJavaInt32Overflow', () {
    // Approved migration difference, not a request to accept unbounded durations.
    expect(
      TrainingProgressCalculator.getWorkTotalSeconds([
        WorkSegment(durationSeconds: 2147483647),
        WorkSegment(durationSeconds: 1),
      ]),
      2147483648,
    );
    final c = one(
      2,
      'NORMAL',
      'FINISH',
      0,
      1,
      0,
      [card('a', 'A', '')],
      [
        const PodSetConfig(workSeconds: 2147483647),
        const PodSetConfig(workSeconds: 1),
      ],
    );
    expect(TrainingProgressCalculator.getTrainingTotalSeconds(c), 2147483648);
    expect(
      TrainingProgressCalculator.getFormalTrainingTotalSeconds(c),
      2147483648,
    );
    expect(
      TrainingProgressCalculator.resolveHorizontalWorkElapsedSeconds(
        c,
        2147483648,
      ),
      2147483648,
    );
    final steps = TimelinePlanner().build(c);
    expect(steps.last.stage, 'POD_FINISH');
    expect(steps.last.startOffsetSeconds, 2147483648);
  });
}
