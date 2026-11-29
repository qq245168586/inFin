import 'dart:async';
import 'dart:convert';
import 'dart:io';
import 'dart:math';
import 'package:tv_contracts/tv_contracts.dart';
import 'package:tv_infrastructure/tv_infrastructure.dart';
import 'package:tv_runtime/tv_runtime.dart';
import 'schedule_codec.dart';
import 'session_codec.dart';

class StaleRequestException implements Exception {
  const StaleRequestException();
}

class AppRuntimePorts
    implements
        IdentityPort,
        CurrentSessionPort,
        HeartbeatPort,
        SchedulePort,
        OfflinePort {
  AppRuntimePorts({
    required this.store,
    required this.gateway,
    required this.mediaCache,
    required this.deviceId,
    required this.appVersion,
    required this.platform,
    required this.clientId,
    DateTime Function()? now,
    this.onSyncProgress,
    this.onMediaFailure,
  }) : _now = now ?? DateTime.now;

  final JsonStore store;
  final ApiGateway gateway;
  final MediaCache mediaCache;
  final String deviceId, appVersion, platform, clientId;
  final DateTime Function() _now;
  final void Function(int completed, int total)? onSyncProgress;
  final FutureOr<void> Function(String source, String code)? onMediaFailure;
  DeviceIdentity? _identity;
  DeviceIdentity? get currentDeviceIdentity => _identity;
  late final RuntimePorts ports = RuntimePorts(
    identity: this,
    current: this,
    heartbeat: this,
    schedules: this,
    offline: this,
  );
  static final _identityTails = Expando<Future<void>>();
  final _mediaOperations = <Future<void>>{};
  int _cacheGeneration = 0;
  bool _clearing = false;

  static Future<T> _identityOperation<T>(
    JsonStore store,
    Future<T> Function() action,
  ) {
    final operation = (_identityTails[store] ?? Future<void>.value()).then(
      (_) => action(),
    );
    _identityTails[store] = operation.then<void>(
      (_) {},
      onError: (Object _, StackTrace __) {},
    );
    return operation;
  }

  /// Bootstrap identity before connection configuration exists; no network required.
  static Future<DeviceIdentity> loadIdentity(
    JsonStore store,
    String deviceId,
  ) => _identityOperation(store, () async {
    final saved = await store.read(ApplicationFields.identity);
    if (saved != null) {
      final namespace =
          SessionCodec.text(saved[ApplicationFields.namespace]).toLowerCase();
      final screen = SessionCodec.integer(saved[ApplicationFields.screen]);
      return DeviceIdentity(
        deviceId:
            SessionCodec.text(saved[ApplicationFields.deviceId]).toUpperCase(),
        pairToken: SessionCodec.text(saved[ApplicationFields.pairToken]),
        binding:
            namespace.isEmpty && screen == 0
                ? null
                : DeviceBinding(namespace: namespace, screenNumber: screen),
      );
    }
    final random = Random.secure();
    final identity = DeviceIdentity(
      deviceId: deviceId.trim().toUpperCase(),
      pairToken:
          List<String>.generate(
            PairingPolicy.tokenEntropyBytes,
            (_) => random
                .nextInt(PairingPolicy.byteValueCount)
                .toRadixString(PairingPolicy.hexRadix)
                .padLeft(PairingPolicy.hexByteDigits, '0'),
          ).join().toUpperCase(),
    );
    await store.write(ApplicationFields.identity, _identityJson(identity));
    return identity;
  });

  static Map<String, Object?> _identityJson(DeviceIdentity identity) => {
    ApplicationFields.deviceId: identity.deviceId,
    ApplicationFields.pairToken: identity.pairToken,
    ApplicationFields.namespace: identity.binding?.namespace ?? '',
    ApplicationFields.screen: identity.binding?.screenNumber ?? 0,
  };

  @override
  Future<DeviceIdentity> load() async {
    final result = await loadIdentity(store, deviceId);
    _identity = result;
    return result;
  }

  @override
  Future<void> save(DeviceIdentity identity) =>
      _identityOperation(store, () async {
        await store.write(ApplicationFields.identity, _identityJson(identity));
        _identity = identity;
      });

  void _guard(RequestContext context, [int? generation]) {
    if (!context.isCurrent ||
        _clearing ||
        (generation != null && generation != _cacheGeneration)) {
      throw const StaleRequestException();
    }
  }

  Map<String, String> _scope(DeviceIdentity identity) => {
    Query.accountNamespace: identity.binding?.namespace.toLowerCase() ?? '',
    Query.deviceId: identity.deviceId.toUpperCase(),
    Query.screenNumber: '${identity.binding?.screenNumber ?? 0}',
  };
  Map<String, String> _dailyQuery(RequestContext context) => {
    ..._scope(context.identity),
    Query.date: ScheduleCodec.date(_now()),
    Query.timeZone: CoursePolicy.timeZone,
  };

  @override
  Future<CurrentSessionResult> fetchCurrent(RequestContext context) async {
    _guard(context);
    final data = await gateway.getJson(
      CurrentSessionApi.path,
      query: _scope(context.identity),
    );
    _guard(context);
    return SessionCodec.current(data);
  }

  @override
  Future<HeartbeatResult> sendHeartbeat(
    RequestContext context,
    RuntimeSnapshot snapshot,
  ) async {
    _guard(context);
    final body = await _statusBody(
      context.identity,
      snapshot,
      check: () => _guard(context),
    );
    _guard(context);
    final data = await gateway.postJson(ScreenHeartbeatApi.path, body);
    _guard(context);
    return SessionCodec.heartbeat(data, context.identity);
  }

  /// Registration never saves or applies binding; runtime.rebind owns that decision.
  Future<HeartbeatResult> registerBinding(DeviceBinding binding) async {
    final identity = _identity ?? await load();
    final data = await gateway.postJson(
      BindScreenApi.path,
      await _statusBody(identity.withBinding(binding), null),
    );
    return SessionCodec.heartbeat(data, identity);
  }

  Future<HeartbeatResult> sendPresence() async {
    final identity = _identity ?? await load();
    final data = await gateway.postJson(
      ScreenHeartbeatApi.path,
      await _statusBody(identity, null),
    );
    return SessionCodec.heartbeat(data, identity);
  }

  Future<Map<String, Object?>> _statusBody(
    DeviceIdentity identity,
    RuntimeSnapshot? snapshot, {
    void Function()? check,
  }) async {
    var bytes = 0;
    var count = 0;
    DateTime? updated;
    final exists = await mediaCache.root.exists();
    check?.call();
    if (exists) {
      await for (final file in mediaCache.root.list(followLinks: false)) {
        check?.call();
        if (file is! File) continue;
        final stat = await file.stat();
        check?.call();
        bytes += stat.size;
        count++;
        if (updated == null || stat.modified.isAfter(updated)) {
          updated = stat.modified;
        }
      }
      check?.call();
    }
    final playback = switch (snapshot?.playback) {
      LocalPlaybackStatus.valuePreview => HeartbeatPlaybackState.valuePreview,
      LocalPlaybackStatus.valueRunning => HeartbeatPlaybackState.valueRunning,
      LocalPlaybackStatus.valuePaused => HeartbeatPlaybackState.valuePaused,
      _ => HeartbeatPlaybackState.valueIdle,
    };
    return {
      ScreenStatusFields.accountNamespace:
          identity.binding?.namespace.toLowerCase() ?? '',
      ScreenStatusFields.deviceId: identity.deviceId.toUpperCase(),
      ScreenStatusFields.screenNumber: identity.binding?.screenNumber ?? 0,
      ScreenStatusFields.pairToken: identity.pairToken,
      ScreenStatusFields.mqttClientId: clientId,
      ScreenStatusFields.appVersion: appVersion,
      ScreenStatusFields.platform: platform,
      ScreenStatusFields.playbackState: playback.wireValue,
      ScreenStatusFields.activeScheduleId: snapshot?.session?.scheduleId ?? '',
      ScreenStatusFields.previewMode:
          playback == HeartbeatPlaybackState.valuePreview,
      ScreenStatusFields.playbackSessionId: snapshot?.session?.id ?? '',
      ScreenStatusFields.sessionVersion: snapshot?.session?.version ?? 0,
      ScreenStatusFields.bundleChecksum: snapshot?.bundle?.checksum ?? '',
      ScreenStatusFields.playbackElapsedMs: snapshot?.elapsedMs ?? 0,
      ScreenStatusFields.updateState: '',
      ScreenStatusFields.updateTargetVersion: '',
      ScreenStatusFields.updateProgressPercent: 0,
      ScreenStatusFields.updateMessage: '',
      ScreenStatusFields.cacheBytes: bytes,
      ScreenStatusFields.cacheFileCount: count,
      ScreenStatusFields.cacheUpdatedAt:
          updated?.toUtc().toIso8601String() ?? '',
    };
  }

  @override
  Future<String> checksum(RequestContext context) async {
    _guard(context);
    final data = await gateway.getJson(
      DailyChecksumApi.path,
      query: _dailyQuery(context),
    );
    _guard(context);
    return SessionCodec.text(data[BundleFields.checksum]);
  }

  Future<T> _mediaOperation<T>(
    Future<T> Function(int generation) action,
  ) async {
    if (_clearing) throw const StaleRequestException();
    final done = Completer<void>();
    _mediaOperations.add(done.future);
    try {
      return await action(_cacheGeneration);
    } finally {
      done.complete();
      _mediaOperations.remove(done.future);
    }
  }

  MediaPolicy _policy(RequestContext context, MediaPolicy requested) =>
      context.binding.mediaPolicy == MediaPolicy.valueMetadataOnly
          ? MediaPolicy.valueMetadataOnly
          : requested;

  @override
  Future<ScheduleBundle> synchronize(
    RequestContext context,
    String checksum,
    MediaPolicy mediaPolicy,
  ) => _mediaOperation((generation) async {
    _guard(context, generation);
    final data = await gateway.getJson(
      DailyBundleApi.path,
      query: _dailyQuery(context),
    );
    _guard(context, generation);
    final rawSchedules = data[BundleFields.schedules];
    if (rawSchedules is! List) {
      throw const FormatException('Schedule list missing');
    }
    final schedules =
        rawSchedules.map(SessionCodec.object).where((source) {
          final start = SessionCodec.text(source[ScheduleFields.beginTime]);
          return start.isEmpty ||
              ScheduleCodec.date(DateTime.parse(start)) ==
                  ScheduleCodec.date(_now());
        }).toList();
    final courses = await _prepare(
      schedules,
      data[BundleFields.resources],
      _policy(context, mediaPolicy),
      () => _guard(context, generation),
      download: true,
    );
    _guard(context, generation);
    return ScheduleBundle(
      checksum: SessionCodec.text(data[BundleFields.checksum]),
      courses: courses,
    );
  });

  @override
  Future<CourseRecord?> loadCourse(
    RequestContext context,
    RuntimeSession session,
    MediaPolicy mediaPolicy,
  ) => _mediaOperation((generation) async {
    _guard(context, generation);
    final data = await gateway.getJson(
      ScheduleBundleApi.path,
      query: {Query.scheduleId: session.scheduleId},
    );
    _guard(context, generation);
    final raw = data[BundleFields.schedule];
    if (raw == null) return null;
    final source = {...SessionCodec.object(raw)};
    if (data[BundleFields.coursePlan] != null) {
      source[BundleFields.coursePlan] = data[BundleFields.coursePlan];
    }
    final courses = await _prepare(
      [source],
      data[BundleFields.resources],
      _policy(context, mediaPolicy),
      () => _guard(context, generation),
      download: true,
    );
    _guard(context, generation);
    final result = courses.single;
    if (result.scheduleId != session.scheduleId ||
        (session.courseId.isNotEmpty && result.courseId != session.courseId)) {
      throw const FormatException('Course scope mismatch');
    }
    return result;
  });

  List<Map<String, Object?>> _resources(
    List<Map<String, Object?>> schedules,
    Object? raw,
  ) {
    final byUrl = <String, Map<String, Object?>>{};
    for (final item in ScheduleCodec.list(raw)) {
      final resource = SessionCodec.object(item);
      final url = SessionCodec.text(resource[MediaFields.url]);
      if (url.isNotEmpty) byUrl[url] = {...resource};
    }
    for (final source in schedules) {
      final course = ScheduleCodec.object(source[ScheduleFields.course]);
      final logo = ScheduleCodec.object(course[ScheduleFields.logoMedia]);
      final url = SessionCodec.text(logo[MediaFields.url]);
      if (url.isNotEmpty) {
        byUrl.putIfAbsent(
          url,
          () => {
            ...logo,
            MediaFields.extension: _extension(logo, fallback: '.png'),
          },
        );
      }
      for (final url in ScheduleCodec.requiredMedia(source)) {
        if (url.isNotEmpty) {
          byUrl.putIfAbsent(url, () => {MediaFields.url: url});
        }
      }
    }
    return byUrl.values.toList();
  }

  static String _extension(
    Map<String, Object?> resource, {
    String fallback = '.mp4',
  }) {
    var extension = SessionCodec.text(resource[MediaFields.extension]);
    if (extension.isEmpty) {
      final name = SessionCodec.text(resource[MediaFields.filename]);
      final path =
          Uri.tryParse(
            name.isEmpty ? SessionCodec.text(resource[MediaFields.url]) : name,
          )?.path ??
          '';
      final match = RegExp(r'\.[a-zA-Z0-9]+$').firstMatch(path);
      extension = match?.group(0) ?? fallback;
    }
    return extension.startsWith('.')
        ? extension.toLowerCase()
        : '.${extension.toLowerCase()}';
  }

  MediaResource _resource(Map<String, Object?> value) {
    final source = Uri.parse(SessionCodec.text(value[MediaFields.url]));
    final base = gateway.baseUri.replace(
      path: '${gateway.baseUri.path.replaceFirst(RegExp(r'/+$'), '')}/',
    );
    final uri = base.resolveUri(source);
    final loopback =
        gateway.testOnlyAllowLoopbackHttp &&
        uri.scheme == 'http' &&
        (uri.host == '127.0.0.1' || uri.host == '::1');
    if ((!loopback && uri.scheme != 'https') ||
        uri.host.isEmpty ||
        uri.userInfo.isNotEmpty ||
        uri.hasFragment) {
      throw const FormatException('Invalid media URI');
    }
    final checksum = SessionCodec.text(value[MediaFields.checksum]);
    final size = SessionCodec.integer(value[MediaFields.sizeBytes]);
    return MediaResource(
      uri: uri,
      checksum: checksum.isEmpty ? null : checksum,
      sizeBytes: size > 0 ? size : null,
      extension: _extension(value),
    );
  }

  Future<File?> _verified(MediaResource resource, void Function() check) async {
    // Never consult paths from a snapshot. Rebuild the private cache filename.
    final expected = File(
      '${mediaCache.root.path}/${resource.cacheKey}${resource.extension}',
    );
    final type = await FileSystemEntity.type(expected.path, followLinks: false);
    check();
    if (type != FileSystemEntityType.file) return null;
    final root = await mediaCache.root.resolveSymbolicLinks();
    check();
    final path = await expected.resolveSymbolicLinks();
    check();
    if (File(path).parent.path != root) return null;
    final result = await mediaCache.find(resource);
    check();
    return result;
  }

  Future<List<CourseRecord>> _prepare(
    List<Map<String, Object?>> sources,
    Object? rawResources,
    MediaPolicy policy,
    void Function() check, {
    required bool download,
  }) async {
    final resources = _resources(sources, rawResources);
    final logoUrls =
        sources
            .map(
              (source) => SessionCodec.text(
                ScheduleCodec.object(
                  ScheduleCodec.object(
                    source[ScheduleFields.course],
                  )[ScheduleFields.logoMedia],
                )[MediaFields.url],
              ),
            )
            .toSet();
    final selected =
        resources
            .where(
              (item) =>
                  policy != MediaPolicy.valueMetadataOnly ||
                  logoUrls.contains(SessionCodec.text(item[MediaFields.url])),
            )
            .toList();
    final local = <String, String>{};
    var completed = 0;
    for (final item in selected) {
      check();
      try {
        final resource = _resource(item);
        if (download) {
          await mediaCache.ensure(resource);
          check();
        }
        final file = await _verified(resource, check);
        check();
        if (file != null) {
          local[SessionCodec.text(item[MediaFields.url])] = file.path;
        }
      } on StaleRequestException {
        rethrow;
      } catch (error) {
        if (error is! ApiFailure &&
            error is! CacheFailure &&
            error is! FileSystemException &&
            error is! FormatException &&
            error is! ArgumentError) {
          rethrow;
        }
        check();
        try {
          await onMediaFailure?.call(
            SessionCodec.text(item[MediaFields.url]),
            error.runtimeType.toString(),
          );
        } catch (_) {
          /* Diagnostics must not break remaining media synchronization. */
        }
        check();
      }
      completed++;
      check();
      if (download) onSyncProgress?.call(completed, selected.length);
    }
    check();
    return sources
        .map(
          (source) => ScheduleCodec.record(
            source,
            mediaPolicy: policy,
            localMedia: local,
            resources: resources,
          ),
        )
        .toList();
  }

  String _offlineKey(DeviceBinding binding) => jsonEncode([
    ApplicationFields.offlinePrefix,
    binding.namespace,
    binding.screenNumber,
  ]);

  @override
  Future<void> write(OfflineSnapshot snapshot) =>
      store.write(_offlineKey(snapshot.binding), {
        ApplicationFields.namespace: snapshot.binding.namespace,
        ApplicationFields.screen: snapshot.binding.screenNumber,
        BundleFields.checksum: snapshot.bundle.checksum,
        ApplicationFields.courses: [
          for (final course in snapshot.bundle.courses)
            {
              ApplicationFields.scheduleId: course.scheduleId,
              ApplicationFields.courseId: course.courseId,
              ApplicationFields.payload: course.payload,
            },
        ],
      });

  @override
  Future<OfflineSnapshot?> read(DeviceBinding binding) => _mediaOperation((
    generation,
  ) async {
    void check() {
      if (_clearing || generation != _cacheGeneration) {
        throw const StaleRequestException();
      }
    }

    final data = await store.read(_offlineKey(binding));
    check();
    if (data == null) return null;
    if (data[ApplicationFields.namespace] != binding.namespace ||
        data[ApplicationFields.screen] != binding.screenNumber) {
      return null;
    }
    final courses = <CourseRecord>[];
    for (final entry in ScheduleCodec.list(data[ApplicationFields.courses])) {
      final row = SessionCodec.object(entry);
      final payload = SessionCodec.object(row[ApplicationFields.payload]);
      final original = SessionCodec.object(payload[ApplicationFields.payload]);
      final result = await _prepare(
        [original],
        payload[ApplicationFields.mediaResources],
        binding.mediaPolicy,
        check,
        download: false,
      );
      check();
      if (result.single.scheduleId != row[ApplicationFields.scheduleId] ||
          result.single.courseId != row[ApplicationFields.courseId]) {
        return null;
      }
      courses.add(result.single);
    }
    check();
    return OfflineSnapshot(
      binding: binding,
      bundle: ScheduleBundle(
        checksum: SessionCodec.text(data[BundleFields.checksum]),
        courses: courses,
      ),
    );
  });

  /// Caller must stop runtime and native playback first. Identity is never deleted.
  Future<void> clearCachedMedia() => clearMediaCache();

  /// Caller must stop runtime and native playback first. Identity is never deleted.
  Future<void> clearMediaCache() async {
    if (_clearing) throw StateError('Cache clear already in progress');
    _clearing = true;
    _cacheGeneration++;
    try {
      await Future.wait(_mediaOperations.toList());
      final root = mediaCache.root.absolute;
      if (root.path == root.parent.path) throw StateError('Unsafe cache root');
      final type = await FileSystemEntity.type(root.path, followLinks: false);
      if (type == FileSystemEntityType.link) {
        throw StateError('Linked cache root');
      }
      if (type != FileSystemEntityType.notFound) {
        await root.delete(recursive: true);
      }
      await root.create(recursive: true);
    } finally {
      _clearing = false;
    }
  }
}
