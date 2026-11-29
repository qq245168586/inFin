import 'package:tv_contracts/tv_contracts.dart';
import 'models.dart';

final class RequestContext {
  RequestContext({
    required this.identity,
    required this.bindingGeneration,
    required this.bundleGeneration,
    required this.sessionGeneration,
    required this.sequence,
    required bool Function() isCurrent,
  }) : _isCurrent = isCurrent;
  final DeviceIdentity identity;
  DeviceBinding get binding => identity.binding!;
  final int bindingGeneration;
  final int bundleGeneration;
  final int sessionGeneration;
  final int sequence;
  final bool Function() _isCurrent;
  bool get isCurrent => _isCurrent();
}

abstract interface class IdentityPort {
  Future<DeviceIdentity> load();
  Future<void> save(DeviceIdentity identity);
}

abstract interface class CurrentSessionPort {
  Future<CurrentSessionResult> fetchCurrent(RequestContext context);
}

abstract interface class HeartbeatPort {
  Future<HeartbeatResult> sendHeartbeat(
    RequestContext context,
    RuntimeSnapshot snapshot,
  );
}

abstract interface class SchedulePort {
  Future<String> checksum(RequestContext context);
  Future<ScheduleBundle> synchronize(
    RequestContext context,
    String checksum,
    MediaPolicy mediaPolicy,
  );
  Future<CourseRecord?> loadCourse(
    RequestContext context,
    RuntimeSession session,
    MediaPolicy mediaPolicy,
  );
}

abstract interface class OfflinePort {
  Future<OfflineSnapshot?> read(DeviceBinding binding);
  Future<void> write(OfflineSnapshot snapshot);
}

final class RuntimePorts {
  const RuntimePorts({
    required this.identity,
    required this.current,
    required this.heartbeat,
    required this.schedules,
    required this.offline,
  });
  final IdentityPort identity;
  final CurrentSessionPort current;
  final HeartbeatPort heartbeat;
  final SchedulePort schedules;
  final OfflinePort offline;
}
