import 'model.dart';
import 'package:tv_contracts/tv_contracts.dart' as contracts;

class PlaybackSnapshot {
  final PlaybackStage stage;
  final int elapsedMs, remainingMs, remainingSeconds, trainingElapsedMs;
  const PlaybackSnapshot({
    required this.stage,
    required this.elapsedMs,
    required this.remainingMs,
    required this.remainingSeconds,
    required this.trainingElapsedMs,
  });
}

class PlaybackEvaluator {
  const PlaybackEvaluator();
  PlaybackSnapshot evaluate(PlaybackPlan plan, {required int elapsedMs}) {
    final elapsed = elapsedMs.clamp(0, plan.totalMs);
    var low = 0;
    var high = plan.stages.length - 1;
    while (low < high) {
      final middle =
          (low + high + 1) ~/ contracts.PlaybackPolicy.binarySearchDivisor;
      if (plan.stages[middle].startMs <= elapsed) {
        low = middle;
      } else {
        high = middle - 1;
      }
    }
    final stage = plan.stages[low];
    final remaining = (stage.countdownEndMs - elapsed).clamp(
      0,
      stage.countdownEndMs,
    );
    return PlaybackSnapshot(
      stage: stage,
      elapsedMs: elapsed,
      remainingMs: remaining,
      remainingSeconds:
          (remaining + Duration.millisecondsPerSecond - 1) ~/
          Duration.millisecondsPerSecond,
      trainingElapsedMs: (elapsed - plan.trainingStartMs).clamp(
        0,
        plan.trainingTotalMs,
      ),
    );
  }
}
