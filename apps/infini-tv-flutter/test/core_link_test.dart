import 'package:flutter_test/flutter_test.dart';
import 'package:tv_core/tv_core.dart';

void main() {
  test('DART-LINK-001 Flutter consumes the same pure Dart formatter', () {
    expect(TimeDisplayFormatter.formatClockCountdown(1055), '17:35');
    expect(TimeDisplayFormatter.formatClockCountdown(-1), '00:00');
  });

  test('DART-LINK-002 shared state and wire definitions need no native channel', () {
    final state = TvViewState.initial();
    expect(state.surface, TvSurface.valueSelector);
    expect(state.playbackStatus, LocalPlaybackStatus.valueIdle);
    expect(ServerSessionState.fromWire('RUNNING'), ServerSessionState.valueRunning);
    expect(ServerSessionState.fromWire('unexpected'), isNull);
  });
}
