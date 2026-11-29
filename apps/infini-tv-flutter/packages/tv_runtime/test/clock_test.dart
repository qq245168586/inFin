import 'dart:async';
import 'package:test/test.dart';
import 'package:tv_contracts/tv_contracts.dart';
import 'package:tv_runtime/tv_runtime.dart';
import 'fakes.dart';

void main() {
  test(
    'CLOCK-ADAPTER pure Dart stopwatch and cancellable Timer scheduler',
    () async {
      final clock = StopwatchRuntimeClock();
      expect(clock.monotonicMs, greaterThanOrEqualTo(0));
      const scheduler = TimerRuntimeScheduler();
      var cancelledFired = false;
      scheduler.schedule(Duration.zero, () {
        cancelledFired = true;
      }).cancel();
      final fired = Completer<void>();
      scheduler.schedule(Duration.zero, fired.complete);
      await fired.future;
      expect(cancelledFired, isFalse);
      expect(clock.monotonicMs, greaterThanOrEqualTo(0));
    },
  );
  test(
    'TIME-01 RTT midpoint correction capped at 750ms including zero origin',
    () {
      final time = FakeTime()..monotonicMs = 200;
      final clock = ServerClock(time, maxHalfRttMs: 750);
      clock.sample(serverNowMs: 100000, sentMs: 0, receivedMs: 200);
      expect(clock.nowMs, 100100);
      time.monotonicMs = 5000;
      clock.sample(serverNowMs: 200000, sentMs: 0, receivedMs: 5000);
      expect(clock.nowMs, 200750);
    },
  );
  test(
    'TIME-02 only monotonic advance affects clock; invalid samples ignored',
    () {
      final time = FakeTime();
      final clock = ServerClock(time, maxHalfRttMs: 750);
      expect(clock.nowMs, isNull);
      clock.sample(serverNowMs: 100000, sentMs: 10000, receivedMs: 10000);
      time.advance(1234);
      expect(clock.nowMs, 101234);
      clock.sample(serverNowMs: 0, sentMs: 10000, receivedMs: 11000);
      clock.sample(serverNowMs: 999999, sentMs: 12000, receivedMs: 11000);
      clock.sample(serverNowMs: 999999, sentMs: -1, receivedMs: 11000);
      clock.sample(serverNowMs: 999999, sentMs: 11000, receivedMs: 12000);
      expect(clock.nowMs, 101234);
      time.monotonicMs = 9999;
      expect(clock.nowMs, 100000);
    },
  );
  test('TIME-03 reset never reuses previous process anchor', () {
    final time = FakeTime();
    final clock = ServerClock(time, maxHalfRttMs: 750);
    clock.sample(serverNowMs: 100000, sentMs: 10000, receivedMs: 10000);
    expect(clock.isAnchored, isTrue);
    clock.reset();
    expect(clock.nowMs, isNull);
    expect(clock.elapsedMs(session()), 0);
  });
  test('TIME-04 pause resume terminal preview and millisecond boundaries', () {
    final time = FakeTime();
    final clock = ServerClock(time, maxHalfRttMs: 750);
    clock.sample(serverNowMs: 100000, sentMs: 10000, receivedMs: 10000);
    expect(clock.elapsedMs(session(pause: 5000)), 25000);
    expect(
      clock.elapsedMs(
        session(
          state: ServerSessionState.valuePaused,
          pausedAt: 90001,
          pause: 5000,
        ),
      ),
      15001,
    );
    expect(
      clock.elapsedMs(
        session(
          state: ServerSessionState.valueEnded,
          endedAt: 91000,
          pause: 5000,
        ),
      ),
      16000,
    );
    expect(
      clock.elapsedMs(
        session(
          state: ServerSessionState.valueTerminated,
          terminatedAt: 92000,
          pause: 5000,
        ),
      ),
      17000,
    );
    expect(clock.elapsedMs(session(state: ServerSessionState.valuePreview)), 0);
    expect(clock.elapsedMs(session(start: 0)), 0);
    expect(clock.elapsedMs(session(start: 100001)), 0);
    expect(clock.elapsedMs(session(start: 99999, pause: -1)), 1);
    expect(clock.elapsedMs(session(state: null)), 0);
    expect(clock.elapsedMs(session(state: ServerSessionState.valuePaused)), 0);
    expect(clock.elapsedMs(session(start: 1)), 99999);
  });
}
