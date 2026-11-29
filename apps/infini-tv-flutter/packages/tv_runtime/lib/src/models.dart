import 'package:tv_contracts/tv_contracts.dart';

final class RuntimePolicy {
  factory RuntimePolicy.defaults() => RuntimePolicy(
    heartbeatInterval: const Duration(
      milliseconds: RuntimeDefaults.heartbeatIntervalMs,
    ),
    checksumInterval: const Duration(
      milliseconds: RuntimeDefaults.checksumIntervalMs,
    ),
    maxHalfRttMs: RuntimeDefaults.maxHalfRttMs,
  );
  RuntimePolicy({
    required this.heartbeatInterval,
    required this.checksumInterval,
    required this.maxHalfRttMs,
  }) {
    if (heartbeatInterval <= Duration.zero ||
        checksumInterval <= Duration.zero ||
        maxHalfRttMs < 0) {
      throw ArgumentError('Invalid runtime policy');
    }
  }
  final Duration heartbeatInterval;
  final Duration checksumInterval;
  final int maxHalfRttMs;
}

final class DeviceBinding {
  DeviceBinding({required this.namespace, required this.screenNumber}) {
    if (namespace.trim().isEmpty ||
        namespace != namespace.trim() ||
        namespace == MqttTopics.unboundNamespace ||
        !(ScreenMapping.logicalToPhysical.contains(screenNumber) ||
            ScreenMapping.metadataOnly.contains(screenNumber))) {
      throw ArgumentError('Invalid device binding');
    }
  }
  final String namespace;
  final int screenNumber;
  MediaPolicy get mediaPolicy =>
      ScreenMapping.metadataOnly.contains(screenNumber)
          ? MediaPolicy.valueMetadataOnly
          : MediaPolicy.valueCacheRequired;
  @override
  bool operator ==(Object other) =>
      other is DeviceBinding &&
      other.namespace == namespace &&
      other.screenNumber == screenNumber;
  @override
  int get hashCode => Object.hash(namespace, screenNumber);
}

final class DeviceIdentity {
  DeviceIdentity({
    required this.deviceId,
    required this.pairToken,
    this.binding,
  }) {
    if (deviceId.trim().isEmpty || pairToken.trim().isEmpty) {
      throw ArgumentError('Missing device identity');
    }
  }
  final String deviceId;
  final String pairToken;
  final DeviceBinding? binding;
  DeviceIdentity withBinding(DeviceBinding? value) =>
      DeviceIdentity(deviceId: deviceId, pairToken: pairToken, binding: value);
}

final class RuntimeSession {
  const RuntimeSession({
    required this.id,
    required this.version,
    required this.state,
    required this.scheduleId,
    required this.courseId,
    required this.bundleChecksum,
    this.serverStartAtMs = 0,
    this.pausedAccumulatedMs = 0,
    this.pausedAtMs = 0,
    this.endedAtMs = 0,
    this.terminatedAtMs = 0,
  });
  final String id;
  final int version;
  final ServerSessionState? state;
  final String scheduleId;
  final String courseId;
  final String bundleChecksum;
  final int serverStartAtMs;
  final int pausedAccumulatedMs;
  final int pausedAtMs;
  final int endedAtMs;
  final int terminatedAtMs;
  bool get terminal =>
      state == ServerSessionState.valueEnded ||
      state == ServerSessionState.valueTerminated;
}

final class CurrentSessionResult {
  const CurrentSessionResult({required this.serverNowMs, this.session});
  final int serverNowMs;
  final RuntimeSession? session;
}

final class HeartbeatResult {
  const HeartbeatResult({
    this.sessionOutdated = false,
    this.bindingChanged = false,
    this.binding,
  });
  final bool sessionOutdated;
  final bool bindingChanged;
  final DeviceBinding? binding;
}

final class CourseRecord {
  CourseRecord({
    required this.scheduleId,
    required this.courseId,
    required Map<String, Object?> payload,
    required this.mediaReady,
    this.contentChecksum = '',
  }) : payload = _freezeMap(payload);
  final String scheduleId;
  final String courseId;
  final String contentChecksum;
  final Map<String, Object?> payload;
  final bool mediaReady;
}

Map<String, Object?> _freezeMap(Map<String, Object?> value) =>
    Map.unmodifiable(value.map((key, item) => MapEntry(key, _freeze(item))));
Object? _freeze(Object? value) {
  if (value is Map<String, Object?>) return _freezeMap(value);
  if (value is List) return List<Object?>.unmodifiable(value.map(_freeze));
  if (value == null || value is String || value is num || value is bool)
    return value;
  throw ArgumentError('Course payload must be JSON-compatible');
}

final class ScheduleBundle {
  ScheduleBundle({required this.checksum, required List<CourseRecord> courses})
    : courses = List.unmodifiable(courses);
  final String checksum;
  final List<CourseRecord> courses;
}

final class OfflineSnapshot {
  const OfflineSnapshot({required this.binding, required this.bundle});
  final DeviceBinding binding;
  final ScheduleBundle bundle;
}

enum RuntimeFailure {
  identity,
  persistence,
  current,
  heartbeat,
  checksum,
  sync,
  course,
  invalidSession,
  invalidBundle,
}

final class RuntimeSnapshot {
  const RuntimeSnapshot({
    required this.instanceId,
    required this.revision,
    required this.started,
    required this.online,
    required this.bindingGeneration,
    required this.binding,
    required this.bundle,
    required this.session,
    required this.course,
    required this.playback,
    required this.elapsedMs,
    required this.currentInFlight,
    required this.heartbeatInFlight,
    required this.syncInProgress,
    required this.failure,
  });
  final String instanceId;
  final int revision;
  final bool started;
  final bool online;
  final int bindingGeneration;
  final DeviceBinding? binding;
  final ScheduleBundle? bundle;
  final RuntimeSession? session;
  final CourseRecord? course;
  final LocalPlaybackStatus playback;
  final int elapsedMs;
  final bool currentInFlight;
  final bool heartbeatInFlight;
  final bool syncInProgress;
  final RuntimeFailure? failure;
}
