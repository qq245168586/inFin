import 'dart:async';
import 'dart:convert';
import 'dart:io';
import 'dart:typed_data';
import 'package:dio/dio.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:infini_tv_flutter/application/runtime_ports.dart';
import 'package:tv_contracts/tv_contracts.dart' hide Headers;
import 'package:tv_infrastructure/tv_infrastructure.dart';
import 'package:tv_runtime/tv_runtime.dart';
import 'schedule_codec_test.dart' show scheduleFixture;

class FakeHttp implements HttpClientAdapter {
  final requests = <RequestOptions>[];
  FutureOr<Map<String, Object?>> Function(RequestOptions)? respond;
  @override
  Future<ResponseBody> fetch(
    RequestOptions options,
    Stream<Uint8List>? stream,
    Future<void>? cancelFuture,
  ) async {
    requests.add(options);
    return ResponseBody.fromString(
      jsonEncode(await respond!(options)),
      200,
      headers: {
        Headers.contentTypeHeader: ['application/json'],
      },
    );
  }

  @override
  void close({bool force = false}) {}
}

void main() {
  late Directory root;
  late FakeHttp http;
  late ApiGateway gateway;
  late MediaCache cache;
  late JsonStore store;
  late AppRuntimePorts adapter;
  late List<String> downloads;
  final binding = DeviceBinding(namespace: 'venue', screenNumber: 1);
  RequestContext context({DeviceBinding? scope, bool Function()? current}) =>
      RequestContext(
        identity: DeviceIdentity(
          deviceId: 'DEVICE',
          pairToken: 'token',
          binding: scope ?? binding,
        ),
        bindingGeneration: 1,
        bundleGeneration: 1,
        sessionGeneration: 1,
        sequence: 1,
        isCurrent: current ?? () => true,
      );
  setUp(() async {
    root = await Directory.systemTemp.createTemp('runtime-ports-');
    http = FakeHttp();
    gateway = ApiGateway(
      baseUri: Uri.parse('https://fixture.invalid/api'),
      headers: () => const ApiIdentity(appVersion: 'test'),
      policy: HttpPolicy(
        connectTimeout: const Duration(seconds: 1),
        sendTimeout: const Duration(seconds: 1),
        receiveTimeout: const Duration(seconds: 1),
        maxGetAttempts: 1,
        retryDelay: Duration.zero,
      ),
      adapter: http,
    );
    downloads = [];
    cache = MediaCache(
      root: Directory('${root.path}/media'),
      maxPending: 4,
      download: (uri, _) async* {
        downloads.add(uri.path);
        yield [1, 2, 3];
      },
    );
    store = JsonStore(Directory('${root.path}/store'));
    adapter = AppRuntimePorts(
      store: store,
      gateway: gateway,
      mediaCache: cache,
      deviceId: 'device',
      appVersion: 'test',
      platform: 'test-platform',
      clientId: 'test-client',
      now: () => DateTime.utc(2026, 11, 18, 16, 30),
    );
  });
  tearDown(() async {
    gateway.close();
    await root.delete(recursive: true);
  });

  test(
    'APP-PORTS-001 identity token persists and binding saves serialize',
    () async {
      final identity = await adapter.load();
      expect(identity.deviceId, 'DEVICE');
      expect(identity.pairToken, matches(RegExp(r'^[0-9A-F]{8}$')));
      expect((await adapter.load()).pairToken, identity.pairToken);
      final bound = identity.withBinding(binding);
      final first = adapter.save(bound);
      final last = adapter.save(identity);
      await Future.wait([first, last]);
      expect(adapter.currentDeviceIdentity?.binding, isNull);
      expect(
        (await store.read(ApplicationFields.identity))?[ApplicationFields
            .pairToken],
        identity.pairToken,
      );
    },
  );

  test(
    'APP-PORTS-002 date uses server zone and current codec is shared',
    () async {
      http.respond =
          (request) =>
              request.uri.path.endsWith('daily-checksum')
                  ? {'checksum': 'daily'}
                  : {'serverNowMs': 123, 'session': null};
      expect(await adapter.checksum(context()), 'daily');
      expect(http.requests.single.uri.queryParameters['date'], '2026-11-19');
      expect(
        http.requests.single.uri.queryParameters['timeZone'],
        'Asia/Shanghai',
      );
      expect(http.requests.single.uri.path, '/api/tv/daily-checksum');
      expect((await adapter.fetchCurrent(context())).serverNowMs, 123);
    },
  );

  test('APP-PORTS-003 late responses cannot publish', () async {
    var current = true;
    final response = Completer<Map<String, Object?>>();
    http.respond = (_) => response.future;
    final operation = adapter.checksum(context(current: () => current));
    await Future<void>.delayed(Duration.zero);
    current = false;
    response.complete({'checksum': 'stale'});
    await expectLater(operation, throwsA(isA<StaleRequestException>()));
  });

  test('APP-PORTS-004 real bundle resources and offline integrity', () async {
    http.respond =
        (_) => {
          'checksum': 'daily',
          'schedules': [
            {...scheduleFixture(), 'contentChecksum': 'course-content'},
          ],
          'resources': [
            {'url': '/media/warm.mp4'},
            {'url': '/media/train.mp4'},
          ],
        };
    final bundle = await adapter.synchronize(
      context(),
      'daily',
      MediaPolicy.valueCacheRequired,
    );
    expect(bundle.courses.single.mediaReady, isTrue);
    expect(bundle.checksum, 'daily');
    expect(bundle.courses.single.contentChecksum, 'course-content');
    expect(
      downloads,
      containsAll(['/media/warm.mp4', '/media/train.mp4', '/media/logo.png']),
    );
    await adapter.write(OfflineSnapshot(binding: binding, bundle: bundle));
    expect(
      (await adapter.read(binding))?.bundle.courses.single.contentChecksum,
      'course-content',
    );
    expect(
      (await adapter.read(binding))?.bundle.courses.single.mediaReady,
      isTrue,
    );
    final paths =
        bundle.courses.single.payload[ApplicationFields.localMedia] as Map;
    await File(paths['/media/train.mp4'] as String).writeAsBytes([9, 9, 9]);
    final offline = await adapter.read(binding);
    expect(offline?.bundle.courses.single.mediaReady, isFalse);
    expect(
      (offline!.bundle.courses.single.payload[ApplicationFields.localMedia]
              as Map)
          .containsKey('/media/train.mp4'),
      isFalse,
    );
    expect(
      await adapter.read(DeviceBinding(namespace: 'other', screenNumber: 1)),
      isNull,
    );
  });

  test('APP-PORTS-005 metadata screens cache logos but never videos', () async {
    http.respond =
        (_) => {
          'checksum': 'daily',
          'schedules': [scheduleFixture()],
          'resources': [
            {'url': '/media/warm.mp4'},
            {'url': '/media/train.mp4'},
          ],
        };
    for (final screen in [2, 4]) {
      final result = await adapter.synchronize(
        context(scope: DeviceBinding(namespace: 'venue', screenNumber: screen)),
        'daily',
        MediaPolicy.valueCacheRequired,
      );
      expect(result.courses.single.mediaReady, isTrue);
    }
    expect(downloads, ['/media/logo.png']);
  });

  test(
    'APP-PORTS-013 metadata screens allow only referenced logos regardless of media extension',
    () async {
      http.respond =
          (_) => {
            'checksum': 'daily',
            'schedules': [scheduleFixture()],
            'resources': [
              {'url': '/media/not-a-logo.mov'},
              {'url': '/media/not-a-logo.webm'},
              {'url': '/media/no-extension'},
              {'url': '/media/unreferenced.png'},
            ],
          };
      await adapter.synchronize(
        context(scope: DeviceBinding(namespace: 'venue', screenNumber: 2)),
        'daily',
        MediaPolicy.valueCacheRequired,
      );
      expect(downloads, ['/media/logo.png']);
    },
  );

  test(
    'APP-PORTS-006 heartbeat sends every contract field and decodes binding',
    () async {
      http.respond =
          (_) => {
            'data': {
              'deviceId': 'DEVICE',
              'accountNamespace': 'venue',
              'screenNumber': 4,
              'sessionOutdated': true,
            },
          };
      const session = RuntimeSession(
        id: 'session',
        version: 7,
        state: ServerSessionState.valuePaused,
        scheduleId: '12',
        courseId: '34',
        bundleChecksum: 'daily',
      );
      final snapshot = RuntimeSnapshot(
        instanceId: 'test',
        revision: 1,
        started: true,
        online: true,
        bindingGeneration: 1,
        binding: binding,
        bundle: ScheduleBundle(checksum: 'daily', courses: []),
        session: session,
        course: null,
        playback: LocalPlaybackStatus.valuePaused,
        elapsedMs: 1234,
        currentInFlight: false,
        heartbeatInFlight: true,
        syncInProgress: false,
        failure: null,
      );
      final result = await adapter.sendHeartbeat(context(), snapshot);
      expect(result.sessionOutdated, isTrue);
      expect(result.binding?.screenNumber, 4);
      expect(result.bindingChanged, isTrue);
      final request = http.requests.single;
      expect(request.method, 'POST');
      expect(request.uri.path, '/api/tv/screens/heartbeat');
      expect(jsonDecode(request.data as String), {
        'accountNamespace': 'venue',
        'deviceId': 'DEVICE',
        'screenNumber': 1,
        'pairToken': 'token',
        'mqttClientId': 'test-client',
        'appVersion': 'test',
        'platform': 'test-platform',
        'playbackState': 'PAUSED',
        'activeScheduleId': '12',
        'previewMode': false,
        'playbackSessionId': 'session',
        'sessionVersion': 7,
        'bundleChecksum': 'daily',
        'playbackElapsedMs': 1234,
        'updateState': '',
        'updateTargetVersion': '',
        'updateProgressPercent': 0,
        'updateMessage': '',
        'cacheBytes': 0,
        'cacheFileCount': 0,
        'cacheUpdatedAt': '',
      });
      expect(adapter.currentDeviceIdentity, isNull);
    },
  );

  test(
    'APP-PORTS-007 bootstrap before configuration and binding POST has no save',
    () async {
      final identities = await Future.wait([
        AppRuntimePorts.loadIdentity(store, 'device'),
        AppRuntimePorts.loadIdentity(store, 'device'),
      ]);
      expect(identities.first.pairToken, identities.last.pairToken);
      expect(http.requests, isEmpty);
      http.respond =
          (_) => {
            'data': {
              'deviceId': 'DEVICE',
              'accountNamespace': 'venue',
              'screenNumber': 1,
            },
          };
      final registration = await adapter.registerBinding(binding);
      expect(registration.binding, binding);
      expect(adapter.currentDeviceIdentity?.binding, isNull);
      expect((await store.read(ApplicationFields.identity))?['namespace'], '');
      expect(http.requests.last.uri.path, '/api/tv/screens/bind');
      await adapter.sendPresence();
      expect(
        jsonDecode(http.requests.last.data as String),
        containsPair('screenNumber', 0),
      );
    },
  );

  test(
    'APP-PORTS-008 loadCourse uses schedule-bundle and checks identity',
    () async {
      http.respond =
          (_) => {
            'schedule': scheduleFixture(),
            'coursePlan': {'sections': []},
            'resources': [],
          };
      const session = RuntimeSession(
        id: 's',
        version: 1,
        state: ServerSessionState.valueRunning,
        scheduleId: '12',
        courseId: '34',
        bundleChecksum: 'daily',
      );
      final result = await adapter.loadCourse(
        context(),
        session,
        MediaPolicy.valueCacheRequired,
      );
      expect(result?.mediaReady, isTrue);
      expect(result?.payload[BundleFields.coursePlan], {'sections': []});
      expect(http.requests.single.uri.path, '/api/tv/schedule-bundle');
      expect(http.requests.single.uri.queryParameters, {'scheduleId': '12'});
      http.respond =
          (_) => {
            'schedule': {...scheduleFixture(), 'id': 99},
            'resources': [],
          };
      await expectLater(
        adapter.loadCourse(context(), session, MediaPolicy.valueCacheRequired),
        throwsFormatException,
      );
    },
  );

  test(
    'APP-PORTS-009 forged snapshot paths and readiness never bypass cache',
    () async {
      final outside = File('${root.path}/outside.mp4');
      await outside.writeAsBytes([1, 2, 3]);
      final record = CourseRecord(
        scheduleId: '12',
        courseId: '34',
        mediaReady: true,
        payload: {
          ApplicationFields.payload: scheduleFixture(),
          ApplicationFields.mediaResources: [],
          ApplicationFields.localMedia: {
            '/media/warm.mp4': outside.path,
            '/media/train.mp4': outside.path,
          },
        },
      );
      await adapter.write(
        OfflineSnapshot(
          binding: binding,
          bundle: ScheduleBundle(checksum: 'forged', courses: [record]),
        ),
      );
      final result = await adapter.read(binding);
      expect(result?.bundle.courses.single.mediaReady, isFalse);
      expect(
        result?.bundle.courses.single.payload[ApplicationFields.localMedia],
        isEmpty,
      );
      expect(downloads, isEmpty);
      expect(await outside.readAsBytes(), [1, 2, 3]);
    },
  );

  test(
    'APP-PORTS-010 symlink at expected cache path is rejected offline',
    () async {
      http.respond =
          (_) => {
            'checksum': 'daily',
            'schedules': [scheduleFixture()],
            'resources': [],
          };
      final bundle = await adapter.synchronize(
        context(),
        'daily',
        MediaPolicy.valueCacheRequired,
      );
      await adapter.write(OfflineSnapshot(binding: binding, bundle: bundle));
      final paths =
          bundle.courses.single.payload[ApplicationFields.localMedia] as Map;
      final path = paths['/media/warm.mp4'] as String;
      final outside = File('${root.path}/outside.mp4');
      await outside.writeAsBytes([1, 2, 3]);
      await File(path).delete();
      await Link(path).create(outside.path);
      final result = await adapter.read(binding);
      expect(result?.bundle.courses.single.mediaReady, isFalse);
      expect(
        (result!.bundle.courses.single.payload[ApplicationFields.localMedia]
                as Map)
            .containsKey('/media/warm.mp4'),
        isFalse,
      );
    },
  );

  test(
    'APP-PORTS-011 clear drains active download and fences publication',
    () async {
      final entered = Completer<void>();
      final release = Completer<void>();
      var progress = 0;
      cache = MediaCache(
        root: cache.root,
        maxPending: 4,
        download: (_, __) async* {
          entered.complete();
          await release.future;
          yield [1, 2, 3];
        },
      );
      adapter = AppRuntimePorts(
        store: store,
        gateway: gateway,
        mediaCache: cache,
        deviceId: 'device',
        appVersion: 'test',
        platform: 'test',
        clientId: 'client',
        now: () => DateTime.utc(2026, 11, 19),
        onSyncProgress: (_, __) {
          progress++;
        },
      );
      final identity = await adapter.load();
      http.respond =
          (_) => {
            'checksum': 'daily',
            'schedules': [scheduleFixture()],
            'resources': [],
          };
      final sync = adapter.synchronize(
        context(),
        'daily',
        MediaPolicy.valueCacheRequired,
      );
      final rejected = expectLater(sync, throwsA(isA<StaleRequestException>()));
      await entered.future;
      var cleared = false;
      final clearing = adapter.clearMediaCache().then((_) {
        cleared = true;
      });
      await Future<void>.delayed(Duration.zero);
      expect(cleared, isFalse);
      release.complete();
      await clearing;
      await rejected;
      expect(progress, 0);
      expect(await cache.root.list().toList(), isEmpty);
      expect((await adapter.load()).pairToken, identity.pairToken);
    },
  );

  test(
    'APP-PORTS-012 individual media failures retain metadata without readiness',
    () async {
      cache = MediaCache(
        root: cache.root,
        maxPending: 4,
        download: (uri, _) async* {
          if (uri.path.endsWith('train.mp4')) {
            throw const CacheFailure('fixture');
          }
          yield [1, 2, 3];
        },
      );
      adapter = AppRuntimePorts(
        store: store,
        gateway: gateway,
        mediaCache: cache,
        deviceId: 'device',
        appVersion: 'test',
        platform: 'test',
        clientId: 'client',
        now: () => DateTime.utc(2026, 11, 19),
      );
      http.respond =
          (_) => {
            'checksum': 'daily',
            'schedules': [scheduleFixture()],
            'resources': [],
          };
      final bundle = await adapter.synchronize(
        context(),
        'daily',
        MediaPolicy.valueCacheRequired,
      );
      expect(bundle.courses.single.mediaReady, isFalse);
      final local =
          bundle.courses.single.payload[ApplicationFields.localMedia] as Map;
      expect(local.keys, containsAll(['/media/warm.mp4', '/media/logo.png']));
      expect(local.containsKey('/media/train.mp4'), isFalse);
    },
  );
}
