import 'package:tv_playback/tv_playback.dart' as business;
import 'package:tv_contracts/tv_contracts.dart';
import '../platform/generated/playback.g.dart' as native;

native.PlaybackPlan nativePlan(
  business.PlaybackPlan plan, {
  required String sessionId,
  required int revision,
  required int elapsedMs,
  required bool playing,
  required bool preview,
  required bool showTrainingTime,
  required Map<String, String> localMedia,
  String? logoLocalPath,
  native.NativePlaybackAssets? audioAssets,
}) {
  final stages = <native.PlaybackStage>[];
  final stageAudio = _StageAudioMapper(audioAssets);
  final localLogo = _localPath(logoLocalPath);
  List<native.PlaybackTile> tiles(business.PlaybackView view) {
    if (plan.informationOnly) return [];
    return view.tiles
        .map((tile) {
          final resolved = localMedia[tile.mediaIdentity];
          // The cache verifies bytes; the native adapter independently verifies the
          // private-directory boundary and file existence before opening VideoView.
          final local = _localPath(resolved);
          final row = tile.row - 1;
          final columns =
              row < view.rowLayouts.length
                  ? view.rowLayouts[row]
                  : view.tiles.where((other) => other.row == tile.row).length;
          return native.PlaybackTile(
            id: '${tile.sourceIndex}:${tile.actionId}',
            localPath: local,
            row: row,
            column: tile.column - 1,
            columns: columns,
            title: tile.actionName,
            reps: tile.reps,
            station: tile.stationLabel,
            active:
                view.activeTileIndex < 0 ||
                view.activeTileIndex == tile.sourceIndex,
          );
        })
        .toList(growable: false);
  }

  if (preview) {
    final duration =
        plan.previewRemainingMs > 0
            ? plan.previewRemainingMs
            : RuntimeDefaults.finishReturnMs;
    stages.add(
      native.PlaybackStage(
        id: 'preview:$sessionId',
        startMs: 0,
        durationMs: duration,
        countdownEndMs: duration,
        phase: native.PlaybackPhase.preview,
        layout:
            plan.informationOnly
                ? native.PlaybackLayout.information
                : native.PlaybackLayout.grid,
        label: plan.preview.label,
        cue: '',
        secondaryText: plan.preview.secondaryText,
        completedDots: plan.preview.completedDots,
        totalDots: plan.preview.totalDots,
        tiles: tiles(plan.preview),
        trainingElapsedAtStartMs: 0,
        trainingAdvances: false,
        logoLocalPath: localLogo,
      ),
    );
  } else {
    for (final stage in plan.stages) {
      // Walk past stages too so future cues retain the source transition state.
      final audioPath = stageAudio.pathFor(stage);
      final finish = stage.phase == business.PlaybackPhase.finish;
      final trainingElapsed = (stage.startMs - plan.trainingStartMs).clamp(
        0,
        plan.trainingTotalMs,
      );
      final advances =
          stage.startMs >= plan.trainingStartMs &&
          stage.startMs < plan.trainingStartMs + plan.trainingTotalMs;
      stages.add(
        native.PlaybackStage(
          id: stage.id,
          startMs: stage.startMs,
          durationMs:
              finish ? RuntimeDefaults.finishReturnMs : stage.durationMs,
          countdownEndMs:
              finish
                  ? stage.startMs + RuntimeDefaults.finishReturnMs
                  : stage.countdownEndMs,
          phase: _phase(stage.phase),
          layout:
              finish
                  ? native.PlaybackLayout.finish
                  : plan.informationOnly
                  ? native.PlaybackLayout.information
                  : stage.fullScreen ||
                      stage.view.layout == business.PlaybackLayout.message
                  ? native.PlaybackLayout.transition
                  : native.PlaybackLayout.grid,
          label: stage.view.label,
          cue: stage.cue?.wireValue ?? '',
          secondaryText: stage.view.secondaryText,
          completedDots: stage.view.completedDots,
          totalDots: stage.view.totalDots,
          tiles: finish ? [] : tiles(stage.view),
          trainingElapsedAtStartMs: trainingElapsed,
          trainingAdvances: advances,
          // No catch-up sound on mid-stage entry or host reconstruction. Native
          // deduplication is session/stage scoped to a host, not durable storage.
          audioLocalPath: stage.startMs < elapsedMs ? null : audioPath,
          logoLocalPath: localLogo,
        ),
      );
    }
  }
  return native.PlaybackPlan(
    schemaVersion: plan.schemaVersion,
    sessionId: sessionId,
    revision: revision,
    elapsedMs: preview ? 0 : elapsedMs,
    playing: !preview && playing,
    horizontal: plan.informationOnly,
    totalMs: stages.last.startMs + stages.last.durationMs,
    trainingTotalMs: preview ? 0 : plan.trainingTotalMs,
    showTrainingTime: showTrainingTime,
    stages: stages,
  );
}

/// Mirrors InstallerAndAudioController's independent waterfall/training trackers.
/// Stage IDs alone are not cue events: a transition head and tail share a phase.
class _StageAudioMapper {
  final native.NativePlaybackAssets? assets;
  business.PlaybackPhase? _waterfallMode;
  int _waterfallIndex = -1;
  business.PlaybackPhase? _trainingPhase;

  _StageAudioMapper(this.assets);

  String? pathFor(business.PlaybackStage stage) {
    final paths = assets;
    if (paths == null) return null;
    final phase = stage.phase;
    if (phase == business.PlaybackPhase.readyWarmup) {
      _waterfallMode = phase;
      _waterfallIndex = stage.view.activeTileIndex;
      return null;
    }
    if (phase == business.PlaybackPhase.warmup ||
        phase == business.PlaybackPhase.cooldown) {
      final afterWarmReady =
          phase == business.PlaybackPhase.warmup &&
          _waterfallMode == business.PlaybackPhase.readyWarmup;
      final changedAction =
          _waterfallMode == phase &&
          _waterfallIndex >= 0 &&
          _waterfallIndex != stage.view.activeTileIndex;
      _waterfallMode = phase;
      _waterfallIndex = stage.view.activeTileIndex;
      return afterWarmReady || changedAction
          ? _localPath(
            phase == business.PlaybackPhase.warmup
                ? paths.warmCuePath
                : paths.coolCuePath,
          )
          : null;
    }
    if (phase == business.PlaybackPhase.readyWorkout) {
      _trainingPhase = phase;
      return null;
    }
    if (phase == business.PlaybackPhase.readyCooldown ||
        phase == business.PlaybackPhase.finish ||
        phase == business.PlaybackPhase.preview) {
      // Legacy only loads WARM/COOL/DING; neither FINISH presentation plays END.
      // endCuePath is deliberately unused until a changed rule is authorized.
      return null;
    }

    final previous = _trainingPhase;
    final current = _trainingCuePhase(stage);
    _trainingPhase = current;
    if (current == null || current == previous) return null;
    final ding = switch (current) {
      business.PlaybackPhase.moveStation =>
        previous == business.PlaybackPhase.work ||
            previous == business.PlaybackPhase.rest,
      business.PlaybackPhase.work =>
        previous == business.PlaybackPhase.readyWorkout ||
            previous == business.PlaybackPhase.rest ||
            previous == business.PlaybackPhase.moveStation,
      business.PlaybackPhase.rest => previous == business.PlaybackPhase.work,
      _ => false,
    };
    return ding ? _localPath(paths.dingCuePath) : null;
  }
}

business.PlaybackPhase? _trainingCuePhase(business.PlaybackStage stage) {
  if (stage.cue == TransitionCue.valueMoveStation ||
      stage.cue == TransitionCue.valueMoveZone ||
      stage.cue == TransitionCue.valueSwitch) {
    return business.PlaybackPhase.moveStation;
  }
  return switch (stage.phase) {
    business.PlaybackPhase.work => business.PlaybackPhase.work,
    business.PlaybackPhase.rest => business.PlaybackPhase.rest,
    business.PlaybackPhase.moveStation ||
    business.PlaybackPhase.moveZone ||
    business.PlaybackPhase.switchStation => business.PlaybackPhase.moveStation,
    _ => null,
  };
}

// This is syntax filtering only; native validates existence/private-root access.
String? _localPath(String? path) =>
    path != null &&
            path.startsWith('/') &&
            !path.startsWith('//') &&
            !path.endsWith('/') &&
            !path
                .split('/')
                .any((segment) => segment == '.' || segment == '..') &&
            !path.contains('\u0000')
        ? path
        : null;

native.PlaybackPhase _phase(business.PlaybackPhase phase) => switch (phase) {
  business.PlaybackPhase.preview => native.PlaybackPhase.preview,
  business.PlaybackPhase.readyWarmup ||
  business.PlaybackPhase.readyWorkout ||
  business.PlaybackPhase.readyCooldown => native.PlaybackPhase.ready,
  business.PlaybackPhase.warmup => native.PlaybackPhase.warmup,
  business.PlaybackPhase.work ||
  business.PlaybackPhase.idle => native.PlaybackPhase.work,
  business.PlaybackPhase.rest => native.PlaybackPhase.rest,
  business.PlaybackPhase.switchStation => native.PlaybackPhase.switchStation,
  business.PlaybackPhase.moveStation => native.PlaybackPhase.moveStation,
  business.PlaybackPhase.moveZone => native.PlaybackPhase.moveZone,
  business.PlaybackPhase.hydrate => native.PlaybackPhase.hydrate,
  business.PlaybackPhase.cooldown => native.PlaybackPhase.cooldown,
  business.PlaybackPhase.finish => native.PlaybackPhase.finish,
};
