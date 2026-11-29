import 'dart:async';
import 'package:tv_contracts/tv_contracts.dart';
import 'package:tv_runtime/tv_runtime.dart';

Future<void> settle() async {
  for (var i = 0; i < 20; i++) {
    await Future<void>.delayed(Duration.zero);
  }
}

final class FakeTime implements RuntimeClock, RuntimeScheduler {
  @override
  int monotonicMs = 10000;
  final tasks = <FakeTask>[];
  @override
  ScheduledTask schedule(Duration delay, void Function() callback) {
    final task = FakeTask(monotonicMs + delay.inMilliseconds, callback);
    tasks.add(task);
    return task;
  }

  void advance(int ms) {
    final target = monotonicMs + ms;
    while (true) {
      final due =
          tasks.where((t) => !t.cancelled && t.at <= target).toList()
            ..sort((a, b) => a.at.compareTo(b.at));
      if (due.isEmpty) break;
      final task = due.first;
      monotonicMs = task.at;
      task.cancelled = true;
      task.callback();
    }
    monotonicMs = target;
  }

  int get activeTasks => tasks.where((t) => !t.cancelled).length;
}

final class FakeTask implements ScheduledTask {
  FakeTask(this.at, this.callback);
  final int at;
  final void Function() callback;
  bool cancelled = false;
  @override
  void cancel() {
    cancelled = true;
  }
}

final class Call<T> {
  Call(this.context);
  final RequestContext context;
  final result = Completer<T>();
}

final class FakePorts
    implements
        IdentityPort,
        CurrentSessionPort,
        HeartbeatPort,
        SchedulePort,
        OfflinePort {
  DeviceIdentity identity = DeviceIdentity(
    deviceId: 'test-device',
    pairToken: 'secret',
    binding: DeviceBinding(namespace: 'venue-a', screenNumber: 1),
  );
  final currents = <Call<CurrentSessionResult>>[];
  final heartbeats = <Call<HeartbeatResult>>[];
  final heartbeatSnapshots = <RuntimeSnapshot>[];
  final checksums = <Call<String>>[];
  final syncs = <Call<ScheduleBundle>>[];
  final courses = <Call<CourseRecord?>>[];
  final mediaPolicies = <MediaPolicy>[];
  final saved = <DeviceIdentity>[];
  final written = <OfflineSnapshot>[];
  final offline = <DeviceBinding, OfflineSnapshot>{};
  Completer<DeviceIdentity>? identityLoad;
  Completer<void>? saveGate;
  Completer<OfflineSnapshot?>? readGate;
  bool failSave = false;
  bool failRead = false;
  bool failWrite = false;
  int loads = 0;
  RuntimePorts get ports => RuntimePorts(
    identity: this,
    current: this,
    heartbeat: this,
    schedules: this,
    offline: this,
  );
  @override
  Future<DeviceIdentity> load() async {
    loads++;
    return identityLoad?.future ?? identity;
  }

  @override
  Future<void> save(DeviceIdentity value) async {
    saved.add(value);
    if (failSave) throw StateError('private identity failure');
    await saveGate?.future;
    identity = value;
  }

  @override
  Future<CurrentSessionResult> fetchCurrent(RequestContext context) {
    final call = Call<CurrentSessionResult>(context);
    currents.add(call);
    return call.result.future;
  }

  @override
  Future<HeartbeatResult> sendHeartbeat(
    RequestContext context,
    RuntimeSnapshot snapshot,
  ) {
    heartbeatSnapshots.add(snapshot);
    final call = Call<HeartbeatResult>(context);
    heartbeats.add(call);
    return call.result.future;
  }

  @override
  Future<String> checksum(RequestContext context) {
    final call = Call<String>(context);
    checksums.add(call);
    return call.result.future;
  }

  @override
  Future<ScheduleBundle> synchronize(
    RequestContext context,
    String checksum,
    MediaPolicy mediaPolicy,
  ) {
    mediaPolicies.add(mediaPolicy);
    final call = Call<ScheduleBundle>(context);
    syncs.add(call);
    return call.result.future;
  }

  @override
  Future<CourseRecord?> loadCourse(
    RequestContext context,
    RuntimeSession session,
    MediaPolicy mediaPolicy,
  ) {
    mediaPolicies.add(mediaPolicy);
    final call = Call<CourseRecord?>(context);
    courses.add(call);
    return call.result.future;
  }

  @override
  Future<OfflineSnapshot?> read(DeviceBinding binding) async {
    if (failRead) throw StateError('offline read');
    return readGate?.future ?? offline[binding];
  }

  @override
  Future<void> write(OfflineSnapshot snapshot) async {
    if (failWrite) throw StateError('offline write');
    written.add(snapshot);
    offline[snapshot.binding] = snapshot;
  }
}

CourseRecord course({
  String id = 'schedule',
  bool ready = true,
  String contentChecksum = 'bundle-a',
}) => CourseRecord(
  scheduleId: id,
  courseId: 'course',
  payload: {
    'name': 'Example',
    'nested': [
      1,
      {'x': 2},
    ],
  },
  mediaReady: ready,
  contentChecksum: contentChecksum,
);
ScheduleBundle bundle({
  String checksum = 'bundle-a',
  List<CourseRecord>? records,
}) => ScheduleBundle(checksum: checksum, courses: records ?? [course()]);
RuntimeSession session({
  String id = 'session',
  int version = 1,
  ServerSessionState? state = ServerSessionState.valueRunning,
  String checksum = 'bundle-a',
  String scheduleId = 'schedule',
  int start = 70000,
  int pause = 0,
  int pausedAt = 0,
  int endedAt = 0,
  int terminatedAt = 0,
}) => RuntimeSession(
  id: id,
  version: version,
  state: state,
  scheduleId: scheduleId,
  courseId: 'course',
  bundleChecksum: checksum,
  serverStartAtMs: start,
  pausedAccumulatedMs: pause,
  pausedAtMs: pausedAt,
  endedAtMs: endedAt,
  terminatedAtMs: terminatedAt,
);

final class Harness {
  Harness({bool cached = true, int screen = 1}) {
    fake.identity = fake.identity.withBinding(
      DeviceBinding(namespace: 'venue-a', screenNumber: screen),
    );
    if (cached)
      fake.offline[fake.identity.binding!] = OfflineSnapshot(
        binding: fake.identity.binding!,
        bundle: bundle(),
      );
    runtime = TvRuntime(
      instanceId: 'runtime-test',
      ports: fake.ports,
      clock: time,
      scheduler: time,
      policy: RuntimePolicy(
        heartbeatInterval: const Duration(milliseconds: 15000),
        checksumInterval: const Duration(milliseconds: 300000),
        maxHalfRttMs: 750,
      ),
    );
  }
  final time = FakeTime();
  final fake = FakePorts();
  late final TvRuntime runtime;
  Future<void> start() async {
    await runtime.start();
    await settle();
  }

  Future<void> respond(RuntimeSession? value, {int now = 100000}) async {
    fake.currents.last.result.complete(
      CurrentSessionResult(serverNowMs: now, session: value),
    );
    await settle();
  }

  Future<void> next(RuntimeSession? value, {int now = 100000}) async {
    runtime.current();
    time.advance(800);
    await settle();
    await respond(value, now: now);
  }
}
