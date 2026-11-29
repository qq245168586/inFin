import 'dart:async';
import 'dart:convert';
import 'dart:io';

import 'package:dio/dio.dart';
import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:infini_tv_flutter/application/app_configuration.dart';
import 'package:infini_tv_flutter/application/application_controller.dart';
import 'package:infini_tv_flutter/platform/generated/playback.g.dart' as native;
import 'package:infini_tv_flutter/presentation/ui_controller.dart';
import 'package:tv_contracts/tv_contracts.dart' hide Headers;
import 'package:tv_infrastructure/tv_infrastructure.dart';

// Real controller, ports, codecs, runtime, compiler and transport decoder.
// Only external IO boundaries are faked; no private controller state is exposed.
class _Http implements HttpClientAdapter {
  final bytes = <String, List<int>>{};
  final requests = <RequestOptions>[];
  final delivered = <RequestOptions>[];
  final unexpected = <String>[];
  late FutureOr<Map<String, Object?>> Function(RequestOptions) respond;
  @override
  Future<ResponseBody> fetch(
    RequestOptions options,
    Stream<Uint8List>? stream,
    Future<void>? cancelFuture,
  ) async {
    requests.add(options);
    final binary = bytes[options.uri.path];
    if (binary != null) {
      delivered.add(options);
      return ResponseBody.fromBytes(binary, 200);
    }
    final body = await respond(options);
    delivered.add(options);
    return ResponseBody.fromString(
      jsonEncode(body),
      200,
      headers: {
        Headers.contentTypeHeader: ['application/json'],
      },
    );
  }

  @override
  void close({bool force = false}) {}
}

class _Wire implements MqttWire {
  final packets = StreamController<MqttPacket>.broadcast();
  final reconnects = StreamController<void>.broadcast();
  final subscriptions = <String>{};
  final publications = <Map<String, Object?>>[];
  int connects = 0;
  int remainingConnectFailures = 0;
  @override
  Stream<MqttPacket> get messages => packets.stream;
  @override
  Stream<void> get reconnected => reconnects.stream;
  @override
  Future<void> connect() async {
    connects++;
    if (remainingConnectFailures > 0) {
      remainingConnectFailures--;
      throw StateError('Fixture broker unavailable');
    }
  }

  @override
  Future<void> subscribe(String topic, int qos) async {
    subscriptions.add(topic);
  }

  @override
  Future<void> unsubscribe(String topic) async {
    subscriptions.remove(topic);
  }

  @override
  Future<void> publish(
    String topic,
    List<int> payload,
    int qos,
    bool retain,
  ) async {
    publications.add(
      Map<String, Object?>.from(jsonDecode(utf8.decode(payload)) as Map),
    );
  }

  @override
  Future<void> close() async {
    subscriptions.clear();
  }

  void emit(String topic, Map<String, Object?> payload) =>
      packets.add(MqttPacket(topic, utf8.encode(jsonEncode(payload))));
  Future<void> dispose() async {
    await packets.close();
    await reconnects.close();
  }
}

class _Native extends native.NativePlaybackApi {
  int assetReads = 0;
  int bootReads = 0;
  bool bootEnabled = false;
  bool bootSuccess = true;
  bool bootThrows = false;
  final bootRequests = <bool>[];
  Completer<bool>? bootGate;
  @override
  Future<native.NativePlaybackAssets> getPlaybackAssets() async {
    assetReads++;
    return native.NativePlaybackAssets(
      warmCuePath: '/fixture/assets/warm.mp3',
      coolCuePath: '/fixture/assets/cool.mp3',
      dingCuePath: '/fixture/assets/ding.mp3',
      endCuePath: '/fixture/assets/end.mp3',
    );
  }

  @override
  Future<bool> getBootAutostartEnabled() async {
    bootReads++;
    return bootEnabled;
  }

  @override
  Future<bool> setBootAutostartEnabled(bool enabled) async {
    bootRequests.add(enabled);
    if (bootThrows) throw StateError('Fixture boot permission failure');
    final success = await (bootGate?.future ?? Future.value(bootSuccess));
    if (success) bootEnabled = enabled;
    return success;
  }

  final inspected = <String>[];
  final installed = <String>[];
  int permissionRequests = 0;
  bool acceptPlans = true;
  bool throwOnOpen = false;
  final opens = <native.PlaybackPlan>[];
  final updates = <native.PlaybackPlan>[];
  final closes = <String>[];
  final closeCommands = <({String sessionId, int revision})>[];
  Completer<native.PlaybackCommandResult>? openGate;
  Completer<bool>? networkGate;
  int networkProbes = 0;
  String? crash;
  final clearedCrashes = <String>[];
  Future<void> Function(String)? onClearCrash;
  native.PlaybackCommandResult get accepted =>
      native.PlaybackCommandResult(accepted: acceptPlans, reason: '');
  @override
  Future<native.ApkInspection> inspectApk(String path) async {
    inspected.add(path);
    return native.ApkInspection(
      accepted: true,
      applicationId: 'com.infini.tv.flutter',
      version: '2',
      reason: '',
    );
  }

  @override
  Future<native.InstallStatus> installApk(String path) async {
    installed.add(path);
    return native.InstallStatus.permissionRequired;
  }

  @override
  Future<bool> openInstallPermissionSettings() async {
    permissionRequests++;
    return true;
  }

  @override
  Future<native.PlaybackCommandResult> openPlayback(
    native.PlaybackPlan plan,
  ) async {
    opens.add(plan);
    if (throwOnOpen) throw StateError('Fixture native open failure');
    final gate = openGate;
    openGate = null;
    return gate == null ? accepted : gate.future;
  }

  @override
  Future<native.PlaybackCommandResult> updatePlayback(
    native.PlaybackPlan plan,
  ) async {
    updates.add(plan);
    return accepted;
  }

  @override
  Future<native.PlaybackCommandResult> closePlayback(
    String sessionId,
    int revision,
  ) async {
    closes.add(sessionId);
    closeCommands.add((sessionId: sessionId, revision: revision));
    return accepted;
  }

  @override
  Future<bool> isNetworkAvailable() async {
    networkProbes++;
    return networkGate?.future ?? true;
  }

  @override
  Future<String?> readNativeCrash() async => crash;
  @override
  Future<void> clearNativeCrash(String expectedRecord) async {
    await onClearCrash?.call(expectedRecord);
    clearedCrashes.add(expectedRecord);
    if (crash == expectedRecord) crash = null;
  }
}

Future<void> _until(bool Function() predicate, String reason) async {
  final watch = Stopwatch()..start();
  while (!predicate()) {
    if (watch.elapsed > const Duration(seconds: 5)) fail('Timed out: $reason');
    await Future<void>.delayed(const Duration(milliseconds: 10));
  }
}

Future<void> _drain() async {
  for (var i = 0; i < 10; i++) {
    await Future<void>.delayed(const Duration(milliseconds: 5));
  }
}

Map<String, Object?> _schedule({int workSeconds = 600, int loops = 1}) => {
  'id': 12,
  'courseId': 34,
  'contentChecksum': 'course-content',
  'courseName': 'Controller fixture',
  'course': {
    'script': {
      'metadata': {'name': 'Controller fixture'},
      'training': {
        'videoGroups': [
          {
            'id': 'g',
            'screenCount': 1,
            'screens': [
              {
                'screenIndex': 1,
                'rowLayouts': [1],
                'videoCards': [
                  {'actionId': 'a', 'actionName': 'Work', 'stationNumber': '1'},
                ],
              },
            ],
          },
        ],
        'pods': [
          {
            'name': 'P',
            'videoGroupId': 'g',
            'stationFlow': 'NORMAL',
            'screens': [
              {
                'screenIndex': 1,
                'loopCount': loops,
                'setConfigs': [
                  {'workSeconds': workSeconds, 'restSeconds': 0},
                ],
              },
            ],
          },
        ],
      },
    },
  },
};

class _Harness {
  late Directory root;
  late JsonStore store;
  late ApplicationController controller;
  final http = _Http();
  final wire = _Wire();
  final nativeApi = _Native();
  final observed = <UiState>[];
  final holds = <Completer<Map<String, Object?>>>[];
  final nativeHolds = <Completer<native.PlaybackCommandResult>>[];
  int gateways = 0;
  String? sessionState;
  String sessionId = 'remote-session';
  int sessionVersion = 1;
  int serverStartAtMs = 99000;
  int serverNowMs = 100000;
  int workSeconds = 600;
  int loops = 1;
  bool controllerDisposed = false;
  FutureOr<Map<String, Object?>> Function(RequestOptions)? override;
  UiState get ui => controller.state.value;
  int count(String path) =>
      http.requests.where((r) => r.uri.path == '/api$path').length;
  int delivered(String path) =>
      http.delivered.where((r) => r.uri.path == '/api$path').length;
  Map<String, Object?> get bundle => {
    'checksum': 'daily',
    'schedules': [_schedule(workSeconds: workSeconds, loops: loops)],
    'resources': [],
  };
  Map<String, Object?> registration({
    String namespace = 'venue',
    int screen = 2,
  }) => {
    'data': {
      'deviceId': 'DEVICE',
      'accountNamespace': namespace,
      'screenNumber': screen,
    },
  };
  Map<String, Object?> get current => {
    'serverNowMs': serverNowMs,
    'session':
        sessionState == null
            ? null
            : {
              'id': sessionId,
              'version': sessionVersion,
              'state': sessionState,
              'scheduleId': '12',
              'courseId': 34,
              'bundleChecksum': 'course-content',
              'serverStartAtMs': serverStartAtMs,
              'terminatedAtMs': 100000,
              'endedAtMs': 100000,
            },
  };
  Future<void> prepare({
    bool configured = true,
    bool bound = true,
    String nativeDeviceId = 'DEVICE',
  }) async {
    root = await Directory.systemTemp.createTemp('controller-review-');
    store = JsonStore(Directory('${root.path}/store'));
    if (bound) {
      await store.write(ApplicationFields.identity, {
        ApplicationFields.deviceId: 'DEVICE',
        ApplicationFields.pairToken: 'A1B2C3D4',
        ApplicationFields.namespace: 'venue',
        ApplicationFields.screen: 2,
      });
    }
    if (configured) {
      await store.write(
        ApplicationFields.configuration,
        AppConfiguration(
          apiBase: Uri.parse('https://fixture.invalid/api'),
          broker: Uri.parse('wss://fixture.invalid/mqtt'),
        ).toJson(),
      );
    }
    http.respond = (request) {
      if (override != null) return override!(request);
      return respond(request);
    };
    controller = ApplicationController(
      capabilities: native.NativeCapabilities(
        schemaVersion: 1,
        deviceId: nativeDeviceId,
        applicationId: 'com.infini.tv.flutter',
        appVersion: 'test',
        supportDirectory: root.path,
        cacheDirectory: '${root.path}/cache',
        sdkInt: 33,
        nativePlayback: true,
        canRequestPackageInstalls: false,
      ),
      store: store,
      nativeApi: nativeApi,
      mqttWire: wire,
      gatewayFactory: (configuration, identity) {
        gateways++;
        return ApiGateway(
          baseUri: configuration.apiBase,
          headers: identity,
          policy: HttpPolicy(
            connectTimeout: const Duration(seconds: 1),
            sendTimeout: const Duration(seconds: 1),
            receiveTimeout: const Duration(seconds: 1),
            maxGetAttempts: 1,
            retryDelay: Duration.zero,
          ),
          adapter: http,
        );
      },
    );
    controller.state.addListener(() => observed.add(controller.state.value));
  }

  Map<String, Object?> respond(RequestOptions request) {
    if (request.uri.path == '/api${CurrentSessionApi.path}') return current;
    if (request.uri.path == '/api${DailyChecksumApi.path}') {
      return {'checksum': 'daily'};
    }
    if (request.uri.path == '/api${DailyBundleApi.path}') return bundle;
    if (request.uri.path == '/api${ScreenHeartbeatApi.path}') {
      return {
        'data': {'deviceId': 'DEVICE'},
      };
    }
    if (request.uri.path == '/api${BindScreenApi.path}') {
      final body = jsonDecode(request.data as String) as Map;
      return registration(
        namespace: body['accountNamespace'] as String,
        screen: body['screenNumber'] as int,
      );
    }
    http.unexpected.add('${request.method} ${request.uri.path}');
    throw StateError('Unexpected fake HTTP route');
  }

  Future<void> start({bool ready = true}) async {
    await controller.initialize();
    if (ready) {
      await _until(
        () => ui.schedule.courses.isNotEmpty && !ui.schedule.syncing,
        'verified schedule loaded',
      );
      await _until(
        () => delivered(CurrentSessionApi.path) >= 2,
        'post-sync current rechecked',
      );
      await _drain();
    }
  }

  Completer<Map<String, Object?>> hold() {
    final value = Completer<Map<String, Object?>>();
    holds.add(value);
    return value;
  }

  Completer<native.PlaybackCommandResult> holdNative() {
    final value = Completer<native.PlaybackCommandResult>();
    nativeHolds.add(value);
    nativeApi.openGate = value;
    return value;
  }

  void assign({String namespace = 'venue', int screen = 2, String? topic}) =>
      wire.emit(topic ?? MqttTopics.controlUnbound, {
        'type': 'assign_screen',
        'deviceId': 'DEVICE',
        'accountNamespace': namespace,
        'screenNumber': screen,
      });
  void hint({
    String namespace = 'venue',
    int screen = 2,
    String? id,
    String state = 'PREVIEW',
  }) => wire.emit('infini/tv/session/$namespace', {
    'type': 'session_updated',
    'accountNamespace': namespace,
    'screenNumber': screen,
    'sessionId': id ?? sessionId,
    'version': sessionVersion,
    'state': state,
    'serverNowMs': 100000,
  });
  void terminate({String? id}) => wire.emit('infini/tv/control/venue', {
    'type': 'terminate_course',
    'accountNamespace': 'venue',
    'screenNumber': 2,
    'scheduleId': '12',
    'courseId': 34,
    'playbackSessionId': id ?? sessionId,
  });
  void command(String type, [Map<String, Object?> fields = const {}]) =>
      wire.emit('infini/tv/control/venue', {
        'type': type,
        'accountNamespace': 'venue',
        'screenNumber': 2,
        'deviceId': 'DEVICE',
        ...fields,
      });
  Future<String> diagnostics() async {
    final dir = Directory('${root.path}/diagnostics');
    if (!await dir.exists()) return '';
    final files =
        await dir
            .list(recursive: true)
            .where((f) => f is File)
            .cast<File>()
            .toList();
    return (await Future.wait(files.map((f) => f.readAsString()))).join('\n');
  }

  Future<void> dispose() async {
    if (nativeApi.bootGate case final gate? when !gate.isCompleted) {
      gate.complete(false);
    }
    for (final hold in holds) {
      if (!hold.isCompleted) {
        hold.complete({'serverNowMs': 100000, 'session': null});
      }
    }
    for (final hold in nativeHolds) {
      if (!hold.isCompleted) hold.complete(nativeApi.accepted);
    }
    await _drain();
    if (!controllerDisposed) await controller.dispose();
    await wire.dispose();
    await _drain();
    await root.delete(recursive: true);
    expect(
      http.unexpected,
      isEmpty,
      reason: 'No unsupported request may silently use a fake success',
    );
  }
}

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();
  late _Harness h;
  setUp(() {
    TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger
        .setMockMethodCallHandler(SystemChannels.platform, (_) async => null);
    h = _Harness();
  });
  tearDown(() async {
    await h.dispose();
    TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger
        .setMockMethodCallHandler(SystemChannels.platform, null);
  });

  test(
    'APP-CONTROLLER-042 normalized persisted identity matches presence API diagnostics and UI',
    () async {
      await h.prepare(bound: false, nativeDeviceId: 'device-Native');
      await h.start(ready: false);
      final presence = h.http.requests.firstWhere(
        (r) => r.uri.path == '/api${ScreenHeartbeatApi.path}',
      );
      expect(presence.method, 'POST');
      final presenceBody = jsonDecode(presence.data as String) as Map;
      h.override =
          (request) =>
              request.uri.path == '/api${AppPackagesApi.path}'
                  ? {'data': []}
                  : h.respond(request);
      await h.controller.loadPackages();
      expect(h.ui.packages.phase, LoadPhase.empty);
      final subsequent = h.http.requests.lastWhere(
        (r) => r.uri.path == '/api${AppPackagesApi.path}',
      );
      await h.controller.report(
        DiagnosticType.valueApiError,
        'IDENTITY_SCOPE',
        'Fixture normalized identity observation',
      );
      final diagnostic = const LineSplitter()
          .convert(await h.diagnostics())
          .where((line) => line.isNotEmpty)
          .map((line) => jsonDecode(line) as Map<String, Object?>)
          .singleWhere(
            (event) => event[DiagnosticFields.code] == 'IDENTITY_SCOPE',
          );
      final persisted = await h.store.read(ApplicationFields.identity);
      expect(
        {
          'persisted': persisted?[ApplicationFields.deviceId],
          'heartbeatBody': presenceBody['deviceId'],
          'subsequentApiHeader': subsequent.headers['X-Infini-Device-Id'],
          'diagnostics': diagnostic[DiagnosticFields.deviceId],
          'deviceUi': h.ui.device.id,
        },
        {
          'persisted': 'DEVICE-NATIVE',
          'heartbeatBody': 'DEVICE-NATIVE',
          'subsequentApiHeader': 'DEVICE-NATIVE',
          'diagnostics': 'DEVICE-NATIVE',
          'deviceUi': 'DEVICE-NATIVE',
        },
      );
    },
  );

  test(
    'APP-CONTROLLER-025 language restores and persists without networking',
    () async {
      await h.prepare(configured: false);
      await h.store.write(ApplicationFields.locale, {
        ApplicationFields.language: 'ru',
      });
      await h.start(ready: false);
      expect(h.ui.language, UiLanguage.ru);
      await h.controller.setLanguage(UiLanguage.en);
      expect(h.ui.language, UiLanguage.en);
      expect(
        (await h.store.read(ApplicationFields.locale))?[ApplicationFields
            .language],
        'en',
      );
      expect(h.http.requests, isEmpty);
      expect(h.nativeApi.opens, isEmpty);
    },
  );

  test(
    'APP-CONTROLLER-026 configuration rejects insecure endpoints and preserves replaces clears credentials',
    () async {
      await h.prepare(configured: false);
      await h.start(ready: false);
      await expectLater(
        h.controller.saveConfiguration(
          const ConnectionDraft(
            httpsApiBase: 'http://fixture.invalid/api',
            wssBroker: 'wss://fixture.invalid/mqtt',
          ),
        ),
        throwsFormatException,
      );
      expect(h.gateways, 0);
      expect(await h.store.read(ApplicationFields.configuration), isNull);
      for (final edit in [
        CredentialEdit.replace,
        CredentialEdit.preserve,
        CredentialEdit.clear,
      ]) {
        await h.controller.saveConfiguration(
          ConnectionDraft(
            httpsApiBase: ' https://fixture.invalid/api ',
            wssBroker: ' wss://fixture.invalid/mqtt ',
            mqttUsername: 'fixture-user',
            credentialEdit: edit,
            password:
                edit == CredentialEdit.replace ? 'fixture-secret' : 'ignored',
          ),
        );
        final config = AppConfiguration.fromJson(
          (await h.store.read(ApplicationFields.configuration))!,
        );
        expect(
          config.password,
          edit == CredentialEdit.clear ? '' : 'fixture-secret',
        );
        expect(
          config.username,
          edit == CredentialEdit.clear ? '' : 'fixture-user',
        );
        expect(
          h.ui.configuration.hasStoredPassword,
          edit != CredentialEdit.clear,
        );
        expect(h.ui.configuration.saving, isFalse);
        expect(h.ui.configuration.message?.key, UiText.configSaved);
      }
      expect(h.gateways, 3);
    },
  );

  test(
    'APP-CONTROLLER-049 package list reads the server data.packages envelope',
    () async {
      await h.prepare();
      await h.start();
      h.override =
          (request) =>
              request.uri.path == '/api${AppPackagesApi.path}'
                  ? {
                    'data': {
                      'packages': [
                        {'id': 42, 'version': '1.2.3', 'label': 'Fixture'},
                      ],
                    },
                  }
                  : h.respond(request);
      await h.controller.loadPackages();
      expect(h.ui.packages.phase, LoadPhase.ready);
      expect(h.ui.packages.items.single.id, '42');
      expect(h.ui.packages.items.single.version, '1.2.3');
    },
  );

  test(
    'APP-CONTROLLER-027 package list exposes loading ready empty and real request failure',
    () async {
      await h.prepare();
      await h.start();
      final pending = h.hold();
      h.override =
          (r) =>
              r.uri.path == '/api${AppPackagesApi.path}'
                  ? pending.future
                  : h.respond(r);
      final loading = h.controller.loadPackages();
      await _until(() => h.count(AppPackagesApi.path) == 1, 'package request');
      expect(h.ui.packages.phase, LoadPhase.loading);
      pending.complete({
        'data': [
          {
            'id': 'valid',
            'label': 'Fixture',
            'version': '2',
            'sizeBytes': 3,
            'checksum': 'hash',
            'updateTime': 'today',
          },
          {'id': 'invalid', 'label': 'No integrity', 'sizeBytes': 0},
        ],
      });
      await loading;
      expect(h.ui.packages.phase, LoadPhase.ready);
      expect(h.ui.packages.items.map((p) => p.canInstall), [true, false]);
      expect(h.ui.packages.items.first.label, 'Fixture');
      expect(h.ui.packages.items.first.updatedAt, 'today');
      expect(
        h.http.requests.last.uri.queryParameters[AppPackagesApi.queryPlatform],
        HttpValues.platform,
      );
      h.override =
          (r) =>
              r.uri.path == '/api${AppPackagesApi.path}'
                  ? {'data': []}
                  : h.respond(r);
      await h.controller.loadPackages();
      expect(h.ui.packages.phase, LoadPhase.empty);
      expect(h.ui.packages.items, isEmpty);
      h.override = (r) {
        if (r.uri.path == '/api${AppPackagesApi.path}') {
          throw StateError('Fixture offline');
        }
        return h.respond(r);
      };
      await h.controller.loadPackages();
      expect(h.ui.packages.phase, LoadPhase.error);
      expect(h.ui.packages.message?.key, UiText.packagesError);
      await expectLater(
        h.controller.selectPackage('missing'),
        throwsStateError,
      );
    },
  );

  test(
    'APP-CONTROLLER-028 update routes verified bytes through inspection explicit install permission and dismiss',
    () async {
      await h.prepare();
      await h.start();
      h.http.bytes['/api/updates/fixture.apk'] = [97, 98, 99];
      h.override =
          (r) =>
              r.uri.path == '/api${AppPackagesApi.path}'
                  ? {
                    'data': [
                      {
                        'id': 'fixture',
                        'version': '2',
                        'downloadPath': 'updates/fixture.apk',
                        'sizeBytes': 3,
                        'checksum':
                            'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad',
                      },
                    ],
                  }
                  : h.respond(r);
      await h.controller.loadPackages();
      await h.controller.selectPackage('fixture');
      expect(h.ui.update.phase, UpdatePhase.downloaded);
      expect(h.nativeApi.inspected, hasLength(1));
      expect(await File(h.nativeApi.inspected.single).readAsBytes(), [
        97,
        98,
        99,
      ]);
      expect(h.nativeApi.installed, isEmpty);
      await h.controller.installDownloadedUpdate();
      expect(h.nativeApi.inspected, hasLength(2));
      expect(h.nativeApi.installed, [h.nativeApi.inspected.first]);
      expect(h.ui.update.phase, UpdatePhase.permissionRequired);
      await h.controller.openInstallPermission();
      expect(h.nativeApi.permissionRequests, 1);
      await h.controller.dismissUpdate();
      expect(h.ui.update.phase, UpdatePhase.hidden);
      await h.controller.installDownloadedUpdate();
      expect(h.nativeApi.installed, hasLength(1));
      h.command('install_app_update', {
        'packageId': 'legacy',
        'version': '9',
        'downloadUrl': 'https://fixture.invalid/old.apk',
        'checksum':
            'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad',
      });
      await _until(
        () => h.ui.update.phase == UpdatePhase.error,
        'old feed rejected',
      );
      expect(h.ui.update.message?.key, UiText.packageUnavailable);
      expect(h.nativeApi.installed, hasLength(1));
    },
  );

  test(
    'APP-CONTROLLER-029 scoped plan replaces local preview and closes back to schedule',
    () async {
      await h.prepare();
      await h.start();
      await h.controller.previewCourse('12');
      final fields = <String, Object?>{
        'scheduleId': '12',
        'courseId': 34,
        'playbackSessionId': 'plan',
        'courseName': 'Fixture plan',
        'coursePlan': {
          'sections': [
            {
              'title': 'Warmup',
              'items': [
                {'text': 'Move'},
              ],
            },
          ],
        },
      };
      h.command('show_course_plan', {...fields, 'screenNumber': 4});
      await _drain();
      expect(h.ui.surface, UiSurface.nativePlayback);
      h.command('show_course_plan', fields);
      await _until(() => h.ui.surface == UiSurface.coursePlan, 'plan shown');
      expect(h.ui.coursePlan.title, 'Fixture plan');
      expect(h.ui.coursePlan.sections.single.title, 'Warmup');
      expect(h.ui.coursePlan.sections.single.items, ['Move']);
      expect(h.nativeApi.closes, contains('local:12'));
      await h.controller.closeCoursePlan();
      expect(h.ui.surface, UiSurface.schedule);
    },
  );

  test(
    'APP-CONTROLLER-030 cache command closes native before refresh and venue deletion removes scope',
    () async {
      await h.prepare();
      await h.start();
      await h.controller.previewCourse('12');
      final reads = h.delivered(DailyBundleApi.path);
      h.command('clear_cache');
      await _until(
        () =>
            h.delivered(DailyBundleApi.path) > reads && !h.ui.schedule.syncing,
        'clear and resync',
      );
      expect(h.nativeApi.closes, contains('local:12'));
      expect(h.ui.device.screenNumber, 2);
      h.command('venue_deleted');
      await _until(
        () =>
            h.ui.device.screenNumber == null &&
            h.wire.subscriptions.contains(MqttTopics.controlUnbound),
        'venue unbound',
      );
      expect(h.ui.surface, UiSurface.pairing);
      expect(h.wire.subscriptions, isNot(contains('infini/tv/control/venue')));
      expect(
        (await h.store.read(ApplicationFields.identity))?[ApplicationFields
            .screen],
        0,
      );
    },
  );

  test(
    'APP-CONTROLLER-031 native close is scoped and authoritative current repairs local Back',
    () async {
      h.sessionState = 'PREVIEW';
      await h.prepare();
      await h.start();
      final plan = h.nativeApi.opens.single;
      for (final event in [
        native.PlaybackHostClosed(
          sessionId: 'old-session',
          revision: plan.revision,
          reason: native.HostCloseReason.back,
        ),
        native.PlaybackHostClosed(
          sessionId: plan.sessionId,
          revision: plan.revision - 1,
          reason: native.HostCloseReason.back,
        ),
      ]) {
        h.controller.hostClosed(event);
        expect(h.ui.surface, UiSurface.nativePlayback);
      }
      h.controller.hostClosed(
        native.PlaybackHostClosed(
          sessionId: plan.sessionId,
          revision: plan.revision,
          reason: native.HostCloseReason.back,
        ),
      );
      expect(h.ui.surface, UiSurface.schedule);
      final reads = h.delivered(CurrentSessionApi.path);
      h.hint();
      await _until(
        () => h.delivered(CurrentSessionApi.path) > reads,
        'duplicate after native back',
      );
      await _drain();
      expect(h.nativeApi.opens, hasLength(2));
      expect(h.nativeApi.opens.last.sessionId, plan.sessionId);
      expect(h.nativeApi.opens.last.revision, greaterThan(plan.revision));
      expect(h.ui.surface, UiSurface.nativePlayback);
      expect(h.nativeApi.closes, isEmpty);
    },
  );

  test(
    'APP-CONTROLLER-032 rejected native plan reports failure and a fresh current repairs ownership',
    () async {
      h.sessionState = 'PREVIEW';
      h.nativeApi.acceptPlans = false;
      await h.prepare();
      await h.start();
      expect(h.ui.surface, UiSurface.schedule);
      expect(await h.diagnostics(), contains('NATIVE_PLAN'));
      h.nativeApi.acceptPlans = true;
      h.hint();
      await _until(
        () => h.ui.surface == UiSurface.nativePlayback,
        'same state native repair',
      );
      await h.controller.requestBack();
      h.nativeApi.acceptPlans = false;
      await expectLater(h.controller.previewCourse('12'), throwsStateError);
      expect(h.ui.surface, UiSurface.schedule);
    },
  );

  test(
    'APP-CONTROLLER-033 player failure spools scoped data and does not terminate the session',
    () async {
      h.sessionState = 'PREVIEW';
      await h.prepare();
      await h.start();
      final plan = h.nativeApi.opens.single;
      h.controller.playerFailure(
        native.PlayerFailure(
          sessionId: plan.sessionId,
          revision: plan.revision,
          stageId: 'stage-a',
          tileId: 'tile-a',
          code: 'FIXTURE_DECODER',
        ),
      );
      await _drain();
      final data = await h.diagnostics();
      expect(data, contains('FIXTURE_DECODER'));
      expect(data, contains('stage-a'));
      expect(data, contains('tile-a'));
      expect(data, contains('remote-session'));
      expect(h.ui.surface, UiSurface.nativePlayback);
      expect(h.nativeApi.closes, isEmpty);
    },
  );

  test(
    'APP-CONTROLLER-034 newer offline callback wins over late initial online probe',
    () async {
      await h.prepare();
      final probe = Completer<bool>();
      h.nativeApi.networkGate = probe;
      final initializing = h.controller.initialize();
      await _until(() => h.nativeApi.networkProbes == 1, 'probe pending');
      h.controller.networkChanged(false);
      probe.complete(true);
      await initializing;
      expect(h.ui.device.online, isFalse);
      expect(h.http.requests, isEmpty);
      expect(h.wire.connects, 0);
    },
  );

  test(
    'APP-CONTROLLER-035 old package response cannot overwrite a new configuration list',
    () async {
      await h.prepare();
      await h.start();
      final old = h.hold();
      h.override = (r) {
        if (r.uri.path != '/api${AppPackagesApi.path}') return h.respond(r);
        return r.uri.host == 'fixture.invalid'
            ? old.future
            : {
              'data': [
                {'id': 'new', 'label': 'New server'},
              ],
            };
      };
      final pending = h.controller.loadPackages();
      await _until(
        () => h.count(AppPackagesApi.path) == 1,
        'old package request pending',
      );
      await h.controller.saveConfiguration(
        const ConnectionDraft(
          httpsApiBase: 'https://replacement.invalid/api',
          wssBroker: 'wss://replacement.invalid/mqtt',
        ),
      );
      await h.controller.loadPackages();
      expect(h.ui.packages.items.single.id, 'new');
      old.complete({
        'data': [
          {'id': 'old', 'label': 'Old server'},
        ],
      });
      await pending;
      expect(
        h.ui.packages.items.single.id,
        'new',
        reason: 'Package responses are configuration scoped',
      );
      await expectLater(h.controller.selectPackage('old'), throwsStateError);
    },
  );

  test(
    'APP-CONTROLLER-036 preview plan respects native training duration bounds',
    () async {
      h.loops = 2;
      await h.prepare();
      await h.start();
      await h.controller.previewCourse('12');
      final plan = h.nativeApi.opens.single;
      expect(plan.stages.single.phase, native.PlaybackPhase.preview);
      expect(plan.playing, isFalse);
      // PlaybackExecution.kt rejects trainingTotalMs outside [0, totalMs].
      expect(plan.trainingTotalMs, inInclusiveRange(0, plan.totalMs));
      expect(plan.stages.single.trainingAdvances, isFalse);
    },
  );

  test(
    'APP-CONTROLLER-037 initialization reads native assets and saved boot opt-in without enabling it',
    () async {
      await h.prepare(configured: false);
      h.nativeApi.bootEnabled = true;
      await h.start(ready: false);
      expect(h.nativeApi.assetReads, 1);
      expect(h.nativeApi.bootReads, 1);
      expect(h.nativeApi.bootRequests, isEmpty);
      expect(h.ui.bootAutostart, isTrue);
      expect(h.ui.bootAutostartBusy, isFalse);
      expect(h.http.requests, isEmpty);
    },
  );

  test(
    'APP-CONTROLLER-038 boot opt-in serializes native changes and reads actual value',
    () async {
      await h.prepare(configured: false);
      await h.start(ready: false);
      final gate = Completer<bool>();
      h.nativeApi.bootGate = gate;
      final enabling = h.controller.setBootAutostart(true);
      await _until(
        () => h.nativeApi.bootRequests.isNotEmpty,
        'boot enable pending',
      );
      expect(h.ui.bootAutostartBusy, isTrue);
      expect(h.ui.bootAutostart, isFalse);
      await h.controller.setBootAutostart(false);
      expect(h.nativeApi.bootRequests, [true]);
      gate.complete(true);
      await enabling;
      expect(h.ui.bootAutostartBusy, isFalse);
      expect(h.ui.bootAutostart, isTrue);
      expect(h.nativeApi.bootReads, 2);
      h.nativeApi.bootGate = null;
      await h.controller.setBootAutostart(false);
      expect(h.nativeApi.bootRequests, [true, false]);
      expect(h.nativeApi.bootReads, 3);
      expect(h.ui.bootAutostart, isFalse);
      expect(h.ui.bootAutostartBusy, isFalse);
      expect(h.http.requests, isEmpty);
    },
  );

  for (final initial in [false, true]) {
    test(
      'APP-CONTROLLER-${initial ? '040' : '039'} rejected boot change preserves $initial and does not throw to UI',
      () async {
        await h.prepare(configured: false);
        h.nativeApi.bootEnabled = initial;
        await h.start(ready: false);
        h.nativeApi.bootSuccess = false;
        await expectLater(h.controller.setBootAutostart(!initial), completes);
        expect(h.nativeApi.bootRequests, [!initial]);
        expect(h.nativeApi.bootEnabled, initial);
        expect(h.ui.bootAutostart, initial);
        expect(h.ui.bootAutostartBusy, isFalse);
        expect(
          await h.diagnostics(),
          isNotEmpty,
          reason: 'Rejected platform change is reported',
        );
        h.nativeApi.bootSuccess = true;
        await h.controller.setBootAutostart(!initial);
        expect(
          h.ui.bootAutostart,
          !initial,
          reason: 'Failure must release busy for retry',
        );
      },
    );
  }

  test(
    'APP-CONTROLLER-041 thrown boot failure preserves state reports and releases busy',
    () async {
      await h.prepare(configured: false);
      h.nativeApi.bootEnabled = true;
      await h.start(ready: false);
      h.nativeApi.bootThrows = true;
      await expectLater(h.controller.setBootAutostart(false), completes);
      expect(h.ui.bootAutostart, isTrue);
      expect(h.ui.bootAutostartBusy, isFalse);
      expect(await h.diagnostics(), isNotEmpty);
      h.nativeApi.bootThrows = false;
      await h.controller.setBootAutostart(false);
      expect(h.ui.bootAutostart, isFalse);
      expect(h.nativeApi.bootRequests, [false, false]);
    },
  );

  test(
    'APP-CONTROLLER-018 native crash is durable and redacted before acknowledgment',
    () async {
      await h.prepare(configured: false);
      const crash = '{"message":"fatal token A1B2C3D4","thread":"main"}';
      h.nativeApi.crash = crash;
      var durableAtClear = false;
      h.nativeApi.onClearCrash = (record) async {
        expect(record, crash);
        final persisted = await h.diagnostics();
        expect(persisted, contains('NATIVE_CRASH'));
        expect(persisted, isNot(contains('A1B2C3D4')));
        durableAtClear = true;
      };
      await h.start(ready: false);
      expect(durableAtClear, isTrue);
      expect(h.nativeApi.clearedCrashes, [crash]);
      expect(h.nativeApi.crash, isNull);
      expect(h.ui.surface, UiSurface.pairing);
      expect(h.http.requests, isEmpty);
    },
  );

  test(
    'APP-CONTROLLER-019 offline notification gates requests and recovery keeps one native owner',
    () async {
      h.sessionState = 'PREVIEW';
      await h.prepare();
      await h.start();
      await _until(
        () => h.ui.surface == UiSurface.nativePlayback,
        'remote preview ready',
      );
      expect(h.nativeApi.networkProbes, 1);
      h.controller.networkChanged(false);
      await _drain();
      expect(h.ui.device.online, isFalse);
      final requests = h.http.requests.length;
      final opens = h.nativeApi.opens.length;
      await h.controller.refreshSchedule();
      h.hint();
      await _drain();
      expect(h.http.requests.length, requests);
      expect(h.nativeApi.closes, isEmpty);
      final currentReads = h.delivered(CurrentSessionApi.path);
      h.controller.networkChanged(true);
      await _until(
        () =>
            h.ui.device.online &&
            h.delivered(CurrentSessionApi.path) > currentReads,
        'recovery reconciles authority',
      );
      await _drain();
      expect(h.nativeApi.opens.length, opens);
      expect(h.wire.connects, 1);
      expect(h.ui.surface, UiSurface.nativePlayback);
    },
  );

  test(
    'APP-CONTROLLER-020 initial offline probe gates runtime HTTP before first start',
    () async {
      await h.prepare();
      final probe = Completer<bool>();
      h.nativeApi.networkGate = probe;
      final initializing = h.controller.initialize();
      await _until(
        () => h.nativeApi.networkProbes == 1,
        'native connectivity probe requested',
      );
      final requestsBeforeProbe = h.http.requests.length;
      probe.complete(false);
      await initializing;
      await _drain();
      expect(
        requestsBeforeProbe,
        0,
        reason:
            'Do not start online work before the initial connectivity sample',
      );
      expect(h.http.requests, isEmpty);
      expect(h.ui.device.online, isFalse);
      expect(
        h.wire.connects,
        0,
        reason: 'Initial offline state must gate MQTT too',
      );
    },
  );

  test(
    'APP-CONTROLLER-021 broker failure leaves HTTPS presence working and online callback retries',
    () async {
      h.wire.remainingConnectFailures = 10;
      await h.prepare(bound: false);
      await h.start(ready: false);
      expect(h.wire.connects, greaterThan(0));
      expect(
        h.delivered(ScreenHeartbeatApi.path),
        greaterThan(0),
        reason: 'HTTPS presence must not depend on broker success',
      );
      expect(h.ui.pairing.phase, PairingPhase.offline);
      final attempts = h.wire.connects;
      final presence = h.delivered(ScreenHeartbeatApi.path);
      h.wire.remainingConnectFailures = 0;
      h.controller.networkChanged(true);
      await _until(
        () =>
            h.wire.connects > attempts &&
            h.ui.pairing.phase == PairingPhase.ready &&
            h.delivered(ScreenHeartbeatApi.path) > presence,
        'online callback retries broker and HTTPS presence',
      );
      expect(
        h.wire.subscriptions,
        containsAll([MqttTopics.controlUnbound, MqttTopics.sessionUnbound]),
      );
      expect(h.gateways, 1);
    },
  );

  test(
    'APP-CONTROLLER-022 refreshPairing retries initial broker failure without changing identity',
    () async {
      h.wire.remainingConnectFailures = 10;
      await h.prepare(bound: false);
      await h.start(ready: false);
      final code = h.ui.pairing.code;
      final attempts = h.wire.connects;
      h.wire.remainingConnectFailures = 0;
      await h.controller.refreshPairing();
      await _until(
        () => h.ui.pairing.phase == PairingPhase.ready,
        'manual pairing retry succeeds',
      );
      expect(h.wire.connects, greaterThan(attempts));
      expect(h.ui.pairing.code, code);
      expect(h.gateways, 2);
      expect(h.ui.device.screenNumber, isNull);
    },
  );

  test(
    'APP-CONTROLLER-023 late unbound HTTPS presence cannot undo a newer MQTT assignment',
    () async {
      await h.prepare(bound: false);
      final presence = h.hold();
      h.override = (request) {
        if (request.uri.path == '/api${ScreenHeartbeatApi.path}' &&
            (jsonDecode(request.data as String) as Map)['screenNumber'] == 0) {
          return presence.future;
        }
        return h.respond(request);
      };
      final initializing = h.controller.initialize();
      await _until(
        () => h.count(ScreenHeartbeatApi.path) > 0,
        'unbound HTTPS presence pending',
      );
      h.assign();
      await _until(
        () => h.ui.device.screenNumber == 2,
        'newer MQTT assignment accepted',
      );
      presence.complete(h.registration(namespace: 'old-venue', screen: 4));
      await initializing;
      await _drain();
      expect(h.ui.device.venue, 'venue');
      expect(h.ui.device.screenNumber, 2);
      expect(
        (await h.store.read(ApplicationFields.identity))?[ApplicationFields
            .namespace],
        'venue',
      );
    },
  );

  test(
    'APP-CONTROLLER-024 MQTT reconnect callback reconciles current and checksum without native rebuild',
    () async {
      h.sessionState = 'PREVIEW';
      await h.prepare();
      await h.start();
      await _until(
        () => h.ui.surface == UiSurface.nativePlayback,
        'native owner ready',
      );
      final current = h.delivered(CurrentSessionApi.path);
      final checksums = h.delivered(DailyChecksumApi.path);
      final opens = h.nativeApi.opens.length;
      h.wire.reconnects.add(null);
      await _until(
        () =>
            h.delivered(CurrentSessionApi.path) > current &&
            h.delivered(DailyChecksumApi.path) > checksums,
        'reconnected callback reconciles both pipelines',
      );
      await _drain();
      expect(h.wire.connects, 1);
      expect(h.nativeApi.opens.length, opens);
      expect(h.nativeApi.closes, isEmpty);
    },
  );

  test(
    'APP-CONTROLLER-001 bootstrap without config persists pairing identity and makes no network',
    () async {
      await h.prepare(configured: false, bound: false);
      await h.start(ready: false);
      expect(h.gateways, 0);
      expect(h.wire.connects, 0);
      expect(h.http.requests, isEmpty);
      expect(h.nativeApi.opens, isEmpty);
      expect(h.ui.surface, UiSurface.pairing);
      expect(h.ui.pairing.phase, PairingPhase.error);
      expect(h.ui.pairing.code, matches(RegExp(r'^[0-9A-F]{8}$')));
      final saved = await h.store.read(ApplicationFields.identity);
      expect(saved?[ApplicationFields.pairToken], h.ui.pairing.code);
      expect(
        Uri.parse(h.ui.pairing.qrPayload).queryParameters['deviceId'],
        'DEVICE',
      );
    },
  );

  test(
    'APP-CONTROLLER-002 assignment waits for bind acknowledgment then uses scoped current and MQTT',
    () async {
      await h.prepare(bound: false);
      await h.start(ready: false);
      final registration = h.hold();
      h.override =
          (r) =>
              r.uri.path == '/api${BindScreenApi.path}'
                  ? registration.future
                  : h.respond(r);
      h.assign();
      await _until(() => h.count(BindScreenApi.path) == 1, 'registration POST');
      expect(h.ui.device.screenNumber, isNull);
      expect(h.count(CurrentSessionApi.path), 0);
      registration.complete(h.registration());
      await _until(
        () =>
            h.ui.device.screenNumber == 2 &&
            h.count(CurrentSessionApi.path) > 0,
        'accepted binding',
      );
      await _until(
        () => h.wire.subscriptions.contains('infini/tv/session/venue'),
        'scoped subscription',
      );
      final request = h.http.requests.firstWhere(
        (r) => r.uri.path == '/api${CurrentSessionApi.path}',
      );
      expect(request.uri.queryParameters['accountNamespace'], 'venue');
      expect(request.uri.queryParameters['screenNumber'], '2');
      expect(
        (await h.store.read(ApplicationFields.identity))?[ApplicationFields
            .namespace],
        'venue',
      );
      expect(h.wire.subscriptions, isNot(contains(MqttTopics.controlUnbound)));
    },
  );

  test(
    'APP-CONTROLLER-003 absent binding acknowledgment never applies requested assignment',
    () async {
      await h.prepare(bound: false);
      await h.start(ready: false);
      h.override =
          (r) =>
              r.uri.path == '/api${BindScreenApi.path}'
                  ? {
                    'data': {'deviceId': 'DEVICE'},
                  }
                  : h.respond(r);
      h.assign();
      await _until(
        () => h.delivered(BindScreenApi.path) == 1,
        'rejected registration delivered',
      );
      await _drain();
      expect(h.ui.device.screenNumber, isNull);
      expect(h.count(CurrentSessionApi.path), 0);
      expect(await h.diagnostics(), contains('MQTT_APPLY'));
    },
  );

  test(
    'APP-CONTROLLER-004 same acknowledged binding succeeds when bindingChanged is false',
    () async {
      await h.prepare();
      await h.start();
      h.assign(topic: 'infini/tv/control/venue');
      await _until(
        () => h.delivered(BindScreenApi.path) == 1,
        'same-binding registration',
      );
      await _drain();
      expect(h.ui.device.venue, 'venue');
      expect(h.ui.device.screenNumber, 2);
      expect(await h.diagnostics(), isNot(contains('MQTT_APPLY')));
    },
  );

  test(
    'APP-CONTROLLER-005 invalid scope ignored and authoritative current drives preview then terminal',
    () async {
      await h.prepare();
      await h.start();
      final before = h.count(CurrentSessionApi.path);
      h.hint(namespace: 'other');
      h.hint(screen: 4);
      await _drain();
      expect(h.count(CurrentSessionApi.path), before);
      h.sessionState = 'PREVIEW';
      h.hint();
      await _until(
        () =>
            h.nativeApi.opens.isNotEmpty &&
            h.ui.surface == UiSurface.nativePlayback,
        'authoritative preview',
      );
      expect(h.nativeApi.opens.single.sessionId, 'remote-session');
      expect(h.nativeApi.opens.single.playing, isFalse);
      h.sessionState = 'TERMINATED';
      h.sessionVersion = 2;
      h.terminate();
      await _until(
        () =>
            h.nativeApi.closes.contains('remote-session') &&
            h.ui.surface == UiSurface.schedule,
        'terminal closes native',
      );
      final reads = h.delivered(CurrentSessionApi.path);
      await _until(
        () => h.delivered(CurrentSessionApi.path) > reads,
        'terminal authority recheck',
      );
      await _drain();
      expect(h.nativeApi.opens, hasLength(1));
    },
  );

  test(
    'APP-CONTROLLER-006 duplicate authoritative current does not rebuild native playback',
    () async {
      h.sessionState = 'PREVIEW';
      await h.prepare();
      await h.start();
      await _until(
        () => h.ui.surface == UiSurface.nativePlayback,
        'initial remote preview',
      );
      final count = h.delivered(CurrentSessionApi.path);
      final opens = h.nativeApi.opens.length;
      final updates = h.nativeApi.updates.length;
      final observed = h.observed.length;
      h.hint();
      await _until(
        () =>
            h.delivered(CurrentSessionApi.path) > count &&
            h.observed.length > observed,
        'duplicate reconciled',
      );
      await _drain();
      expect(h.nativeApi.opens.length, opens);
      expect(h.nativeApi.updates.length, updates);
      expect(h.nativeApi.closes, isEmpty);
    },
  );

  test(
    'APP-CONTROLLER-043 local preview survives duplicate terminal baseline current',
    () async {
      h.sessionState = 'TERMINATED';
      await h.prepare();
      await h.start();
      await h.controller.previewCourse('12');
      final reads = h.delivered(CurrentSessionApi.path);
      h.hint(state: 'TERMINATED');
      await _until(
        () => h.delivered(CurrentSessionApi.path) > reads,
        'duplicate terminal current delivered',
      );
      await _drain();
      expect(h.ui.surface, UiSurface.nativePlayback);
      expect(h.nativeApi.opens.single.sessionId, 'local:12');
      expect(h.nativeApi.closes, isEmpty);
    },
  );

  test(
    'APP-CONTROLLER-044 idle current preserves pending local preview ownership',
    () async {
      await h.prepare();
      await h.start();
      final gate = h.holdNative();
      final preview = h.controller.previewCourse('12');
      await _until(() => h.nativeApi.opens.isNotEmpty, 'local open pending');
      final reads = h.delivered(CurrentSessionApi.path);
      h.hint();
      await _until(
        () => h.delivered(CurrentSessionApi.path) > reads,
        'idle current delivered during open',
      );
      await _drain();
      gate.complete(h.nativeApi.accepted);
      await preview;
      await _drain();
      expect(h.ui.surface, UiSurface.nativePlayback);
      expect(h.nativeApi.closes, isEmpty);
    },
  );

  for (final pending in [false, true]) {
    for (final changedId in [false, true]) {
      test(
        'APP-CONTROLLER-045 new terminal cancels local preview pending=$pending changedId=$changedId',
        () async {
          h.sessionState = 'TERMINATED';
          await h.prepare();
          await h.start();
          final gate = pending ? h.holdNative() : null;
          final preview = h.controller.previewCourse('12');
          await _until(() => h.nativeApi.opens.isNotEmpty, 'local plan issued');
          if (!pending) await preview;
          if (changedId) {
            h.sessionId = 'new-terminal';
          } else {
            h.sessionVersion++;
          }
          final reads = h.delivered(CurrentSessionApi.path);
          h.hint(state: 'TERMINATED');
          await _until(
            () => h.delivered(CurrentSessionApi.path) > reads,
            'new terminal current delivered',
          );
          await _drain();
          gate?.complete(h.nativeApi.accepted);
          await preview;
          await _drain();
          expect(h.ui.surface, UiSurface.schedule);
          expect(h.nativeApi.closes, contains('local:12'));
        },
      );
    }
  }

  test(
    'APP-CONTROLLER-046 rebind cancels pending local preview despite idle current',
    () async {
      await h.prepare();
      await h.start();
      final gate = h.holdNative();
      final preview = h.controller.previewCourse('12');
      await _until(() => h.nativeApi.opens.isNotEmpty, 'local open pending');
      h.assign(screen: 4, topic: 'infini/tv/control/venue');
      await _until(() => h.ui.device.screenNumber == 4, 'new binding applied');
      await _drain();
      gate.complete(h.nativeApi.accepted);
      await preview;
      await _drain();
      expect(h.ui.surface, UiSurface.schedule);
      expect(h.nativeApi.closes, contains('local:12'));
    },
  );

  test(
    'APP-CONTROLLER-047 rejected local open clears ownership before idle reconciliation',
    () async {
      await h.prepare();
      await h.start();
      await h.controller.previewCourse('12');
      h.nativeApi.acceptPlans = false;
      await expectLater(h.controller.previewCourse('12'), throwsStateError);
      h.nativeApi.acceptPlans = true;
      final reads = h.delivered(CurrentSessionApi.path);
      h.hint();
      await _until(
        () => h.delivered(CurrentSessionApi.path) > reads,
        'idle current after rejected replacement',
      );
      await _drain();
      expect(h.ui.surface, UiSurface.schedule);
      expect(h.nativeApi.closes, contains('local:12'));
    },
  );

  test(
    'APP-CONTROLLER-048 thrown local open clears ownership before idle reconciliation',
    () async {
      await h.prepare();
      await h.start();
      await h.controller.previewCourse('12');
      h.nativeApi.throwOnOpen = true;
      await expectLater(h.controller.previewCourse('12'), throwsStateError);
      h.nativeApi.throwOnOpen = false;
      final reads = h.delivered(CurrentSessionApi.path);
      h.hint();
      await _until(
        () => h.delivered(CurrentSessionApi.path) > reads,
        'idle current after failed replacement',
      );
      await _drain();
      expect(h.ui.surface, UiSurface.schedule);
      expect(h.nativeApi.closes, contains('local:12'));
    },
  );

  test(
    'APP-CONTROLLER-007 local preview and Back preserve binding and return to schedule',
    () async {
      await h.prepare();
      await h.start();
      await h.controller.previewCourse('12');
      expect(h.ui.surface, UiSurface.nativePlayback);
      expect(h.nativeApi.opens.single.sessionId, 'local:12');
      expect(h.nativeApi.opens.single.playing, isFalse);
      await h.controller.requestBack();
      await _drain();
      expect(h.ui.surface, UiSurface.schedule);
      expect(h.nativeApi.closes, ['local:12']);
      expect(h.ui.device.venue, 'venue');
      expect(h.ui.schedule.courses.single.id, '12');
    },
  );

  test(
    'APP-CONTROLLER-008 Back invalidates an in-flight local preview open',
    () async {
      await h.prepare();
      await h.start();
      final gate = h.holdNative();
      final preview = h.controller.previewCourse('12');
      await _until(() => h.nativeApi.opens.isNotEmpty, 'preview open pending');
      final back = h.controller.requestBack();
      await _drain();
      final observed = h.observed.length;
      gate.complete(h.nativeApi.accepted);
      await preview;
      await back;
      await _drain();
      expect(h.ui.surface, UiSurface.schedule);
      expect(
        h.observed.skip(observed).map((s) => s.surface),
        isNot(contains(UiSurface.nativePlayback)),
      );
      expect(h.nativeApi.closes, contains('local:12'));
      expect(
        h.nativeApi.closeCommands,
        contains((
          sessionId: 'local:12',
          revision: h.nativeApi.opens.single.revision,
        )),
      );
    },
  );

  test(
    'APP-CONTROLLER-009 forced refresh invalidates an in-flight local preview open',
    () async {
      await h.prepare();
      await h.start();
      final gate = h.holdNative();
      final preview = h.controller.previewCourse('12');
      await _until(() => h.nativeApi.opens.isNotEmpty, 'preview open pending');
      final sync = h.hold();
      h.override =
          (r) =>
              r.uri.path == '/api${DailyBundleApi.path}'
                  ? sync.future
                  : h.respond(r);
      await h.controller.refreshSchedule();
      await _until(
        () => h.ui.schedule.syncing,
        'forced synchronization starts',
      );
      final observed = h.observed.length;
      gate.complete(h.nativeApi.accepted);
      await preview;
      await _drain();
      expect(h.ui.surface, UiSurface.schedule);
      expect(
        h.observed.skip(observed).map((s) => s.surface),
        isNot(contains(UiSurface.nativePlayback)),
      );
      sync.complete(h.bundle);
    },
  );

  test(
    'APP-CONTROLLER-010 terminal during remote open cannot publish a resurrected native surface',
    () async {
      await h.prepare();
      await h.start();
      final gate = h.holdNative();
      h.sessionState = 'PREVIEW';
      h.hint();
      await _until(() => h.nativeApi.opens.isNotEmpty, 'remote open pending');
      h.sessionState = 'TERMINATED';
      h.sessionVersion = 2;
      final reads = h.delivered(CurrentSessionApi.path);
      h.terminate();
      await _until(
        () => h.delivered(CurrentSessionApi.path) > reads,
        'terminal current arrives before native acknowledgment',
      );
      await _drain();
      final observed = h.observed.length;
      gate.complete(h.nativeApi.accepted);
      await _drain();
      expect(
        h.observed.skip(observed).map((s) => s.surface),
        isNot(contains(UiSurface.nativePlayback)),
      );
      expect(h.ui.surface, UiSurface.schedule);
      expect(h.nativeApi.closes, contains('remote-session'));
    },
  );

  test(
    'APP-CONTROLLER-011 old-session terminate hint cannot close a newer active native session',
    () async {
      h.sessionState = 'PREVIEW';
      h.sessionId = 'new-session';
      await h.prepare();
      await h.start();
      await _until(
        () => h.ui.surface == UiSurface.nativePlayback,
        'new session active',
      );
      h.terminate(id: 'old-session');
      await _drain();
      expect(h.nativeApi.closes, isNot(contains('new-session')));
      expect(h.ui.surface, UiSurface.nativePlayback);
    },
  );

  test(
    'APP-CONTROLLER-012 unbind invalidates an earlier pending registration acknowledgment',
    () async {
      await h.prepare();
      await h.start();
      final ack = h.hold();
      h.override =
          (r) =>
              r.uri.path == '/api${BindScreenApi.path}'
                  ? ack.future
                  : h.respond(r);
      h.assign(screen: 4, topic: 'infini/tv/control/venue');
      await _until(
        () => h.count(BindScreenApi.path) == 1,
        'registration pending',
      );
      h.wire.emit('infini/tv/control/venue', {
        'type': 'unbind_screen',
        'deviceId': 'DEVICE',
        'accountNamespace': 'venue',
        'screenNumber': 2,
      });
      await _until(
        () => h.ui.device.screenNumber == null,
        'newer unbind applied',
      );
      ack.complete(h.registration(screen: 4));
      await _until(
        () => h.delivered(BindScreenApi.path) == 1,
        'old registration delivered',
      );
      await _drain();
      expect(h.ui.device.screenNumber, isNull);
      expect(
        (await h.store.read(ApplicationFields.identity))?[ApplicationFields
            .screen],
        0,
      );
    },
  );

  test(
    'APP-CONTROLLER-013 remote start wins over a pending local preview acknowledgment',
    () async {
      await h.prepare();
      await h.start();
      final gate = h.holdNative();
      final preview = h.controller.previewCourse('12');
      await _until(() => h.nativeApi.opens.isNotEmpty, 'local open pending');
      final reads = h.delivered(CurrentSessionApi.path);
      h.sessionState = 'RUNNING';
      h.hint(state: 'RUNNING');
      await _until(
        () => h.delivered(CurrentSessionApi.path) > reads,
        'remote authority delivered',
      );
      await _drain();
      gate.complete(h.nativeApi.accepted);
      await preview;
      await _until(
        () => h.nativeApi.opens.any((p) => p.sessionId == 'remote-session'),
        'remote command issued',
      );
      await _drain();
      await h.controller.requestBack();
      await _drain();
      expect(
        h.nativeApi.closes.last,
        'remote-session',
        reason: 'UI/native ownership must not revert to local:12',
      );
    },
  );

  test(
    'APP-CONTROLLER-014 already exhausted session never opens on current or duplicate',
    () async {
      h.workSeconds = 1;
      h.serverStartAtMs = 1;
      h.sessionState = 'RUNNING';
      await h.prepare();
      await h.start();
      expect(
        h.nativeApi.opens,
        isEmpty,
        reason: 'No host is needed after all timeline and finish time elapsed',
      );
      final reads = h.delivered(CurrentSessionApi.path);
      h.hint(state: 'RUNNING');
      await _until(
        () => h.delivered(CurrentSessionApi.path) > reads,
        'duplicate finished current delivered',
      );
      await _drain();
      expect(h.nativeApi.opens, isEmpty);
      expect(h.ui.surface, UiSurface.schedule);
    },
  );

  test(
    'APP-CONTROLLER-015 dispose compensates an accepted pending native open',
    () async {
      await h.prepare();
      await h.start();
      final gate = h.holdNative();
      final preview = h.controller.previewCourse('12');
      await _until(() => h.nativeApi.opens.isNotEmpty, 'local open pending');
      h.controllerDisposed = true;
      final disposal = h.controller.dispose();
      await _drain();
      gate.complete(h.nativeApi.accepted);
      await preview;
      await disposal;
      await _drain();
      expect(
        h.nativeApi.closes,
        contains('local:12'),
        reason: 'Disposed owner must not leave a native host open',
      );
    },
  );

  test(
    'APP-CONTROLLER-016 configuration replacement invalidates pending local preview',
    () async {
      await h.prepare();
      await h.start();
      final gate = h.holdNative();
      final preview = h.controller.previewCourse('12');
      await _until(
        () => h.nativeApi.opens.isNotEmpty,
        'old configuration open pending',
      );
      final replacement = h.controller.saveConfiguration(
        const ConnectionDraft(
          httpsApiBase: 'https://replacement.invalid/api',
          wssBroker: 'wss://replacement.invalid/mqtt',
        ),
      );
      await _until(() => h.gateways == 2, 'replacement gateway created');
      await replacement;
      final observed = h.observed.length;
      gate.complete(h.nativeApi.accepted);
      await preview;
      await _drain();
      expect(
        h.ui.configuration.httpsApiBase,
        'https://replacement.invalid/api',
      );
      expect(h.ui.surface, UiSurface.schedule);
      expect(
        h.observed.skip(observed).map((s) => s.surface),
        isNot(contains(UiSurface.nativePlayback)),
      );
      expect(h.nativeApi.closes, contains('local:12'));
    },
  );

  test(
    'APP-CONTROLLER-017 real finish timer closes once and fresh duplicate cannot reopen',
    () async {
      h.workSeconds = 1;
      h.sessionState = 'RUNNING';
      await h.prepare();
      await h.start();
      await _until(() => h.nativeApi.opens.isNotEmpty, 'running host opens');
      final total = h.nativeApi.opens.single.totalMs;
      expect(total, greaterThan(1000));
      expect(total, lessThan(100000));
      h.serverStartAtMs = h.serverNowMs - total + 250;
      h.sessionVersion = 2;
      h.hint(state: 'RUNNING');
      await _until(
        () => h.nativeApi.updates.isNotEmpty,
        'current advances close to finish',
      );
      expect(h.nativeApi.updates.last.elapsedMs, lessThan(total));
      await _until(
        () =>
            h.nativeApi.closes.contains('remote-session') &&
            h.ui.surface == UiSurface.schedule,
        'real finish timer closes and publishes schedule',
      );
      expect(h.ui.surface, UiSurface.schedule);
      h.serverNowMs += 1000;
      final opens = h.nativeApi.opens.length;
      final reads = h.delivered(CurrentSessionApi.path);
      h.hint(state: 'RUNNING');
      await _until(
        () => h.delivered(CurrentSessionApi.path) > reads,
        'fresh current for finished session',
      );
      await _drain();
      expect(h.nativeApi.opens.length, opens);
      expect(h.ui.surface, UiSurface.schedule);
    },
  );
}
