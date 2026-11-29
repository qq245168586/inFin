import 'package:flutter_test/flutter_test.dart';
import 'package:infini_tv_flutter/platform/native_playback_client.dart';

import 'generated/playback_test.g.dart';

class _Host extends TestNativePlaybackApi {
  PlaybackPlan? received;
  bool bootEnabled = false;
  @override
  bool getBootAutostartEnabled() => bootEnabled;
  @override
  bool setBootAutostartEnabled(bool enabled) {
    bootEnabled = enabled;
    return true;
  }

  @override
  NativePlaybackAssets getPlaybackAssets() => NativePlaybackAssets(
    warmCuePath: '/private/support/warm.mp3',
    coolCuePath: '/private/support/cool.mp3',
    dingCuePath: '/private/support/ding.mp3',
    endCuePath: '/private/support/end.mp3',
  );
  @override
  NativeCapabilities getCapabilities() => NativeCapabilities(
    schemaVersion: 1,
    deviceId: 'app-scoped-id',
    applicationId: 'isolated.test',
    appVersion: '0.1.0',
    supportDirectory: '/private/support',
    cacheDirectory: '/private/cache',
    sdkInt: 28,
    nativePlayback: true,
    canRequestPackageInstalls: false,
  );
  @override
  PlaybackCommandResult openPlayback(PlaybackPlan plan) {
    received = plan;
    return PlaybackCommandResult(accepted: true, reason: '');
  }

  @override
  PlaybackCommandResult updatePlayback(PlaybackPlan plan) => openPlayback(plan);
  @override
  PlaybackCommandResult closePlayback(String sessionId, int revision) =>
      PlaybackCommandResult(accepted: true, reason: '');
  @override
  InstallStatus installApk(String localPath) =>
      InstallStatus.permissionRequired;
  @override
  ApkInspection inspectApk(String localPath) => ApkInspection(
    accepted: false,
    applicationId: 'old.test',
    version: '1.0',
    reason: 'wrong-application-id',
  );
  @override
  bool isNetworkAvailable() => false;
  @override
  String? readNativeCrash() => null;
  @override
  void clearNativeCrash(String expectedRecord) {}
  @override
  bool openInstallPermissionSettings() => false;
}

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();
  test(
    'PLATFORM-BRIDGE-01 generated codec preserves int64 and split countdown',
    () async {
      final host = _Host();
      TestNativePlaybackApi.setUp(host);
      addTearDown(() => TestNativePlaybackApi.setUp(null));
      final api = NativePlaybackApi();
      expect(await api.getBootAutostartEnabled(), isFalse);
      expect(await api.setBootAutostartEnabled(true), isTrue);
      expect(await api.getBootAutostartEnabled(), isTrue);
      expect(await api.setBootAutostartEnabled(false), isTrue);
      final plan = PlaybackPlan(
        schemaVersion: 1,
        sessionId: 'session',
        revision: 4294967297,
        elapsedMs: 1250,
        playing: false,
        horizontal: false,
        totalMs: 2000,
        trainingTotalMs: 0,
        showTrainingTime: false,
        stages: [
          PlaybackStage(
            id: 'head',
            startMs: 0,
            durationMs: 1000,
            countdownEndMs: 2000,
            phase: PlaybackPhase.hydrate,
            layout: PlaybackLayout.transition,
            label: 'HYDRATE',
            cue: '',
            secondaryText: '',
            completedDots: 1,
            totalDots: 3,
            tiles: [],
            trainingElapsedAtStartMs: 0,
            trainingAdvances: false,
          ),
          PlaybackStage(
            id: 'tail',
            startMs: 1000,
            durationMs: 1000,
            countdownEndMs: 2000,
            secondaryText: 'SET 2',
            completedDots: 1,
            totalDots: 3,
            phase: PlaybackPhase.hydrate,
            layout: PlaybackLayout.grid,
            label: 'HYDRATE',
            cue: '',
            tiles: [],
            trainingElapsedAtStartMs: 0,
            trainingAdvances: false,
          ),
        ],
      );
      expect((await api.openPlayback(plan)).accepted, isTrue);
      expect(host.received!.revision, 4294967297);
      expect(host.received!.stages.last.countdownEndMs, 2000);
      expect(host.received!.stages.last.secondaryText, 'SET 2');
      expect(
        (await api.getPlaybackAssets()).dingCuePath,
        '/private/support/ding.mp3',
      );
      expect(
        (await api.getCapabilities()).supportDirectory,
        '/private/support',
      );
      expect(
        await api.installApk('/private/support/update.apk'),
        InstallStatus.permissionRequired,
      );
      expect(
        (await api.inspectApk('/private/support/update.apk')).accepted,
        isFalse,
      );
      expect(await api.isNetworkAvailable(), isFalse);
      expect(await api.readNativeCrash(), isNull);
      await api.clearNativeCrash('already-persisted-record');
    },
  );

  test(
    'PLATFORM-BRIDGE-02 event client detaches without closing native session',
    () async {
      final client = NativePlaybackClient()..attach();
      final next = client.hostClosures.first;
      client.hostClosed(
        PlaybackHostClosed(
          sessionId: 'session',
          revision: 7,
          reason: HostCloseReason.back,
        ),
      );
      expect((await next).reason, HostCloseReason.back);
      await client.dispose();
      client.playerFailure(
        PlayerFailure(
          sessionId: 'old',
          revision: 1,
          stageId: 'old',
          tileId: 'old',
          code: 'late',
        ),
      );
      final replacement = NativePlaybackClient()..attach();
      expect(client.attach, throwsStateError);
      await replacement.dispose();
    },
  );
}
