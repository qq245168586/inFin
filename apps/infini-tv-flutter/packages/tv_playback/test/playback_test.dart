import 'dart:convert';
import 'package:test/test.dart';
import 'package:tv_playback/tv_playback.dart';
import 'fixtures/course_input.dart';
import 'fixtures/timing_expected.dart' as expected;

void main() {
  const codec = CourseJsonCodec();
  final compiler = PlaybackCompiler();
  const evaluator = PlaybackEvaluator();
  PlaybackPlan plan(int count, [int screen = 1]) => compiler.compile(
    codec.fromJson(courseInput(count)),
    physicalScreen: screen,
  );

  for (final count in [6, 8, 10]) {
    test(
      'PB-SWITCH-$count: multi-pod exact duration, round selection, all boundaries',
      () {
        final p = plan(count);
        expect(p.totalMs, expected.courseTotalMs);
        expect(p.trainingTotalMs, expected.trainingTotalMs);
        expect(p.trainingStartMs, 12000);
        final pairs =
            count == 6
                ? expected.pairsForSix
                : count == 8
                ? expected.pairsForEight
                : expected.pairsForTen;
        for (var i = 0; i < expected.roundStarts.length; i++) {
          final s =
              evaluator.evaluate(p, elapsedMs: expected.roundStarts[i]).stage;
          expect(s.phase, PlaybackPhase.work);
          expect(s.view.activeTileIndex, pairs[i]);
          expect(s.roundIndex, i);
        }
        for (var i = 0; i < expected.firstRoundBoundaries.length; i++) {
          expect(
            evaluator
                .evaluate(p, elapsedMs: expected.firstRoundBoundaries[i])
                .stage
                .phase
                .name,
            expected.firstRoundPhases[i],
          );
        }
        for (final stage in p.stages.where((s) => s.durationMs > 0)) {
          expect(
            evaluator.evaluate(p, elapsedMs: stage.startMs).stage.id,
            stage.id,
          );
          expect(
            evaluator.evaluate(p, elapsedMs: stage.endMs - 1).stage.id,
            stage.id,
          );
        }
        expect(
          evaluator.evaluate(p, elapsedMs: 208000).stage.phase,
          PlaybackPhase.moveZone,
        );
        expect(evaluator.evaluate(p, elapsedMs: 212000).stage.podIndex, 1);
        expect(
          evaluator.evaluate(p, elapsedMs: 223000).stage.phase,
          PlaybackPhase.hydrate,
        );
        expect(evaluator.evaluate(p, elapsedMs: 232000).stage.podIndex, 2);
        expect(
          evaluator.evaluate(p, elapsedMs: 261000).stage.phase,
          PlaybackPhase.readyCooldown,
        );
        expect(
          evaluator.evaluate(p, elapsedMs: 263000).stage.phase,
          PlaybackPhase.cooldown,
        );
        expect(
          evaluator.evaluate(p, elapsedMs: 268000).stage.phase,
          PlaybackPhase.finish,
        );
      },
    );
  }
  test('PB-CODEC: strings/numbers/target alias and round trip', () {
    final input = courseInput(6);
    final course = codec.decode(jsonEncode(input));
    expect(course.metadata!.readyWorkoutSeconds, 3);
    expect(
      course.videoGroups!.first!.screens!.first!.videoCards!.first!.target,
      '1reps',
    );
    expect(course.pods![1]!.endingSeconds, -1);
    expect(
      compiler
          .compile(codec.fromJson(codec.toJson(course)), physicalScreen: 1)
          .toJson(),
      plan(6).toJson(),
    );
  });
  test('PB-DTO: JSON round trip and immutable lists', () {
    final p = plan(10);
    final restored = PlaybackPlan.fromJson(
      (jsonDecode(jsonEncode(p.toJson())) as Map).cast<String, Object?>(),
    );
    expect(restored.toJson(), p.toJson());
    expect(() => p.stages.clear(), throwsUnsupportedError);
    expect(() => p.preview.tiles.clear(), throwsUnsupportedError);
    expect(() => p.coursePlan.first.items.clear(), throwsUnsupportedError);
  });
  test('PB-SCREEN: physical mapping; info never contains media', () {
    for (final entry in {1: 1, 3: 2, 5: 3}.entries) {
      final p = plan(6, entry.key);
      expect(p.logicalScreen, entry.value);
      expect(p.preview.tiles.first.actionId, 's${entry.value}-a0');
    }
    for (final screen in [2, 4]) {
      final p = plan(10, screen);
      expect(p.logicalScreen, 1);
      expect(p.informationOnly, isTrue);
      expect(p.stages.expand((s) => s.tiles), isEmpty);
      expect(p.preview.tiles, isEmpty);
      expect(p.totalMs, expected.courseTotalMs);
    }
    expect(() => plan(6, 0), throwsArgumentError);
  });
  test('PB-LAYOUT: five double rows, reps, and course plan columns', () {
    final p = plan(10);
    expect(p.preview.rowLayouts, [2, 2, 2, 2, 2]);
    expect(p.preview.tiles.last.row, 5);
    expect(p.preview.tiles.last.column, 2);
    expect(p.preview.tiles.last.reps, '10reps');
    expect(p.coursePlan.map((s) => [s.row, s.column]), [
      [1, 1],
      [2, 1],
      [3, 1],
    ]);
    expect(plan(6, 2).coursePlan.map((s) => [s.row, s.column]), [
      [1, 1],
      [1, 2],
      [2, 1],
    ]);
  });
  test(
    'PB-WATERFALL: all-set duration / first-set evaluator conflict preserved',
    () {
      final p = compiler.compile(
        codec.fromJson(waterfallInput()),
        physicalScreen: 1,
      );
      expect(p.trainingTotalMs, 42000); // 4*(3+1+5)+3*2
      expect(
        evaluator.evaluate(p, elapsedMs: 17000).stage.phase,
        PlaybackPhase.work,
      );
      final idle = evaluator.evaluate(p, elapsedMs: 18000);
      expect(idle.stage.phase, PlaybackPhase.idle); // evaluator ends 4*3+3*2
      expect(idle.remainingSeconds, 0);
      expect(idle.stage.view.waterfallWindowStart, 1);
      expect(idle.stage.tiles.map((t) => t.sourceIndex), [1, 2, 3]);
      expect(p.warnings, contains('waterfall-multiple-sets:0'));
    },
  );
  test('PB-EVALUATE: clamping and ceil-second countdown', () {
    final p = plan(6);
    expect(evaluator.evaluate(p, elapsedMs: -10).elapsedMs, 0);
    expect(evaluator.evaluate(p, elapsedMs: 12001).remainingSeconds, 5);
    expect(evaluator.evaluate(p, elapsedMs: 16999).remainingSeconds, 1);
    expect(evaluator.evaluate(p, elapsedMs: 999999).elapsedMs, 268000);
    expect(evaluator.evaluate(p, elapsedMs: 999999).trainingElapsedMs, 249000);
  });
  test('PB-TRANSITION: split first third without resetting countdown', () {
    final p = plan(6);
    final full = evaluator.evaluate(p, elapsedMs: 24000);
    final tail = evaluator.evaluate(p, elapsedMs: 25000);
    expect(full.stage.fullScreen, isTrue);
    expect(tail.stage.fullScreen, isFalse);
    expect(full.remainingSeconds, 3);
    expect(tail.remainingSeconds, 2);
    expect(full.stage.countdownEndMs, tail.stage.countdownEndMs);
    expect(
      evaluator.evaluate(plan(6, 2), elapsedMs: 25000).stage.fullScreen,
      isTrue,
    );
  });
}
