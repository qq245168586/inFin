import 'package:test/test.dart';
import 'package:tv_contracts/tv_contracts.dart';
import 'package:tv_runtime/tv_runtime.dart';

void main() {
  test(
    'DTO-01 defaults reference generated declarations and invalid policies reject',
    () {
      final policy = RuntimePolicy.defaults();
      expect(policy.maxHalfRttMs, RuntimeDefaults.maxHalfRttMs);
      expect(
        policy.heartbeatInterval.inMilliseconds,
        RuntimeDefaults.heartbeatIntervalMs,
      );
      expect(
        policy.checksumInterval.inMilliseconds,
        RuntimeDefaults.checksumIntervalMs,
      );
      for (final values in [(0, 1, 1), (1, 0, 1), (1, 1, -1)]) {
        expect(
          () => RuntimePolicy(
            heartbeatInterval: Duration(milliseconds: values.$1),
            checksumInterval: Duration(milliseconds: values.$2),
            maxHalfRttMs: values.$3,
          ),
          throwsArgumentError,
        );
      }
    },
  );
  test(
    'DTO-02 identity and binding validation, scope equality, screen policy',
    () {
      for (final namespace in [
        '',
        ' venue',
        'venue ',
        MqttTopics.unboundNamespace,
      ]) {
        expect(
          () => DeviceBinding(namespace: namespace, screenNumber: 1),
          throwsArgumentError,
        );
      }
      for (final screen in [0, 6]) {
        expect(
          () => DeviceBinding(namespace: 'venue', screenNumber: screen),
          throwsArgumentError,
        );
      }
      expect(
        DeviceBinding(namespace: 'venue', screenNumber: 1),
        DeviceBinding(namespace: 'venue', screenNumber: 1),
      );
      expect(
        DeviceBinding(namespace: 'venue', screenNumber: 1),
        isNot('venue'),
      );
      expect(
        DeviceBinding(namespace: 'venue', screenNumber: 1),
        isNot(DeviceBinding(namespace: 'venue', screenNumber: 3)),
      );
      for (final fields in [('', 'token'), ('device', '')]) {
        expect(
          () => DeviceIdentity(deviceId: fields.$1, pairToken: fields.$2),
          throwsArgumentError,
        );
      }
      expect(
        DeviceBinding(namespace: 'venue', screenNumber: 2).mediaPolicy,
        MediaPolicy.valueMetadataOnly,
      );
      expect(
        DeviceBinding(namespace: 'venue', screenNumber: 5).mediaPolicy,
        MediaPolicy.valueCacheRequired,
      );
    },
  );
  test(
    'DTO-03 payload freezes nested JSON and rejects opaque mutable objects',
    () {
      final nested = <String, Object?>{
        'list': <Object?>[
          true,
          null,
          1.5,
          {'x': 'before'},
        ],
      };
      final record = CourseRecord(
        scheduleId: 's',
        courseId: 'c',
        payload: nested,
        mediaReady: true,
      );
      nested['list'] = [];
      final list = record.payload['list'] as List<Object?>;
      expect(list, hasLength(4));
      expect(() => record.payload['new'] = true, throwsUnsupportedError);
      expect(() => list.add(1), throwsUnsupportedError);
      expect(
        () => (list.last as Map<String, Object?>)['x'] = 'after',
        throwsUnsupportedError,
      );
      final records = [record];
      final bundle = ScheduleBundle(checksum: 'b', courses: records);
      records.clear();
      expect(bundle.courses, hasLength(1));
      expect(() => bundle.courses.clear(), throwsUnsupportedError);
      expect(
        () => CourseRecord(
          scheduleId: 's',
          courseId: 'c',
          payload: {'opaque': Object()},
          mediaReady: false,
        ),
        throwsArgumentError,
      );
    },
  );
}
