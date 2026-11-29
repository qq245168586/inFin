import 'package:flutter_test/flutter_test.dart';
import 'package:infini_tv_flutter/application/session_codec.dart';
import 'package:tv_contracts/tv_contracts.dart';
import 'package:tv_runtime/tv_runtime.dart';

void main() {
  final identity = DeviceIdentity(deviceId: 'TV-TEST', pairToken: 'ABCDEF',
      binding: DeviceBinding(namespace: 'venue-test', screenNumber: 1));
  test('APP-SESSION-01 flat current parses identity time and paused totals', () {
    final result = SessionCodec.current({'serverNowMs': 9000, 'session': {
      'id': 'S1', 'state': 'RUNNING', 'version': 2, 'scheduleId': 8,
      'courseId': 9, 'serverStartAtMs': 1000, 'pausedAccumulatedMs': 200,
      'bundleChecksum': 'revision-a',
    }});
    expect(result.serverNowMs, 9000);
    expect(result.session!.id, 'S1');
    expect(result.session!.scheduleId, '8');
    expect(result.session!.state, ServerSessionState.valueRunning);
    expect(result.session!.pausedAccumulatedMs, 200);
  });
  test('APP-SESSION-02 nested envelope and sessionId alias are supported', () {
    final result = SessionCodec.current({'data': {'serverNowMs': 5000,
      'session': {'sessionId': 'S2', 'state': 'PREVIEW', 'version': 1,
        'scheduleId': '5', 'courseId': '3'}}});
    expect(result.session!.id, 'S2');
    expect(result.session!.state, ServerSessionState.valuePreview);
  });
  test('APP-SESSION-03 explicit null current does not reuse nested old state', () {
    expect(SessionCodec.current({'serverNowMs': 1000, 'session': null,
      'data': {'session': {'id': 'stale'}}}).session, isNull);
  });
  test('APP-SESSION-04 unknown state never becomes running', () {
    final result = SessionCodec.current({'serverNowMs': 1000, 'session': {
      'id': 'S', 'version': 1, 'state': 'FUTURE_STATE', 'scheduleId': '4'}});
    expect(result.session!.state, isNull);
  });
  test('APP-SESSION-05 malformed authoritative envelope is not idle', () {
    expect(() => SessionCodec.current({'error': 'oops'}), throwsFormatException);
    expect(() => SessionCodec.current({'session': [], 'serverNowMs': 1}),
        throwsFormatException);
  });
  test('APP-SESSION-06 heartbeat omission preserves binding, explicit unbind clears', () {
    expect(SessionCodec.heartbeat({'data': {'sessionOutdated': true}}, identity)
        .bindingChanged, isFalse);
    final result = SessionCodec.heartbeat({'data': {'deviceId': 'TV-TEST',
      'accountNamespace': '', 'screenNumber': 0}}, identity);
    expect(result.bindingChanged, isTrue);
    expect(result.binding, isNull);
  });
  test('APP-SESSION-07 heartbeat cannot change a different device', () {
    expect(() => SessionCodec.heartbeat({'data': {'deviceId': 'OTHER',
      'accountNamespace': 'elsewhere', 'screenNumber': 3}}, identity),
      throwsFormatException);
  });
}
