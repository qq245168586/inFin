import 'package:tv_core/tv_core.dart';

/// AOT linkage smoke only, not a performance or platform-player benchmark.
void main() {
  if (TimeDisplayFormatter.formatClockCountdown(1055) != '17:35' ||
      TimeDisplayFormatter.formatClockCountdown(-1) != '00:00') {
    throw StateError('DART-PORT-001 formatter mismatch');
  }
  final hydrate = Pod(ending: PodEnding.valueHydrate.wireValue, endingSeconds: 0);
  if (hydrate.resolveEndingSeconds(60) != 0) {
    throw StateError('DART-PORT-002 explicit zero must not use fallback');
  }
  if (MediaDownloadRetryPolicy.delayMs(1, '5') != 5000) {
    throw StateError('DART-PORT-003 retry interval mismatch');
  }
  if (TvViewState.initial().playbackStatus != LocalPlaybackStatus.valueIdle) {
    throw StateError('DART-PORT-004 initial state mismatch');
  }
}
