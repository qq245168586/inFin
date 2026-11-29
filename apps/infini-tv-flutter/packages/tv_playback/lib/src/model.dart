import 'package:tv_contracts/tv_contracts.dart' as contracts;

enum PlaybackPhase {
  readyWarmup,
  warmup,
  readyWorkout,
  work,
  rest,
  switchStation,
  moveStation,
  moveZone,
  hydrate,
  idle,
  readyCooldown,
  cooldown,
  finish,
  preview,
}

enum PlaybackLayout { grid, waterfall, information, message }

/// An opaque cache lookup key. This is NEVER a playable URL or resolved path.
class PlaybackTile {
  final String actionId, actionName, mediaIdentity, stationLabel, reps, cueText;
  final int row, column, sourceIndex;
  const PlaybackTile({
    required this.actionId,
    required this.actionName,
    required this.mediaIdentity,
    required this.stationLabel,
    required this.reps,
    required this.row,
    required this.column,
    required this.sourceIndex,
    this.cueText = '',
  });

  Map<String, Object?> toJson() => {
    contracts.PlanFields.actionId: actionId,
    contracts.PlanFields.actionName: actionName,
    contracts.PlanFields.mediaIdentity: mediaIdentity,
    contracts.PlanFields.stationLabel: stationLabel,
    contracts.PlanFields.reps: reps,
    contracts.PlanFields.cueText: cueText,
    contracts.PlanFields.row: row,
    contracts.PlanFields.column: column,
    contracts.PlanFields.sourceIndex: sourceIndex,
  };
  factory PlaybackTile.fromJson(Map<String, Object?> j) => PlaybackTile(
    actionId: j[contracts.PlanFields.actionId] as String,
    actionName: j[contracts.PlanFields.actionName] as String,
    mediaIdentity: j[contracts.PlanFields.mediaIdentity] as String,
    stationLabel: j[contracts.PlanFields.stationLabel] as String,
    reps: j[contracts.PlanFields.reps] as String,
    cueText: j[contracts.PlanFields.cueText] as String,
    row: j[contracts.PlanFields.row] as int,
    column: j[contracts.PlanFields.column] as int,
    sourceIndex: j[contracts.PlanFields.sourceIndex] as int,
  );
}

/// Immutable native-neutral rendering payload. Window tiles are already sliced;
/// sourceIndex and activeTileIndex refer to the full source sequence.
class PlaybackView {
  final PlaybackLayout layout;
  final List<PlaybackTile> tiles;
  final List<int> rowLayouts;
  final int activeTileIndex, waterfallWindowStart;
  final String label, stageLabel, secondaryText;
  final contracts.TransitionCue? cue;
  final bool fullScreen, work;
  final int completedDots, totalDots;
  PlaybackView({
    required this.layout,
    required this.label,
    this.stageLabel = '',
    this.secondaryText = '',
    this.cue,
    this.fullScreen = false,
    this.work = false,
    this.completedDots = 0,
    this.totalDots = 0,
    this.activeTileIndex = -1,
    this.waterfallWindowStart = 0,
    List<PlaybackTile> tiles = const [],
    List<int> rowLayouts = const [],
  }) : tiles = List.unmodifiable(tiles),
       rowLayouts = List.unmodifiable(rowLayouts);

  PlaybackView copyWith({
    String? label,
    String? stageLabel,
    String? secondaryText,
    bool? fullScreen,
    bool? work,
    PlaybackLayout? layout,
    List<PlaybackTile>? tiles,
    List<int>? rowLayouts,
    int? completedDots,
    int? totalDots,
  }) => PlaybackView(
    layout: layout ?? this.layout,
    label: label ?? this.label,
    stageLabel: stageLabel ?? this.stageLabel,
    secondaryText: secondaryText ?? this.secondaryText,
    cue: cue,
    fullScreen: fullScreen ?? this.fullScreen,
    work: work ?? this.work,
    completedDots: completedDots ?? this.completedDots,
    totalDots: totalDots ?? this.totalDots,
    activeTileIndex: activeTileIndex,
    waterfallWindowStart: waterfallWindowStart,
    tiles: tiles ?? this.tiles,
    rowLayouts: rowLayouts ?? this.rowLayouts,
  );

  Map<String, Object?> toJson() => {
    contracts.PlanFields.layout: layout.name,
    contracts.PlanFields.label: label,
    contracts.PlanFields.stageLabel: stageLabel,
    contracts.PlanFields.secondaryText: secondaryText,
    contracts.PlanFields.cue: cue?.wireValue,
    contracts.PlanFields.fullScreen: fullScreen,
    contracts.PlanFields.work: work,
    contracts.PlanFields.completedDots: completedDots,
    contracts.PlanFields.totalDots: totalDots,
    contracts.PlanFields.activeTileIndex: activeTileIndex,
    contracts.PlanFields.waterfallWindowStart: waterfallWindowStart,
    contracts.PlanFields.tiles: tiles.map((t) => t.toJson()).toList(),
    contracts.PlanFields.rowLayouts: rowLayouts,
  };
  factory PlaybackView.fromJson(Map<String, Object?> j) {
    final cue = j[contracts.PlanFields.cue] as String?;
    final parsedCue = contracts.TransitionCue.fromWire(cue);
    if (cue != null && parsedCue == null) {
      throw FormatException('Unknown cue');
    }
    return PlaybackView(
      layout: PlaybackLayout.values.byName(
        j[contracts.PlanFields.layout] as String,
      ),
      label: j[contracts.PlanFields.label] as String,
      stageLabel: j[contracts.PlanFields.stageLabel] as String,
      secondaryText: j[contracts.PlanFields.secondaryText] as String,
      cue: parsedCue,
      fullScreen: j[contracts.PlanFields.fullScreen] as bool,
      work: j[contracts.PlanFields.work] as bool,
      completedDots: j[contracts.PlanFields.completedDots] as int,
      totalDots: j[contracts.PlanFields.totalDots] as int,
      activeTileIndex: j[contracts.PlanFields.activeTileIndex] as int,
      waterfallWindowStart: j[contracts.PlanFields.waterfallWindowStart] as int,
      tiles:
          (j[contracts.PlanFields.tiles] as List)
              .map((v) => PlaybackTile.fromJson(_map(v)))
              .toList(),
      rowLayouts: (j[contracts.PlanFields.rowLayouts] as List).cast<int>(),
    );
  }
}

class PlaybackStage {
  final String id;
  final int startMs, durationMs;

  /// Countdown endpoint may exceed stage end after transition splitting/cutoff.
  final int countdownEndMs;
  final PlaybackPhase phase;
  final int podIndex, roundIndex, setIndex;
  final PlaybackView view;
  const PlaybackStage({
    required this.id,
    required this.startMs,
    required this.durationMs,
    required this.countdownEndMs,
    required this.phase,
    required this.view,
    this.podIndex = -1,
    this.roundIndex = -1,
    this.setIndex = -1,
  });
  int get endMs => startMs + durationMs;
  int get countdownDurationMs => countdownEndMs - startMs;
  String get label => view.label;
  contracts.TransitionCue? get cue => view.cue;
  List<PlaybackTile> get tiles => view.tiles;
  List<int> get rowLayouts => view.rowLayouts;
  bool get fullScreen => view.fullScreen;
  Map<String, Object?> toJson() => {
    contracts.PlanFields.id: id,
    contracts.PlanFields.startMs: startMs,
    contracts.PlanFields.durationMs: durationMs,
    contracts.PlanFields.countdownEndMs: countdownEndMs,
    contracts.PlanFields.phase: phase.name,
    contracts.PlanFields.podIndex: podIndex,
    contracts.PlanFields.roundIndex: roundIndex,
    contracts.PlanFields.setIndex: setIndex,
    contracts.PlanFields.view: view.toJson(),
  };
  factory PlaybackStage.fromJson(Map<String, Object?> j) => PlaybackStage(
    id: j[contracts.PlanFields.id] as String,
    startMs: j[contracts.PlanFields.startMs] as int,
    durationMs: j[contracts.PlanFields.durationMs] as int,
    countdownEndMs: j[contracts.PlanFields.countdownEndMs] as int,
    phase: PlaybackPhase.values.byName(j[contracts.PlanFields.phase] as String),
    podIndex: j[contracts.PlanFields.podIndex] as int,
    roundIndex: j[contracts.PlanFields.roundIndex] as int,
    setIndex: j[contracts.PlanFields.setIndex] as int,
    view: PlaybackView.fromJson(_map(j[contracts.PlanFields.view])),
  );
}

class CoursePlanSectionLayout {
  final String title;
  final List<String> items;
  final int row, column;
  CoursePlanSectionLayout({
    required this.title,
    required List<String> items,
    required this.row,
    required this.column,
  }) : items = List.unmodifiable(items);
  Map<String, Object?> toJson() => {
    contracts.PlanFields.title: title,
    contracts.PlanFields.items: items,
    contracts.PlanFields.row: row,
    contracts.PlanFields.column: column,
  };
  factory CoursePlanSectionLayout.fromJson(Map<String, Object?> j) =>
      CoursePlanSectionLayout(
        title: j[contracts.PlanFields.title] as String,
        items: (j[contracts.PlanFields.items] as List).cast<String>(),
        row: j[contracts.PlanFields.row] as int,
        column: j[contracts.PlanFields.column] as int,
      );
}

class PlaybackPlan {
  final int schemaVersion, physicalScreen, logicalScreen;
  final String courseId, courseName, courseVersion;
  final bool informationOnly;
  final int totalMs, trainingStartMs, trainingTotalMs;
  final List<PlaybackStage> stages;
  final PlaybackView preview;
  final int previewRemainingMs;
  final List<CoursePlanSectionLayout> coursePlan;
  final List<String> warnings;
  PlaybackPlan({
    required this.schemaVersion,
    required this.physicalScreen,
    required this.logicalScreen,
    required this.informationOnly,
    required this.courseId,
    required this.courseName,
    required this.courseVersion,
    required this.totalMs,
    required this.trainingStartMs,
    required this.trainingTotalMs,
    required List<PlaybackStage> stages,
    required this.preview,
    required this.previewRemainingMs,
    required List<CoursePlanSectionLayout> coursePlan,
    List<String> warnings = const [],
  }) : stages = List.unmodifiable(stages),
       coursePlan = List.unmodifiable(coursePlan),
       warnings = List.unmodifiable(warnings) {
    _validate();
  }

  void _validate() {
    if (schemaVersion != contracts.PlaybackPolicy.planSchemaVersion) {
      throw FormatException('Unsupported playback plan version');
    }
    final physicalIndex = contracts.ScreenMapping.logicalToPhysical.indexOf(
      physicalScreen,
    );
    final info = contracts.ScreenMapping.metadataOnly.contains(physicalScreen);
    if ((!info && physicalIndex < 0) ||
        informationOnly != info ||
        logicalScreen != (info ? 1 : physicalIndex + 1) ||
        totalMs < 0 ||
        trainingStartMs < 0 ||
        trainingTotalMs < 0 ||
        trainingStartMs + trainingTotalMs > totalMs ||
        stages.isEmpty) {
      throw FormatException('Invalid playback plan metadata');
    }
    var cursor = 0;
    final ids = <String>{};
    for (var i = 0; i < stages.length; i++) {
      final s = stages[i];
      final last = i == stages.length - 1;
      if (s.startMs != cursor ||
          !ids.add(s.id) ||
          s.countdownEndMs < s.startMs ||
          (last
              ? s.phase != PlaybackPhase.finish || s.durationMs != 0
              : s.durationMs <= 0 || s.phase == PlaybackPhase.finish)) {
        throw FormatException('Invalid stage interval');
      }
      cursor = s.endMs;
      _validateView(s.view);
    }
    _validateView(preview);
    if (cursor != totalMs) {
      throw FormatException('Plan total differs from stages');
    }
  }

  void _validateView(PlaybackView v) {
    if (informationOnly && v.tiles.isNotEmpty) {
      throw FormatException('Information screens cannot contain video tiles');
    }
    for (final tile in v.tiles) {
      if (tile.row < 1 ||
          tile.column < 1 ||
          tile.column > contracts.TrainingLayoutPolicy.doubleColumnCount ||
          tile.sourceIndex < 0) {
        throw FormatException('Invalid tile position');
      }
    }
  }

  Map<String, Object?> toJson() => {
    contracts.PlanFields.schemaVersion: schemaVersion,
    contracts.PlanFields.physicalScreen: physicalScreen,
    contracts.PlanFields.logicalScreen: logicalScreen,
    contracts.PlanFields.informationOnly: informationOnly,
    contracts.PlanFields.courseId: courseId,
    contracts.PlanFields.courseName: courseName,
    contracts.PlanFields.courseVersion: courseVersion,
    contracts.PlanFields.totalMs: totalMs,
    contracts.PlanFields.trainingStartMs: trainingStartMs,
    contracts.PlanFields.trainingTotalMs: trainingTotalMs,
    contracts.PlanFields.stages: stages.map((s) => s.toJson()).toList(),
    contracts.PlanFields.preview: preview.toJson(),
    contracts.PlanFields.previewRemainingMs: previewRemainingMs,
    contracts.PlanFields.coursePlan: coursePlan.map((s) => s.toJson()).toList(),
    contracts.PlanFields.warnings: warnings,
  };
  factory PlaybackPlan.fromJson(Map<String, Object?> j) => PlaybackPlan(
    schemaVersion: j[contracts.PlanFields.schemaVersion] as int,
    physicalScreen: j[contracts.PlanFields.physicalScreen] as int,
    logicalScreen: j[contracts.PlanFields.logicalScreen] as int,
    informationOnly: j[contracts.PlanFields.informationOnly] as bool,
    courseId: j[contracts.PlanFields.courseId] as String,
    courseName: j[contracts.PlanFields.courseName] as String,
    courseVersion: j[contracts.PlanFields.courseVersion] as String,
    totalMs: j[contracts.PlanFields.totalMs] as int,
    trainingStartMs: j[contracts.PlanFields.trainingStartMs] as int,
    trainingTotalMs: j[contracts.PlanFields.trainingTotalMs] as int,
    stages:
        (j[contracts.PlanFields.stages] as List)
            .map((s) => PlaybackStage.fromJson(_map(s)))
            .toList(),
    preview: PlaybackView.fromJson(_map(j[contracts.PlanFields.preview])),
    previewRemainingMs: j[contracts.PlanFields.previewRemainingMs] as int,
    coursePlan:
        (j[contracts.PlanFields.coursePlan] as List)
            .map((s) => CoursePlanSectionLayout.fromJson(_map(s)))
            .toList(),
    warnings: (j[contracts.PlanFields.warnings] as List).cast<String>(),
  );
}

Map<String, Object?> _map(Object? value) =>
    (value as Map).cast<String, Object?>();
