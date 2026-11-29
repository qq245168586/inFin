// Parent-run device integration, deliberately independent of production main.
// Only HTTP bytes and MQTT wire IO are substituted. ApplicationController builds
// the real AppRuntimePorts, TvRuntime, MediaCache, PlaybackCompiler and transport
// decoder. Native observers below delegate to real Pigeon, never mock channels.
// Requires the already-declared integration_test/assets/synthetic_motion.mp4.
// No production endpoint, private media, real binding, adb or Gradle invocation.
// A unique descendant of native supportDirectory isolates ALL controller files.
// Evidence and fixture cache are retained there for the parent's inspection.
// This does not certify production transport, moving frames, or visual parity.

import 'dart:async';
import 'dart:convert';
import 'dart:io';

import 'package:dio/dio.dart';
import 'package:flutter/foundation.dart' show debugPrintSynchronously;
import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:infini_tv_flutter/application/app_configuration.dart';
import 'package:infini_tv_flutter/application/application_controller.dart';
import 'package:infini_tv_flutter/platform/generated/playback.g.dart' as native;
import 'package:infini_tv_flutter/presentation/infini_tv_app.dart';
import 'package:integration_test/integration_test.dart';
import 'package:tv_contracts/tv_contracts.dart' hide Headers;
import 'package:tv_infrastructure/tv_infrastructure.dart';

const _asset = 'integration_test/assets/synthetic_motion.mp4';
const _movieUrl = 'https://fixture.invalid/api/media/motion.mp4';
const _logoUrl = 'https://fixture.invalid/api/media/logo.png';
const _movieSha =
    '9ce5c4b9c6efac84db1ba062970f4faf8070f46081af128fcfbdf90d671d09ab';
const _namespace = 'application-smoke';
const _sessionId = 'application-smoke-session';
const _courseName = 'Application pipeline fixture';
const _bound = Duration(seconds: 15);
const _poll = Duration(milliseconds: 50);
const _dwellSeconds = int.fromEnvironment(
  'APP_SMOKE_NATIVE_DWELL_SECONDS',
  defaultValue: 5,
);

void main() {
  final binding = IntegrationTestWidgetsFlutterBinding.ensureInitialized();
  testWidgets(
    'APP-DEVICE-01 real application lifecycle through Pigeon',
    (tester) async {
      expect(_dwellSeconds, inInclusiveRange(1, 15));
      final api = _ObservedNativeApi();
      final real = await api.getCapabilities().timeout(_bound);
      expect(real.nativePlayback, isTrue);
      expect(real.deviceId, isNotEmpty);
      // initialize() consumes native crash records. Preserve pre-existing device
      // evidence instead of letting this fixture acknowledge another run's crash.
      expect(
        await api.readNativeCrash().timeout(_bound),
        isNull,
        reason: 'Parent must inspect any pre-existing native crash first.',
      );
      expect(
        await api.isNetworkAvailable().timeout(_bound),
        isTrue,
        reason:
            'Real runtime needs the native online signal; no real HTTP/MQTT.',
      );
      final root = await Directory(
        real.supportDirectory,
      ).createTemp('application_smoke_');
      final asset = await rootBundle.load(_asset);
      final movie = asset.buffer.asUint8List(
        asset.offsetInBytes,
        asset.lengthInBytes,
      );
      expect(movie.length, 104625);
      final http = _FixtureHttp(movie, real.deviceId.toUpperCase());
      final wire = _FixtureWire();
      final store = JsonStore(Directory('${root.path}/store'));
      await store.write(ApplicationFields.identity, {
        ApplicationFields.deviceId: real.deviceId.toUpperCase(),
        ApplicationFields.pairToken: 'A1B2C3D4',
        ApplicationFields.namespace: _namespace,
        ApplicationFields.screen: 1,
      });
      await store.write(
        ApplicationFields.configuration,
        AppConfiguration(
          apiBase: Uri.parse('https://fixture.invalid/api'),
          broker: Uri.parse('wss://fixture.invalid/mqtt'),
        ).toJson(),
      );
      await store.write(ApplicationFields.locale, {
        ApplicationFields.language: 'en',
      });
      // Keep actual capabilities; redirect only storage to a fresh private child.
      final controller = ApplicationController(
        capabilities: native.NativeCapabilities(
          schemaVersion: real.schemaVersion,
          deviceId: real.deviceId,
          applicationId: real.applicationId,
          appVersion: real.appVersion,
          supportDirectory: root.path,
          cacheDirectory: '${root.path}/cache',
          sdkInt: real.sdkInt,
          nativePlayback: real.nativePlayback,
          canRequestPackageInstalls: real.canRequestPackageInstalls,
        ),
        store: store,
        nativeApi: api,
        mqttWire: wire,
        gatewayFactory:
            (configuration, identity) => ApiGateway(
              baseUri: configuration.apiBase,
              headers: identity,
              adapter: http,
              policy: HttpPolicy(
                connectTimeout: const Duration(seconds: 2),
                sendTimeout: const Duration(seconds: 2),
                receiveTimeout: const Duration(seconds: 2),
                maxGetAttempts: 1,
                retryDelay: Duration.zero,
              ),
            ),
      );
      final events = _ObservedEvents(controller);
      final evidence = <Map<String, Object?>>[];
      var passed = false;
      var disposed = false;
      void record(String stage, [Map<String, Object?> extra = const {}]) {
        final entry = {
          'stage': stage,
          'at': DateTime.now().toUtc().toIso8601String(),
          'directory': root.path,
          ...extra,
        };
        evidence.add(entry);
        debugPrintSynchronously(
          'INFINI_APPLICATION_SMOKE ${jsonEncode(entry)}',
        );
      }

      Future<List<String>> diagnostics() async {
        final result = <String>[...http.diagnostics];
        final dir = Directory('${root.path}/diagnostics');
        if (await dir.exists()) {
          await for (final item in dir.list()) {
            if (item is File && item.path.endsWith('.ndjson')) {
              result.add(await item.readAsString());
            }
          }
        }
        return result;
      }

      void healthy() {
        expect(events.failures, isEmpty, reason: 'Real native player failures');
        expect(api.errors, isEmpty, reason: 'Real Pigeon command exceptions');
        expect(http.unexpected, isEmpty, reason: 'No unmodelled transport IO');
        for (final command in api.commands) {
          expect(
            command.result.accepted,
            isTrue,
            reason: '${command.operation}: ${command.result.reason}',
          );
        }
      }

      addTearDown(() async {
        try {
          if (!disposed) await controller.dispose().timeout(_bound);
        } finally {
          await wire.dispose().timeout(_bound);
          final report = {
            'passed': passed,
            'transport': 'fake Dio adapter and fake MQTT wire; real native',
            'applicationId': real.applicationId,
            'appVersion': real.appVersion,
            'sdkInt': real.sdkInt,
            'evidence': evidence,
            'commands': api.commands.map((c) => c.toJson()).toList(),
            'nativeFailures': events.failures,
            'hostClosures': events.closures,
            'nativeExceptions': api.errors,
            'httpRequests': http.requests,
            'unexpectedHttp': http.unexpected,
            'diagnostics': await diagnostics(),
          };
          await File(
            '${root.path}/application-smoke.json',
          ).writeAsString(jsonEncode(report), flush: true);
          binding.reportData ??= <String, dynamic>{};
          binding.reportData!['applicationSmoke'] = report;
          record('report-written', {'passed': passed});
        }
      });

      record('initializing');
      await tester.pumpWidget(InfiniTvApp(controller: controller));
      await controller.initialize().timeout(_bound);
      native.PlaybackEvents.setUp(events);
      await _until(
        () =>
            controller.state.value.schedule.courses.isNotEmpty &&
            !controller.state.value.schedule.syncing &&
            http.currentReads >= 2 &&
            wire.subscriptions.contains('infini/tv/session/$_namespace'),
      );
      await tester.pumpAndSettle(
        _poll,
        EnginePhase.sendSemanticsUpdate,
        _bound,
      );
      final state = controller.state.value;
      expect(state.surface, UiSurface.schedule);
      expect(state.device.screenNumber, 1);
      expect(state.schedule.phase, LoadPhase.ready);
      expect(state.schedule.message, isNull);
      expect(find.byKey(const ValueKey('course-12')), findsOneWidget);
      expect(find.text(_courseName), findsWidgets);
      expect(tester.takeException(), isNull);
      expect(http.movieDownloads, 1);
      expect(http.logoDownloads, 1);
      expect(api.commands, isEmpty);
      healthy();
      record('schedule-ready');

      Future<_NativeCommand> transition(
        String next, {
        required String operation,
        required bool playing,
        required bool preview,
      }) async {
        final before = api.commands.length;
        final reads = http.currentReads;
        http.transition(next);
        wire.hint(http);
        await _until(() {
          healthy();
          return api.commands.length > before;
        });
        healthy();
        final command = api.commands.last;
        expect(command.operation, operation);
        final plan = command.plan!;
        expect(plan.sessionId, _sessionId);
        expect(plan.playing, playing);
        expect(plan.horizontal, isFalse);
        expect(
          plan.stages.first.phase == native.PlaybackPhase.preview,
          preview,
        );
        expect(plan.trainingTotalMs, preview ? 0 : 600000);
        expect(plan.elapsedMs, preview ? 0 : greaterThan(0));
        if (next == 'PAUSED') {
          expect(
            plan.elapsedMs,
            http.pausedAt! - http.startedAt!,
            reason: 'Pause anchor must come from authoritative current.',
          );
        }
        expect(
          http.currentReads,
          greaterThan(reads),
          reason: 'MQTT hint must reconcile authoritative HTTP current.',
        );
        await _until(
          () => controller.state.value.surface == UiSurface.nativePlayback,
        );
        final tiles = plan.stages.expand((stage) => stage.tiles).toList();
        expect(tiles, isNotEmpty);
        for (final path in tiles.map((tile) => tile.localPath).toSet()) {
          expect(path, startsWith('${root.path}/media/'));
          expect(await File(path!).readAsBytes(), orderedEquals(movie));
        }
        if (before > 0) {
          expect(
            command.revision,
            greaterThan(api.commands[before - 1].revision),
          );
        }
        record('native-window-begin', {
          'state': next,
          'revision': plan.revision,
          'dwellSeconds': _dwellSeconds,
        });
        // Native Activity owns the display. Pumping Flutter here can wait for a
        // frame forever; use real bounded wall time for the parent's adb capture.
        await Future<void>.delayed(Duration(seconds: _dwellSeconds));
        healthy();
        expect(events.closures, isEmpty);
        expect(controller.state.value.surface, UiSurface.nativePlayback);
        record('native-window-end', {'state': next});
        return command;
      }

      await transition(
        'PREVIEW',
        operation: 'open',
        playing: false,
        preview: true,
      );
      await transition(
        'RUNNING',
        operation: 'update',
        playing: true,
        preview: false,
      );
      final paused = await transition(
        'PAUSED',
        operation: 'update',
        playing: false,
        preview: false,
      );

      // A duplicate notification may recheck current, but must not reissue a plan.
      final duplicateCount = api.commands.length;
      final duplicateReads = http.currentReads;
      wire.hint(http);
      await _until(() => http.currentReads > duplicateReads);
      await Future<void>.delayed(const Duration(milliseconds: 500));
      healthy();
      expect(api.commands.length, duplicateCount);

      final closeReads = http.currentReads;
      http.transition('TERMINATED');
      wire.hint(http);
      await _until(() {
        healthy();
        return api.commands.any((c) => c.operation == 'close') &&
            controller.state.value.surface == UiSurface.schedule;
      });
      expect(http.currentReads, greaterThan(closeReads));
      final close = api.commands.last;
      expect(close.operation, 'close');
      expect(close.sessionId, _sessionId);
      expect(close.revision, greaterThan(paused.revision));
      await _until(() => events.closures.isNotEmpty);
      expect(events.closures, [
        {
          'sessionId': _sessionId,
          'revision': close.revision,
          'reason': native.HostCloseReason.requested.name,
        },
      ]);
      await Future<void>.delayed(const Duration(seconds: 1));
      await tester.pumpAndSettle(
        _poll,
        EnginePhase.sendSemanticsUpdate,
        _bound,
      );
      expect(find.byKey(const ValueKey('course-12')), findsOneWidget);
      expect(controller.state.value.schedule.phase, LoadPhase.ready);
      expect(controller.state.value.schedule.message, isNull);
      expect(tester.takeException(), isNull);
      healthy();
      expect(api.commands.map((c) => c.operation), [
        'open',
        'update',
        'update',
        'close',
      ]);
      expect(
        http.movieDownloads,
        1,
        reason: 'State changes reuse verified media.',
      );
      expect(await api.readNativeCrash().timeout(_bound), isNull);
      record('terminated-schedule');

      // Convert only AFTER native playback, so conversion cannot interfere with
      // the native Activity. integration_test restores the Flutter surface later.
      await binding.convertFlutterSurfaceToImage().timeout(_bound);
      await tester.pump();
      final png = await binding
          .takeScreenshot('application-terminated-schedule')
          .timeout(_bound);
      expect(png.take(8).toList(), [137, 80, 78, 71, 13, 10, 26, 10]);
      await File(
        '${root.path}/application-terminated-schedule.png',
      ).writeAsBytes(png, flush: true);
      await tester.pumpWidget(const SizedBox.shrink());
      await controller.dispose().timeout(_bound);
      disposed = true;
      await Future<void>.delayed(const Duration(milliseconds: 250));
      healthy();
      expect(
        await diagnostics(),
        isEmpty,
        reason: 'No swallowed controller/media/runtime/native error reports.',
      );
      expect(tester.takeException(), isNull);
      passed = true;
    },
    timeout: const Timeout(Duration(minutes: 3)),
  );
}

Future<void> _until(bool Function() condition) async {
  final watch = Stopwatch()..start();
  while (!condition()) {
    if (watch.elapsed >= _bound) fail('Application smoke invariant timed out.');
    await Future<void>.delayed(_poll);
  }
}

final class _NativeCommand {
  _NativeCommand(
    this.operation,
    this.sessionId,
    this.revision,
    this.result, [
    this.plan,
  ]);
  final String operation, sessionId;
  final int revision;
  final native.PlaybackCommandResult result;
  final native.PlaybackPlan? plan;
  Map<String, Object?> toJson() => {
    'operation': operation,
    'sessionId': sessionId,
    'revision': revision,
    'accepted': result.accepted,
    'reason': result.reason,
    'playing': plan?.playing,
    'elapsedMs': plan?.elapsedMs,
    'totalMs': plan?.totalMs,
    'trainingTotalMs': plan?.trainingTotalMs,
  };
}

class _ObservedNativeApi extends native.NativePlaybackApi {
  final commands = <_NativeCommand>[];
  final errors = <String>[];
  Future<native.PlaybackCommandResult> _observe(
    String operation,
    String sessionId,
    int revision,
    Future<native.PlaybackCommandResult> Function() send, [
    native.PlaybackPlan? plan,
  ]) async {
    try {
      final result = await send().timeout(_bound);
      commands.add(
        _NativeCommand(operation, sessionId, revision, result, plan),
      );
      return result;
    } catch (error) {
      errors.add('$operation: $error');
      rethrow;
    }
  }

  @override
  Future<native.PlaybackCommandResult> openPlayback(native.PlaybackPlan plan) =>
      _observe(
        'open',
        plan.sessionId,
        plan.revision,
        () => super.openPlayback(plan),
        plan,
      );
  @override
  Future<native.PlaybackCommandResult> updatePlayback(
    native.PlaybackPlan plan,
  ) => _observe(
    'update',
    plan.sessionId,
    plan.revision,
    () => super.updatePlayback(plan),
    plan,
  );
  @override
  Future<native.PlaybackCommandResult> closePlayback(String id, int revision) =>
      _observe('close', id, revision, () => super.closePlayback(id, revision));
}

class _ObservedEvents implements native.PlaybackEvents {
  _ObservedEvents(this.controller);
  final ApplicationController controller;
  final failures = <Map<String, Object?>>[];
  final closures = <Map<String, Object?>>[];
  @override
  void playerFailure(native.PlayerFailure event) {
    failures.add({
      'sessionId': event.sessionId,
      'revision': event.revision,
      'stageId': event.stageId,
      'tileId': event.tileId,
      'code': event.code,
    });
    controller.playerFailure(event);
  }

  @override
  void hostClosed(native.PlaybackHostClosed event) {
    closures.add({
      'sessionId': event.sessionId,
      'revision': event.revision,
      'reason': event.reason.name,
    });
    controller.hostClosed(event);
  }

  @override
  void networkChanged(bool available) => controller.networkChanged(available);
}

class _FixtureWire implements MqttWire {
  final _packets = StreamController<MqttPacket>.broadcast();
  final _reconnects = StreamController<void>.broadcast();
  final subscriptions = <String>{};
  @override
  Stream<MqttPacket> get messages => _packets.stream;
  @override
  Stream<void> get reconnected => _reconnects.stream;
  @override
  Future<void> connect() async {}
  @override
  Future<void> subscribe(String topic, int qos) async =>
      subscriptions.add(topic);
  @override
  Future<void> unsubscribe(String topic) async => subscriptions.remove(topic);
  @override
  Future<void> publish(
    String topic,
    List<int> payload,
    int qos,
    bool retain,
  ) async {}
  @override
  Future<void> close() async => subscriptions.clear();
  void hint(_FixtureHttp http) => _packets.add(
    MqttPacket(
      'infini/tv/session/$_namespace',
      utf8.encode(
        jsonEncode({
          'type': 'session_updated',
          'accountNamespace': _namespace,
          'screenNumber': 1,
          'sessionId': _sessionId,
          'version': http.version,
          'state': http.state,
          'serverNowMs': http.now,
        }),
      ),
    ),
  );
  Future<void> dispose() async {
    await _packets.close();
    await _reconnects.close();
  }
}

class _FixtureHttp implements HttpClientAdapter {
  _FixtureHttp(this.movie, this.deviceId);
  final Uint8List movie;
  final String deviceId;
  // Synthetic, single-pixel PNG: no additional asset or user data.
  final logo = base64Decode(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGO4c+fOfwAIwAOUMfsn4QAAAABJRU5ErkJggg==',
  );
  final watch = Stopwatch()..start();
  final epoch = DateTime.now().millisecondsSinceEpoch;
  final requests = <String>[];
  final unexpected = <String>[];
  final diagnostics = <String>[];
  int currentReads = 0, movieDownloads = 0, logoDownloads = 0, version = 0;
  int? startedAt, pausedAt, terminatedAt;
  String? state;
  int get now => epoch + watch.elapsedMilliseconds;
  void transition(String next) {
    state = next;
    version++;
    if (next == 'RUNNING') startedAt = now - 1000;
    if (next == 'PAUSED') pausedAt = now;
    if (next == 'TERMINATED') terminatedAt = now;
  }

  Map<String, Object?> get current => {
    'serverNowMs': now,
    'session':
        state == null
            ? null
            : {
              'id': _sessionId,
              'version': version,
              'state': state,
              'scheduleId': '12',
              'courseId': 34,
              'bundleChecksum': 'smoke-content',
              'serverStartAtMs': startedAt,
              'pausedAccumulatedMs': 0,
              'pausedAtMs': pausedAt,
              'terminatedAtMs': terminatedAt,
            },
  };
  Map<String, Object?> get schedule => {
    'id': 12,
    'courseId': 34,
    'contentChecksum': 'smoke-content',
    'courseName': _courseName,
    'course': {
      'logoMedia': {'url': _logoUrl},
      'script': {
        'metadata': {
          'name': _courseName,
          'readyDurations': {'workoutSeconds': 0},
        },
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
                    {
                      'actionId': 'motion',
                      'actionName': 'Synthetic motion',
                      'stationNumber': '1',
                      'mediaUrl': _movieUrl,
                    },
                  ],
                },
              ],
            },
          ],
          'pods': [
            {
              'name': 'Fixture',
              'videoGroupId': 'g',
              'stationFlow': 'NORMAL',
              'screens': [
                {
                  'screenIndex': 1,
                  'loopCount': 1,
                  'setConfigs': [
                    {'workSeconds': 600, 'restSeconds': 0},
                  ],
                },
              ],
            },
          ],
        },
      },
    },
  };
  List<Map<String, Object?>> get resources => [
    {
      'url': _movieUrl,
      'checksum': _movieSha,
      'sizeBytes': movie.length,
      'extension': '.mp4',
    },
    {'url': _logoUrl, 'sizeBytes': logo.length, 'extension': '.png'},
  ];

  @override
  Future<ResponseBody> fetch(
    RequestOptions options,
    Stream<Uint8List>? stream,
    Future<void>? cancelFuture,
  ) async {
    final uri = options.uri;
    final request = '${options.method} ${uri.path}';
    requests.add(request);
    // Fail closed: there is intentionally no real HTTP adapter fallback.
    if (uri.scheme != 'https' ||
        uri.host != 'fixture.invalid' ||
        uri.port != 443) {
      return _reject(request);
    }
    if (options.method == 'GET') {
      if (uri.path == '/api/media/motion.mp4') {
        movieDownloads++;
        return ResponseBody.fromBytes(
          movie,
          200,
          headers: {
            Headers.contentTypeHeader: ['video/mp4'],
            Headers.contentLengthHeader: ['${movie.length}'],
          },
        );
      }
      if (uri.path == '/api/media/logo.png') {
        logoDownloads++;
        return ResponseBody.fromBytes(
          logo,
          200,
          headers: {
            Headers.contentTypeHeader: ['image/png'],
            Headers.contentLengthHeader: ['${logo.length}'],
          },
        );
      }
      if (uri.path == '/api${CurrentSessionApi.path}') {
        currentReads++;
        return _json(current);
      }
      if (uri.path == '/api${DailyChecksumApi.path}') {
        return _json({'checksum': 'smoke-daily'});
      }
      if (uri.path == '/api${DailyBundleApi.path}') {
        return _json({
          'checksum': 'smoke-daily',
          'schedules': [schedule],
          'resources': resources,
        });
      }
      if (uri.path == '/api${ScheduleBundleApi.path}') {
        return _json({
          'checksum': 'smoke-daily',
          'schedule': schedule,
          'resources': resources,
        });
      }
    }
    if (options.method == 'POST' &&
        uri.path == '/api${ScreenHeartbeatApi.path}') {
      return _json({
        'data': {
          'deviceId': deviceId,
          'accountNamespace': _namespace,
          'screenNumber': 1,
        },
      });
    }
    if (options.method == 'POST' && uri.path == '/api${DiagnosticsApi.path}') {
      final body = options.data;
      diagnostics.add(body is List<int> ? utf8.decode(body) : '$body');
      // Do not acknowledge: keep spool files as well as captured uploads.
      return _json({'data': <String, Object?>{}});
    }
    return _reject(request);
  }

  ResponseBody _reject(String request) {
    unexpected.add(request);
    throw StateError('Unexpected fixture HTTP request: $request');
  }

  ResponseBody _json(Map<String, Object?> body) => ResponseBody.fromString(
    jsonEncode(body),
    200,
    headers: {
      Headers.contentTypeHeader: ['application/json'],
    },
  );
  @override
  void close({bool force = false}) {}
}
