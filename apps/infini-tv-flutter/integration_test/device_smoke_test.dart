// Parent-run only. Do not import production main.dart or install host mocks.
// Required pubspec asset: integration_test/assets/synthetic_motion.mp4
// Fixture generation (no private media, no audio):
// ffmpeg -n -f lavfi -i testsrc2=size=320x180:rate=15 -t 4 -an
//   -c:v libx264 -profile:v baseline -level:v 3.0 -pix_fmt yuv420p
//   -crf 23 -g 15 -movflags +faststart <asset path above>
// Generated fixture: 104625 bytes, 60 frames, 4s, H.264 baseline, no audio.
// SHA256: 9ce5c4b9c6efac84db1ba062970f4faf8070f46081af128fcfbdf90d671d09ab
// Parent selects Sony CB512FJTSB. No adb/Gradle/process invocation in this test.
// Native capture windows are logged as INFINI_DEVICE_SMOKE JSON records.
// Screenshots/evidence remain in a unique private support subdirectory; only
// copied MP4s are removed. takeScreenshot also populates binding.reportData.
// Command acceptance and absence of errors do NOT prove decoded/moving frames,
// native visual parity, resource release, or 6/8/10-stream performance.

import 'dart:async';
import 'dart:convert';
import 'dart:io';

import 'package:flutter/foundation.dart' show debugPrintSynchronously;
import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:infini_tv_flutter/platform/generated/playback.g.dart' as native;
import 'package:infini_tv_flutter/presentation/infini_tv_app.dart';
import 'package:infini_tv_flutter/presentation/l10n/ui_strings.dart';
import 'package:integration_test/integration_test.dart';

const _asset = 'integration_test/assets/synthetic_motion.mp4';
const _dwellSeconds = int.fromEnvironment(
  'SMOKE_NATIVE_DWELL_SECONDS',
  defaultValue: 5,
);
const _commandTimeout = Duration(seconds: 15);
const _planDurationMs = 300000;

void main() {
  final binding = IntegrationTestWidgetsFlutterBinding.ensureInitialized();

  testWidgets(
    'DEVICE-UI-01 real Flutter screenshots, synthetic display state',
    (tester) async {
      final run = await _DeviceRun.create(binding, tester, 'flutter');
      addTearDown(run.dispose);
      // Conversion is intentionally confined to this Flutter-only test. The SDK
      // restores the surface at teardown before native playback tests start.
      await binding.convertFlutterSurfaceToImage();
      await tester.pump();

      Future<void> capture(String name) async {
        await tester.pumpAndSettle();
        expect(tester.takeException(), isNull);
        final png = await binding.takeScreenshot(name);
        expect(png.take(8).toList(), [137, 80, 78, 71, 13, 10, 26, 10]);
        await File(
          '${run.directory.path}/$name.png',
        ).writeAsBytes(png, flush: true);
        run.record('flutter-screenshot', {
          'name': name,
          'physicalWidth': tester.view.physicalSize.width,
          'physicalHeight': tester.view.physicalSize.height,
          'devicePixelRatio': tester.view.devicePixelRatio,
        });
      }

      for (final language in UiLanguage.values) {
        run.controller.show(language: language);
        await capture('pairing-${language.name}');
        run.controller.show(language: language, surface: UiSurface.schedule);
        await capture('schedule-${language.name}');
        run.controller.show(language: language, surface: UiSurface.coursePlan);
        await capture('plan-${language.name}');
      }

      run.controller.show(language: UiLanguage.en);
      await tester.pumpAndSettle();
      await tester.tap(find.byKey(const ValueKey('open-settings')));
      await capture('settings-en');
      final strings = UiStrings(UiLanguage.en);
      for (final entry
          in {
            'version-en': UiText.versionInfo,
            'packages-en': UiText.packageList,
            'connection-en': UiText.connectionSettings,
          }.entries) {
        await tester.tap(find.text(strings.text(entry.value)));
        await capture(entry.key);
        await tester.tap(find.byKey(const ValueKey('page-back')));
        await tester.pumpAndSettle();
      }
      await tester.tap(find.byKey(const ValueKey('page-back')));
      run.controller.show(
        surface: UiSurface.schedule,
        loadPhase: LoadPhase.empty,
      );
      await capture('schedule-empty');
      run.controller.show(
        surface: UiSurface.schedule,
        loadPhase: LoadPhase.error,
      );
      await capture('schedule-error');
      run.controller.show(
        update: const UpdateUi(
          phase: UpdatePhase.downloading,
          progress: .4,
          version: 'synthetic-smoke',
          canDismiss: true,
        ),
      );
      await capture('update-progress');
      run.completed = true;
    },
    timeout: const Timeout(Duration(minutes: 4)),
  );

  for (final tileCount in [6, 8, 10, 0]) {
    final scenario =
        tileCount == 0 ? 'information-horizontal' : 'grid-$tileCount';
    testWidgets(
      'DEVICE-NATIVE-01 $scenario local playback and revision guard',
      (tester) async {
        expect(
          _dwellSeconds,
          inInclusiveRange(1, 15),
          reason: 'Keep parent capture windows bounded to 1..15 seconds.',
        );
        final run = await _DeviceRun.create(binding, tester, scenario);
        addTearDown(run.dispose);
        final events = _NativeEvents(run);
        native.PlaybackEvents.setUp(events);
        run.events = events;

        // Information-only plans deliberately load/copy no MP4 and contain no tiles.
        final paths =
            tileCount == 0 ? <String>[] : await run.copyMedia(tileCount);
        native.PlaybackPlan plan(
          int revision, {
          bool preview = false,
          bool playing = false,
          int elapsedMs = 0,
        }) => _plan(
          run.sessionId,
          paths,
          revision: revision,
          preview: preview,
          playing: playing,
          elapsedMs: elapsedMs,
          horizontal: tileCount == 0,
        );

        Future<void> dwell(String phase, int revision) async {
          // Flutter's Activity is covered/paused here. Never pump a Flutter frame
          // or use Flutter takeScreenshot as evidence for native VideoViews.
          await Future<void>.delayed(const Duration(seconds: 1));
          run.record('native-capture-window-open', {
            'stage': '$scenario-$phase',
            'revision': revision,
            'dwellSeconds': _dwellSeconds,
            'tileCount': tileCount,
            'horizontal': tileCount == 0,
          });
          await Future<void>.delayed(Duration(seconds: _dwellSeconds));
          run.record('native-capture-window-close', {
            'stage': '$scenario-$phase',
            'revision': revision,
          });
          expect(
            events.failures,
            isEmpty,
            reason: 'Real native player failure(s): ${events.failures}',
          );
          expect(
            events.closures,
            isEmpty,
            reason: 'Native host closed before the explicit close command.',
          );
        }

        // Also attempt cleanup if the native open succeeds but its reply times out.
        run.activeRevision = 1;
        await run.command(
          'open-preview',
          1,
          () => run.api.openPlayback(plan(1, preview: true)),
        );
        await dwell('preview', 1);

        final playingClock = Stopwatch()..start();
        await run.command(
          'start',
          2,
          () => run.api.updatePlayback(plan(2, playing: true)),
        );
        run.activeRevision = 2;
        await dwell('playing', 2);

        final pausedAt = playingClock.elapsedMilliseconds.clamp(
          0,
          _planDurationMs - 1,
        );
        playingClock.stop();
        await run.command(
          'pause',
          3,
          () => run.api.updatePlayback(plan(3, elapsedMs: pausedAt)),
        );
        run.activeRevision = 3;
        await run.command(
          'reject-stale-update',
          2,
          () => run.api.updatePlayback(plan(2, playing: true)),
          accepted: false,
        );
        await dwell('paused-after-stale-update', 3);

        final resumedAt = (pausedAt + 5000).clamp(0, _planDurationMs - 1);
        await run.command(
          'update-anchor-and-resume',
          4,
          () => run.api.updatePlayback(
            plan(4, playing: true, elapsedMs: resumedAt),
          ),
        );
        run.activeRevision = 4;
        await run.command(
          'reject-stale-close',
          3,
          () => run.api.closePlayback(run.sessionId, 3),
          accepted: false,
        );
        await dwell('updated-after-stale-close', 4);

        await run.command(
          'close-current-revision',
          4,
          () => run.api.closePlayback(run.sessionId, 4),
        );
        run.activeRevision = null;
        final closed = await events.closed.future.timeout(_commandTimeout);
        expect(closed.sessionId, run.sessionId);
        expect(closed.revision, 4);
        expect(closed.reason, native.HostCloseReason.requested);
        await run.command(
          'reject-update-after-close',
          5,
          () => run.api.updatePlayback(plan(5, playing: true)),
          accepted: false,
        );

        await Future<void>.delayed(const Duration(seconds: 1));
        await tester.pumpAndSettle();
        expect(find.byKey(const ValueKey('open-settings')), findsOneWidget);
        expect(tester.takeException(), isNull);
        expect(events.failures, isEmpty);
        expect(events.closures, hasLength(1));
        run.record('flutter-returned', {'scenario': scenario});
        run.completed = true;
      },
      timeout: const Timeout(Duration(minutes: 3)),
    );
  }
}

native.PlaybackPlan _plan(
  String sessionId,
  List<String> paths, {
  required int revision,
  required bool preview,
  required bool playing,
  required int elapsedMs,
  required bool horizontal,
}) => native.PlaybackPlan(
  schemaVersion: 1,
  sessionId: sessionId,
  revision: revision,
  elapsedMs: elapsedMs,
  playing: playing,
  horizontal: horizontal,
  totalMs: _planDurationMs,
  trainingTotalMs: preview ? 0 : _planDurationMs,
  showTrainingTime: horizontal && !preview,
  stages: [
    native.PlaybackStage(
      id: preview ? 'synthetic-preview' : 'synthetic-work',
      startMs: 0,
      durationMs: _planDurationMs,
      countdownEndMs: _planDurationMs,
      phase: preview ? native.PlaybackPhase.preview : native.PlaybackPhase.work,
      layout:
          horizontal
              ? native.PlaybackLayout.information
              : native.PlaybackLayout.grid,
      label: preview ? 'PREVIEW' : 'WORK',
      cue: '',
      secondaryText: 'SYNTHETIC DEVICE SMOKE',
      completedDots: 0,
      totalDots: 3,
      trainingElapsedAtStartMs: 0,
      trainingAdvances: !preview,
      tiles: [
        for (var i = 0; i < paths.length; i++)
          native.PlaybackTile(
            id: 'tile-$i',
            localPath: paths[i],
            row: i ~/ 2,
            column: i % 2,
            columns: 2,
            title: 'Synthetic motion ${i + 1}',
            reps: '8',
            station: '${i + 1}',
            active: true,
          ),
      ],
    ),
  ],
);

class _DeviceRun {
  _DeviceRun(
    this.binding,
    this.controller,
    this.api,
    this.directory,
    this.sessionId,
  );
  final IntegrationTestWidgetsFlutterBinding binding;
  final _SyntheticController controller;
  final native.NativePlaybackApi api;
  final Directory directory;
  final String sessionId;
  final List<Map<String, Object?>> records = [];
  _NativeEvents? events;
  int? activeRevision;
  bool completed = false;

  static Future<_DeviceRun> create(
    IntegrationTestWidgetsFlutterBinding binding,
    WidgetTester tester,
    String scenario,
  ) async {
    expect(
      Platform.isAndroid,
      isTrue,
      reason: 'This is an Android real-host smoke test.',
    );
    final controller = _SyntheticController();
    await tester.pumpWidget(InfiniTvApp(controller: controller));
    await tester.pumpAndSettle();
    // No TestNativePlaybackApi, mocked messenger or production runtime adapter.
    final api = native.NativePlaybackApi();
    final caps = await api.getCapabilities().timeout(_commandTimeout);
    expect(caps.schemaVersion, 1);
    expect(
      caps.applicationId,
      'com.infini.tv.flutter',
      reason: 'Never run this against the legacy application ID.',
    );
    expect(caps.nativePlayback, isTrue);
    expect(caps.sdkInt, greaterThanOrEqualTo(26));
    expect(caps.supportDirectory.startsWith('/'), isTrue);
    expect(await Directory(caps.supportDirectory).exists(), isTrue);
    final directory = await Directory(
      caps.supportDirectory,
    ).createTemp('device_smoke_');
    final run = _DeviceRun(
      binding,
      controller,
      api,
      directory,
      'device-smoke-$scenario-${DateTime.now().microsecondsSinceEpoch}',
    );
    run.record('capabilities', {
      'scenario': scenario,
      'schemaVersion': caps.schemaVersion,
      'applicationId': caps.applicationId,
      'appVersion': caps.appVersion,
      'sdkInt': caps.sdkInt,
      'nativePlayback': caps.nativePlayback,
      'artifactsDirectory': directory.path,
    });
    return run;
  }

  void record(String event, Map<String, Object?> details) {
    final value = <String, Object?>{
      'event': event,
      'sessionId': sessionId,
      'utc': DateTime.now().toUtc().toIso8601String(),
      ...details,
    };
    records.add(value);
    debugPrintSynchronously('INFINI_DEVICE_SMOKE ${jsonEncode(value)}');
  }

  Future<List<String>> copyMedia(int count) async {
    final data = await rootBundle.load(_asset);
    final bytes = data.buffer.asUint8List(
      data.offsetInBytes,
      data.lengthInBytes,
    );
    expect(bytes.length, greaterThan(32));
    expect(ascii.decode(bytes.sublist(4, 8)), 'ftyp');
    final media = await Directory('${directory.path}/media').create();
    final paths = <String>[];
    for (var i = 0; i < count; i++) {
      final file = await File(
        '${media.path}/motion-$i.mp4',
      ).writeAsBytes(bytes, flush: true);
      expect(await file.readAsBytes(), orderedEquals(bytes));
      paths.add(await file.resolveSymbolicLinks());
    }
    record('fixture-copied', {
      'asset': _asset,
      'bytesPerFile': bytes.length,
      'copies': count,
    });
    return paths;
  }

  Future<void> command(
    String name,
    int revision,
    Future<native.PlaybackCommandResult> Function() invoke, {
    bool accepted = true,
  }) async {
    final result = await invoke().timeout(_commandTimeout);
    record('command-result', {
      'command': name,
      'revision': revision,
      'accepted': result.accepted,
      'reason': result.reason,
    });
    expect(result.accepted, accepted, reason: '$name: ${result.reason}');
  }

  Future<void> dispose() async {
    try {
      final revision = activeRevision;
      if (revision != null) {
        final result = await api
            .closePlayback(sessionId, revision + 1)
            .timeout(_commandTimeout);
        record('cleanup-close', {
          'accepted': result.accepted,
          'reason': result.reason,
        });
        if (result.accepted && events != null) {
          await events!.closed.future.timeout(_commandTimeout);
        }
      }
    } finally {
      if (events != null) native.PlaybackEvents.setUp(null);
      controller.state.dispose();
      final report = <String, Object?>{
        'completed': completed,
        'records': records,
        'frameRenderingVerified': false,
        'performanceVerified': false,
      };
      binding.reportData ??= <String, dynamic>{};
      binding.reportData![sessionId] = report;
      await File('${directory.path}/evidence.json').writeAsString(
        const JsonEncoder.withIndent('  ').convert(report),
        flush: true,
      );
      final media = Directory('${directory.path}/media');
      if (await media.exists()) await media.delete(recursive: true);
    }
  }
}

class _NativeEvents implements native.PlaybackEvents {
  _NativeEvents(this.run);
  final _DeviceRun run;
  final failures = <Map<String, Object?>>[];
  final closures = <native.PlaybackHostClosed>[];
  final closed = Completer<native.PlaybackHostClosed>();
  @override
  void playerFailure(native.PlayerFailure event) {
    final record = <String, Object?>{
      'eventSessionId': event.sessionId,
      'revision': event.revision,
      'stageId': event.stageId,
      'tileId': event.tileId,
      'code': event.code,
    };
    failures.add(record);
    run.record('player-failure', record);
  }

  @override
  void hostClosed(native.PlaybackHostClosed event) {
    closures.add(event);
    run.record('host-closed', {
      'eventSessionId': event.sessionId,
      'revision': event.revision,
      'reason': event.reason.name,
    });
    if (!closed.isCompleted) closed.complete(event);
  }

  @override
  void networkChanged(bool available) =>
      run.record('network-observed', {'available': available});
}

class _SyntheticController implements UiController {
  _SyntheticController() {
    show();
  }
  @override
  final ValueNotifier<UiState> state = ValueNotifier<UiState>(const UiState());
  void show({
    UiLanguage language = UiLanguage.en,
    UiSurface surface = UiSurface.pairing,
    LoadPhase loadPhase = LoadPhase.ready,
    UpdateUi update = const UpdateUi(),
    bool? bootAutostart,
  }) {
    state.value = UiState(
      language: language,
      surface: surface,
      update: update,
      bootAutostart: bootAutostart ?? state.value.bootAutostart,
      device: const DeviceUi(
        id: 'SYNTHETIC-SMOKE',
        version: 'test-only',
        screenNumber: 1,
        venue: 'Synthetic venue',
      ),
      pairing: const PairingUi(
        phase: PairingPhase.ready,
        code: 'TEST-ONLY',
        qrPayload: 'https://example.invalid/device-smoke',
      ),
      schedule: ScheduleUi(
        phase: loadPhase,
        date: DateTime(2026, 11, 19),
        courses:
            loadPhase == LoadPhase.ready
                ? const [
                  CourseUi(
                    id: 'synthetic',
                    number: '01',
                    topic: 'SYNTHETIC',
                    name: 'Device smoke course',
                    description: 'Generated fixture',
                    logoText: 'TEST',
                    sets: '3',
                    work: '45s',
                    rest: '15s',
                    switchText: '30s',
                  ),
                ]
                : const [],
      ),
      coursePlan: const CoursePlanUi(
        title: 'Synthetic plan',
        sections: [
          PlanSectionUi(
            title: 'Warm up',
            items: ['Synthetic movement A', 'Synthetic movement B'],
          ),
          PlanSectionUi(title: 'Training', items: ['Synthetic movement C']),
        ],
      ),
      packages: const PackagesUi(
        phase: LoadPhase.ready,
        items: [
          PackageUi(
            id: 'synthetic-package',
            label: 'Non-installable test package',
            version: 'test-only',
          ),
        ],
      ),
    );
  }

  @override
  Future<void> setLanguage(UiLanguage language) async =>
      show(language: language, surface: state.value.surface);
  @override
  Future<void> setBootAutostart(bool enabled) async => show(
    language: state.value.language,
    surface: state.value.surface,
    loadPhase: state.value.schedule.phase,
    update: state.value.update,
    bootAutostart: enabled,
  );
  @override
  Future<void> closeCoursePlan() async => show(surface: UiSurface.schedule);
  @override
  Future<void> dismissUpdate() async => show();
  @override
  Future<void> loadPackages() async {}
  @override
  Future<void> refreshPairing() async => show();
  @override
  Future<void> refreshSchedule() async => show(surface: UiSurface.schedule);
  @override
  Future<void> requestBack() async {}
  @override
  Future<void> previewCourse(String courseId) async =>
      throw StateError(
        'Use the real native test case, not this display fixture.',
      );
  @override
  Future<void> selectPackage(String packageId) async =>
      throw StateError('Package installation is forbidden in device smoke.');
  @override
  Future<void> installDownloadedUpdate() async =>
      throw StateError('Package installation is forbidden in device smoke.');
  @override
  Future<void> openInstallPermission() async =>
      throw StateError(
        'System permission changes are forbidden in device smoke.',
      );
  @override
  Future<void> saveConfiguration(ConnectionDraft draft) async =>
      throw StateError(
        'Configuration persistence is forbidden in device smoke.',
      );
}
