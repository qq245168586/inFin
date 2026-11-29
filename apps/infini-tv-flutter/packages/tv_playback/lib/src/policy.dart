import 'package:tv_contracts/tv_contracts.dart' as contracts;

/// Injectable rendering policy; standard values come only from contracts.
class PlaybackPolicy {
  static final standard = PlaybackPolicy.contracts();
  final int planSchemaVersion;
  final int warmupReadySeconds, workoutReadySeconds, cooldownReadySeconds;
  final int waterfallWindowSize;
  final int transitionRetainedNumerator, transitionRetainedDenominator;

  PlaybackPolicy({
    required this.planSchemaVersion,
    required this.warmupReadySeconds,
    required this.workoutReadySeconds,
    required this.cooldownReadySeconds,
    required this.waterfallWindowSize,
    required this.transitionRetainedNumerator,
    required this.transitionRetainedDenominator,
  }) {
    if (planSchemaVersion != contracts.PlaybackPolicy.planSchemaVersion ||
        warmupReadySeconds < 0 ||
        workoutReadySeconds < 0 ||
        cooldownReadySeconds < 0 ||
        waterfallWindowSize < 1 ||
        transitionRetainedNumerator < 0 ||
        transitionRetainedDenominator <= transitionRetainedNumerator) {
      throw ArgumentError('Unsupported playback policy');
    }
  }

  factory PlaybackPolicy.contracts() => PlaybackPolicy(
    planSchemaVersion: contracts.PlaybackPolicy.planSchemaVersion,
    warmupReadySeconds: contracts.PlaybackPolicy.warmupReadySeconds,
    workoutReadySeconds: contracts.PlaybackPolicy.workoutReadySeconds,
    cooldownReadySeconds: contracts.PlaybackPolicy.cooldownReadySeconds,
    waterfallWindowSize: contracts.PlaybackPolicy.waterfallWindowSize,
    transitionRetainedNumerator:
        contracts.PlaybackPolicy.transitionRetainedNumerator,
    transitionRetainedDenominator:
        contracts.PlaybackPolicy.transitionRetainedDenominator,
  );
}
