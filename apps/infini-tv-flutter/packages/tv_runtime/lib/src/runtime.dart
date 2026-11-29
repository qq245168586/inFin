import 'dart:async';
import 'dart:math' as math;
import 'package:tv_contracts/tv_contracts.dart';
import 'clock.dart';
import 'models.dart';
import 'ports.dart';

/// Application-scoped authority. Async ports return data, never apply effects.
/// Isolate turns serialize state; every await revalidates its scope.
final class TvRuntime {
  TvRuntime({
    required this.instanceId,
    required this.ports,
    required this.clock,
    required this.scheduler,
    required this.policy,
  }) : _serverClock = ServerClock(clock, maxHalfRttMs: policy.maxHalfRttMs);
  final String instanceId;
  final RuntimePorts ports;
  final RuntimeClock clock;
  final RuntimeScheduler scheduler;
  final RuntimePolicy policy;
  final ServerClock _serverClock;
  final _events = StreamController<RuntimeSnapshot>.broadcast();
  bool _started = false;
  bool _readyForRequests = false;
  bool _disposed = false;
  bool _online = true;
  int _revision = 0;
  int _generation = 0;
  int _bundleGeneration = 0;
  int _sessionGeneration = 0;
  int _sequence = 0;
  DeviceIdentity? _identity;
  ScheduleBundle? _bundle;
  RuntimeSession? _session;
  CourseRecord? _course;
  LocalPlaybackStatus _playback = LocalPlaybackStatus.valueIdle;
  RuntimeFailure? _failure;
  Future<void>? _starting;
  Future<void> _identityWrites = Future.value();
  Future<void> _offlineWrites = Future.value();
  int? _currentToken;
  int? _heartbeatToken;
  int? _refreshToken;
  int? _lastCurrentAt;
  int _retryAt = 0;
  bool _currentPending = false;
  bool _refreshPending = false;
  bool _forcePending = false;
  bool _syncing = false;
  bool _terminalPending = false;
  String? _terminalHintId;
  final Set<String> _terminalIds = {};
  ScheduledTask? _currentTask;
  ScheduledTask? _heartbeatTask;
  ScheduledTask? _checksumTask;

  RuntimeSnapshot get snapshot => RuntimeSnapshot(
    instanceId: instanceId,
    revision: _revision,
    started: _started,
    online: _online,
    bindingGeneration: _generation,
    binding: _identity?.binding,
    bundle: _bundle,
    session: _session,
    course: _course,
    playback: _playback,
    elapsedMs: _session == null ? 0 : _serverClock.elapsedMs(_session!),
    currentInFlight: _currentToken != null,
    heartbeatInFlight: _heartbeatToken != null,
    syncInProgress: _syncing,
    failure: _failure,
  );

  Stream<RuntimeSnapshot> watch() => Stream.multi((controller) {
    controller.add(snapshot);
    final subscription = _events.stream.listen(
      controller.add,
      onError: controller.addError,
      onDone: controller.close,
    );
    controller.onCancel = subscription.cancel;
  });
  void _emit() {
    _revision++;
    if (!_disposed) _events.add(snapshot);
  }

  bool get _canRequest =>
      _started && _readyForRequests && _online && _identity?.binding != null;
  Future<void> start() {
    if (_disposed) throw StateError('Runtime disposed');
    if (_started) return _starting ?? Future.value();
    _started = true;
    _readyForRequests = false;
    _identity = null;
    _bundle = null;
    _failure = null;
    final generation = ++_generation;
    final future = _start(generation);
    _starting = future;
    return future;
  }

  Future<void> _start(int generation) async {
    _emit();
    try {
      await _identityWrites;
      final identity = await ports.identity.load();
      if (!_valid(generation)) return;
      _identity = identity;
      await _restoreOffline(generation);
      if (!_valid(generation)) return;
      _readyForRequests = true;
      _kick();
    } catch (_) {
      if (_valid(generation)) {
        _failure = RuntimeFailure.identity;
        _started = false;
        _emit();
      }
    }
  }

  Future<void> stop() async {
    if (!_started) return;
    _started = false;
    _invalidate();
    _emit();
  }

  Future<void> dispose() async {
    if (_disposed) return;
    await stop();
    _disposed = true;
    await _events.close();
  }

  void _invalidate() {
    _readyForRequests = false;
    _generation++;
    _bundleGeneration++;
    _sessionGeneration++;
    _currentToken = _heartbeatToken = _refreshToken = null;
    _lastCurrentAt = null;
    _retryAt = 0;
    _currentPending = _refreshPending = _forcePending = _syncing = false;
    _terminalPending = false;
    _terminalHintId = null;
    _terminalIds.clear();
    _session = null;
    _course = null;
    _playback = LocalPlaybackStatus.valueIdle;
    _serverClock.reset();
    _cancelTimers();
  }

  void _cancelTimers() {
    _currentTask?.cancel();
    _currentTask = null;
    _heartbeatTask?.cancel();
    _heartbeatTask = null;
    _checksumTask?.cancel();
    _checksumTask = null;
  }

  Future<void> rebind(DeviceBinding? binding) async {
    if (!_started || _identity == null) throw StateError('Runtime not ready');
    if (_identity!.binding == binding) return;
    _invalidate();
    final generation = _generation;
    _identity = _identity!.withBinding(binding);
    final identity = _identity!;
    _bundle = null;
    _failure = null;
    _emit();
    // Save intents in order, including an intent superseded by a later rebind.
    _identityWrites = _identityWrites
        .then((_) => ports.identity.save(identity))
        .catchError((Object _) {
          if (_valid(generation)) {
            _failure = RuntimeFailure.persistence;
            _emit();
          }
        });
    await _identityWrites;
    if (!_valid(generation)) return;
    await _restoreOffline(generation);
    if (_valid(generation)) {
      _readyForRequests = true;
      _kick();
    }
  }

  bool _valid(int generation) =>
      _started && !_disposed && generation == _generation;
  Future<void> _restoreOffline(int generation) async {
    final binding = _identity!.binding;
    if (binding == null) return;
    try {
      final offline = await ports.offline.read(binding);
      if (!_valid(generation)) return;
      if (offline != null && offline.binding == binding) {
        _bundle = offline.bundle;
        _bundleGeneration++;
      }
    } catch (_) {
      if (_valid(generation)) _failure = RuntimeFailure.persistence;
    }
    if (_valid(generation)) _emit();
  }

  RequestContext _context({
    bool bundle = false,
    bool session = false,
    bool Function(int)? ownsRequest,
  }) {
    final generation = _generation;
    final bundleGeneration = _bundleGeneration;
    final sessionGeneration = _sessionGeneration;
    final sequence = ++_sequence;
    return RequestContext(
      identity: _identity!,
      bindingGeneration: generation,
      bundleGeneration: bundleGeneration,
      sessionGeneration: sessionGeneration,
      sequence: sequence,
      isCurrent:
          () =>
              _valid(generation) &&
              (ownsRequest == null || ownsRequest(sequence)) &&
              (!bundle || bundleGeneration == _bundleGeneration) &&
              (!session || sessionGeneration == _sessionGeneration),
    );
  }

  void _kick() {
    _emit();
    if (!_canRequest) return;
    current();
    refresh();
    heartbeat();
    _schedulePeriodic();
  }

  void _schedulePeriodic() {
    if (!_canRequest) return;
    _heartbeatTask ??= scheduler.schedule(policy.heartbeatInterval, () {
      _heartbeatTask = null;
      heartbeat();
      _schedulePeriodic();
    });
    _checksumTask ??= scheduler.schedule(policy.checksumInterval, () {
      _checksumTask = null;
      refresh();
      _schedulePeriodic();
    });
  }

  void setOnline(bool online) {
    if (_online == online || _disposed) return;
    _online = online;
    if (!online) _cancelTimers();
    _emit();
    if (online) _kick();
  }

  void current() {
    if (!_canRequest) return;
    _currentPending = true;
    _pumpCurrent();
  }

  void _pumpCurrent() {
    if (!_canRequest || !_currentPending || _currentToken != null) return;
    final earliest = math.max(
      _retryAt,
      _lastCurrentAt == null
          ? clock.monotonicMs
          : _lastCurrentAt! + CurrentSessionPolicy.minIntervalMs,
    );
    _currentTask?.cancel();
    _currentTask = null;
    if (earliest > clock.monotonicMs) {
      _currentTask = scheduler.schedule(
        Duration(milliseconds: earliest - clock.monotonicMs),
        () {
          _currentTask = null;
          _pumpCurrent();
        },
      );
      return;
    }
    _currentPending = false;
    final context = _context(
      bundle: true,
      session: true,
      ownsRequest: (sequence) => _currentToken == sequence,
    );
    _currentToken = context.sequence;
    _lastCurrentAt = clock.monotonicMs;
    _emit();
    unawaited(_fetchCurrent(context, clock.monotonicMs));
  }

  Future<void> _fetchCurrent(RequestContext context, int sentMs) async {
    try {
      final result = await ports.current.fetchCurrent(context);
      if (context.isCurrent) {
        _retryAt = 0;
        _failure = null;
        _applyCurrent(result, sentMs, clock.monotonicMs);
      } else if (_currentToken == context.sequence) {
        _currentPending = true;
      }
    } catch (_) {
      if (_currentToken == context.sequence) {
        _failure = RuntimeFailure.current;
        _retryAt = clock.monotonicMs + CurrentSessionPolicy.errorBackoffMs;
        _currentPending = true;
      }
    } finally {
      // Old finally blocks cannot unlock a request belonging to a new binding.
      if (_currentToken == context.sequence) {
        _currentToken = null;
        _emit();
        _pumpCurrent();
      }
    }
  }

  void _applyCurrent(CurrentSessionResult result, int sentMs, int receivedMs) {
    final next = result.session;
    if (next == null) {
      _sessionGeneration++;
      _session = null;
      _course = null;
      _playback = LocalPlaybackStatus.valueIdle;
      _terminalPending = false;
      _terminalHintId = null;
      _serverClock.reset();
      return;
    }
    if (next.id.isEmpty || next.version < 0 || next.state == null) {
      _rejectSession();
      return;
    }
    final previous = _session;
    if (!next.terminal) {
      if (_terminalIds.contains(next.id) ||
          (_terminalPending &&
              (_terminalHintId == null || _terminalHintId == next.id)))
        return;
      if (previous?.id == next.id) {
        if (next.version < previous!.version) return;
        if (next.version == previous.version &&
            (next.state != previous.state ||
                next.scheduleId != previous.scheduleId ||
                next.courseId != previous.courseId ||
                next.bundleChecksum != previous.bundleChecksum))
          return;
        if (next.state == ServerSessionState.valuePreview &&
            (previous.state == ServerSessionState.valueRunning ||
                previous.state == ServerSessionState.valuePaused))
          return;
      }
    }
    _serverClock.sample(
      serverNowMs: result.serverNowMs,
      sentMs: sentMs,
      receivedMs: receivedMs,
    );
    if (next.terminal) {
      final finishedHere =
          next.state == ServerSessionState.valueEnded &&
          previous?.id == next.id &&
          _course != null;
      _terminalIds.add(next.id);
      _terminalPending = false;
      _terminalHintId = null;
      _sessionGeneration++;
      _session = next;
      _playback =
          finishedHere
              ? LocalPlaybackStatus.valueFinished
              : LocalPlaybackStatus.valueIdle;
      if (!finishedHere) _course = null;
      return;
    }
    if (!_serverClock.isAnchored ||
        next.scheduleId.isEmpty ||
        next.courseId.isEmpty ||
        (next.state != ServerSessionState.valuePreview &&
            next.serverStartAtMs <= 0)) {
      _rejectSession();
      return;
    }
    _terminalPending = false;
    _terminalHintId = null;
    _sessionGeneration++;
    _session = next;
    if (_syncing || _bundle == null) {
      _course = null;
      _playback = LocalPlaybackStatus.valueIdle;
      if (!_syncing) refresh();
      return;
    }
    final matching = _bundle!.courses.where(
      (item) =>
          item.scheduleId == next.scheduleId && item.courseId == next.courseId,
    );
    final record = matching.firstOrNull;
    if (record != null && _contentMatches(record, next) && _ready(record)) {
      _applyCourse(record, next);
    } else {
      _course = null;
      _playback = LocalPlaybackStatus.valueIdle;
      unawaited(_loadCourse(_context(bundle: true, session: true), next));
    }
  }

  void _rejectSession() {
    _sessionGeneration++;
    _session = null;
    _course = null;
    _playback = LocalPlaybackStatus.valueIdle;
    _serverClock.reset();
    _failure = RuntimeFailure.invalidSession;
  }

  bool _ready(CourseRecord record) =>
      record.mediaReady ||
      _identity!.binding!.mediaPolicy == MediaPolicy.valueMetadataOnly;
  // Session bundleChecksum identifies one schedule's content, not the daily bundle.
  bool _contentMatches(CourseRecord record, RuntimeSession session) =>
      record.contentChecksum.isNotEmpty &&
      record.contentChecksum == session.bundleChecksum;
  void _applyCourse(CourseRecord record, RuntimeSession session) {
    _course = record;
    _playback = switch (session.state) {
      ServerSessionState.valuePreview => LocalPlaybackStatus.valuePreview,
      ServerSessionState.valuePaused => LocalPlaybackStatus.valuePaused,
      ServerSessionState.valueRunning => LocalPlaybackStatus.valueRunning,
      _ => LocalPlaybackStatus.valueIdle,
    };
  }

  Future<void> _loadCourse(
    RequestContext context,
    RuntimeSession session,
  ) async {
    try {
      final record = await ports.schedules.loadCourse(
        context,
        session,
        context.binding.mediaPolicy,
      );
      if (!context.isCurrent) return;
      if (record == null ||
          record.scheduleId != session.scheduleId ||
          record.courseId != session.courseId ||
          !_contentMatches(record, session) ||
          !_ready(record)) {
        _failure = RuntimeFailure.course;
      } else {
        _bundle = ScheduleBundle(
          checksum: _bundle!.checksum,
          courses: [
            ..._bundle!.courses.where((c) => c.scheduleId != record.scheduleId),
            record,
          ],
        );
        _applyCourse(record, session);
        _persistBundle(context);
      }
    } catch (_) {
      if (context.isCurrent) _failure = RuntimeFailure.course;
    }
    if (context.isCurrent) _emit();
  }

  void sessionHint({String? sessionId, bool terminal = false}) {
    if (!_started || _identity?.binding == null) return;
    _sessionGeneration++;
    if (terminal) {
      _terminalPending = true;
      _terminalHintId = sessionId;
      if (sessionId == null || _session == null || _session!.id == sessionId) {
        _course = null;
        _playback = LocalPlaybackStatus.valueIdle;
      }
    }
    _emit();
    current();
  }

  void dismissPlayback() {
    if (!_started) return;
    _sessionGeneration++;
    _course = null;
    _playback = LocalPlaybackStatus.valueIdle;
    _emit();
  }

  void heartbeat() {
    if (!_canRequest || _heartbeatToken != null) return;
    final context = _context(
      ownsRequest: (sequence) => _heartbeatToken == sequence,
    );
    _heartbeatToken = context.sequence;
    _emit();
    unawaited(_sendHeartbeat(context));
  }

  Future<void> _sendHeartbeat(RequestContext context) async {
    try {
      final result = await ports.heartbeat.sendHeartbeat(context, snapshot);
      if (!context.isCurrent) return;
      if (result.bindingChanged && result.binding != _identity!.binding) {
        await rebind(result.binding);
      } else if (result.sessionOutdated) {
        current();
      }
    } catch (_) {
      if (context.isCurrent) _failure = RuntimeFailure.heartbeat;
    } finally {
      if (_heartbeatToken == context.sequence) {
        _heartbeatToken = null;
        _emit();
      }
    }
  }

  void refresh({bool force = false}) {
    if (!_canRequest) return;
    if (_refreshToken != null) {
      _refreshPending = true;
      _forcePending |= force;
      return;
    }
    final context = _context(
      ownsRequest: (sequence) => _refreshToken == sequence,
    );
    _refreshToken = context.sequence;
    unawaited(_refresh(context, force));
  }

  Future<void> _refresh(RequestContext context, bool force) async {
    var syncing = false;
    try {
      final checksum = await ports.schedules.checksum(context);
      if (!context.isCurrent) return;
      if (checksum.isEmpty) {
        _failure = RuntimeFailure.invalidBundle;
        return;
      }
      if (!force &&
          _bundle?.checksum == checksum &&
          _bundle!.courses.every(_ready))
        return;
      syncing = true;
      _syncing = true;
      _bundleGeneration++;
      _sessionGeneration++;
      _course = null;
      _playback = LocalPlaybackStatus.valueIdle;
      _emit();
      final result = await ports.schedules.synchronize(
        context,
        checksum,
        context.binding.mediaPolicy,
      );
      if (!context.isCurrent) return;
      if (result.checksum != checksum || !result.courses.every(_ready)) {
        _failure = RuntimeFailure.invalidBundle;
        return;
      }
      _bundle = result;
      _bundleGeneration++;
      _failure = null;
      _persistBundle(context);
      // Downloads never retain a start closure. Re-fetch authority after commit.
      current();
    } catch (_) {
      if (context.isCurrent)
        _failure = syncing ? RuntimeFailure.sync : RuntimeFailure.checksum;
    } finally {
      if (_refreshToken == context.sequence) {
        _refreshToken = null;
        _syncing = false;
        final pending = _refreshPending;
        final forceNext = _forcePending;
        _refreshPending = _forcePending = false;
        _emit();
        if (pending) refresh(force: forceNext);
      }
    }
  }

  void _persistBundle(RequestContext context) {
    final offline = OfflineSnapshot(binding: context.binding, bundle: _bundle!);
    // Persistence has its own bundle lease after the transport request retires.
    final persistence = _context(bundle: true);
    _offlineWrites = _offlineWrites.then((_) async {
      if (!persistence.isCurrent) return;
      try {
        await ports.offline.write(offline);
      } catch (_) {
        if (persistence.isCurrent) {
          _failure = RuntimeFailure.persistence;
          _emit();
        }
      }
    });
  }
}
