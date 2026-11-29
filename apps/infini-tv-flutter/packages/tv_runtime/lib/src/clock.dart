import 'dart:async';
import 'dart:math' as math;

import 'package:tv_contracts/tv_contracts.dart';

import 'models.dart';

abstract interface class RuntimeClock {
  int get monotonicMs;
}

final class StopwatchRuntimeClock implements RuntimeClock {
  final Stopwatch _watch = Stopwatch()..start();
  @override
  int get monotonicMs => _watch.elapsedMilliseconds;
}

abstract interface class ScheduledTask {
  void cancel();
}

abstract interface class RuntimeScheduler {
  ScheduledTask schedule(Duration delay, void Function() callback);
}

final class TimerRuntimeScheduler implements RuntimeScheduler {
  const TimerRuntimeScheduler();
  @override
  ScheduledTask schedule(Duration delay, void Function() callback) =>
      _TimerTask(Timer(delay, callback));
}

final class _TimerTask implements ScheduledTask {
  _TimerTask(this.timer);
  final Timer timer;
  @override
  void cancel() => timer.cancel();
}

/// Anchors are process-local and never part of an offline snapshot.
final class ServerClock {
  ServerClock(this.clock, {required this.maxHalfRttMs});
  final RuntimeClock clock;
  final int maxHalfRttMs;
  int? _serverBase;
  int? _monotonicBase;

  bool get isAnchored => _serverBase != null;
  void reset() {
    _serverBase = null;
    _monotonicBase = null;
  }

  void sample({
    required int serverNowMs,
    required int sentMs,
    required int receivedMs,
  }) {
    if (serverNowMs <= 0 ||
        sentMs < 0 ||
        receivedMs < sentMs ||
        receivedMs > clock.monotonicMs)
      return;
    final halfRtt = math.min(
      (receivedMs - sentMs) ~/ RuntimeDefaults.roundTripDivisor,
      maxHalfRttMs,
    );
    _serverBase = serverNowMs;
    _monotonicBase = receivedMs - halfRtt;
  }

  int? get nowMs =>
      _serverBase == null
          ? null
          : _serverBase! + math.max(0, clock.monotonicMs - _monotonicBase!);
  int elapsedMs(RuntimeSession session) {
    if (session.serverStartAtMs <= 0 ||
        session.state == null ||
        session.state == ServerSessionState.valuePreview)
      return 0;
    final end = switch (session.state) {
      ServerSessionState.valuePaused => session.pausedAtMs,
      ServerSessionState.valueEnded => session.endedAtMs,
      ServerSessionState.valueTerminated => session.terminatedAtMs,
      _ => nowMs ?? 0,
    };
    return math.max(
      0,
      end - session.serverStartAtMs - math.max(0, session.pausedAccumulatedMs),
    );
  }
}
