import 'package:pigeon/pigeon.dart';

@ConfigurePigeon(
  PigeonOptions(
    dartOut: 'lib/platform/generated/playback.g.dart',
    dartTestOut: 'test/platform/generated/playback_test.g.dart',
    kotlinOut:
        'android/app/src/main/kotlin/com/infini/tv/flutter/platform/generated/Playback.g.kt',
    kotlinOptions: KotlinOptions(package: 'com.infini.tv.flutter.platform'),
    dartPackageName: 'infini_tv_flutter',
  ),
)
enum PlaybackPhase {
  preview,
  ready,
  warmup,
  work,
  rest,
  hydrate,
  moveStation,
  moveZone,
  switchStation,
  cooldown,
  finish,
}

enum PlaybackLayout { grid, information, transition, finish }

enum HostCloseReason { back, requested, replaced, engineDetached, unavailable }

enum InstallStatus { launched, permissionRequired, invalidPackage, unavailable }

class PlaybackTile {
  PlaybackTile({
    required this.id,
    required this.localPath,
    required this.row,
    required this.column,
    required this.columns,
    required this.title,
    required this.reps,
    required this.station,
    required this.active,
  });
  final String id;
  final String? localPath;
  final int row;
  final int column;
  final int columns;
  final String title;
  final String reps;
  final String station;
  final bool active;
}

class PlaybackStage {
  PlaybackStage({
    required this.id,
    required this.startMs,
    required this.durationMs,
    required this.phase,
    required this.layout,
    required this.label,
    required this.cue,
    required this.tiles,
    required this.trainingElapsedAtStartMs,
    required this.countdownEndMs,
    required this.secondaryText,
    required this.completedDots,
    required this.totalDots,
    required this.trainingAdvances,
    this.audioLocalPath,
    this.logoLocalPath,
  });
  final String id;
  final int startMs;
  final int durationMs;
  final PlaybackPhase phase;
  final PlaybackLayout layout;
  final String label;
  final String cue;
  final int countdownEndMs;
  final String secondaryText;
  final int completedDots;
  final int totalDots;
  final List<PlaybackTile> tiles;
  final int trainingElapsedAtStartMs;
  final bool trainingAdvances;
  final String? audioLocalPath;
  final String? logoLocalPath;
}

class PlaybackPlan {
  PlaybackPlan({
    required this.schemaVersion,
    required this.sessionId,
    required this.revision,
    required this.elapsedMs,
    required this.playing,
    required this.horizontal,
    required this.totalMs,
    required this.trainingTotalMs,
    required this.showTrainingTime,
    required this.stages,
  });
  final int schemaVersion;
  final String sessionId;
  final int revision;
  final int elapsedMs;
  final bool playing;
  final bool horizontal;
  final int totalMs;
  final int trainingTotalMs;
  final bool showTrainingTime;
  final List<PlaybackStage> stages;
}

class PlaybackCommandResult {
  PlaybackCommandResult({required this.accepted, required this.reason});
  final bool accepted;
  final String reason;
}

class NativeCapabilities {
  NativeCapabilities({
    required this.schemaVersion,
    required this.deviceId,
    required this.applicationId,
    required this.appVersion,
    required this.supportDirectory,
    required this.cacheDirectory,
    required this.sdkInt,
    required this.nativePlayback,
    required this.canRequestPackageInstalls,
  });
  final int schemaVersion;
  final String deviceId;
  final String applicationId;
  final String appVersion;
  final String supportDirectory;
  final String cacheDirectory;
  final int sdkInt;
  final bool nativePlayback;
  final bool canRequestPackageInstalls;
}

class PlayerFailure {
  PlayerFailure({
    required this.sessionId,
    required this.revision,
    required this.stageId,
    required this.tileId,
    required this.code,
  });
  final String sessionId;
  final int revision;
  final String stageId;
  final String tileId;
  final String code;
}

class PlaybackHostClosed {
  PlaybackHostClosed({
    required this.sessionId,
    required this.revision,
    required this.reason,
  });
  final String sessionId;
  final int revision;
  final HostCloseReason reason;
}

class ApkInspection {
  ApkInspection({
    required this.accepted,
    required this.applicationId,
    required this.version,
    required this.reason,
  });
  final bool accepted;
  final String applicationId;
  final String version;
  final String reason;
}

class NativePlaybackAssets {
  NativePlaybackAssets({
    required this.warmCuePath,
    required this.coolCuePath,
    required this.dingCuePath,
    required this.endCuePath,
  });
  final String warmCuePath;
  final String coolCuePath;
  final String dingCuePath;
  final String endCuePath;
}

@HostApi(dartHostTestHandler: 'TestNativePlaybackApi')
abstract class NativePlaybackApi {
  NativeCapabilities getCapabilities();
  NativePlaybackAssets getPlaybackAssets();
  bool getBootAutostartEnabled();
  bool setBootAutostartEnabled(bool enabled);
  PlaybackCommandResult openPlayback(PlaybackPlan plan);
  PlaybackCommandResult updatePlayback(PlaybackPlan plan);
  PlaybackCommandResult closePlayback(String sessionId, int revision);
  ApkInspection inspectApk(String localPath);
  bool isNetworkAvailable();
  String? readNativeCrash();
  void clearNativeCrash(String expectedRecord);
  InstallStatus installApk(String localPath);
  bool openInstallPermissionSettings();
}

@FlutterApi()
abstract class PlaybackEvents {
  void playerFailure(PlayerFailure event);
  void hostClosed(PlaybackHostClosed event);
  void networkChanged(bool available);
}
