import '../resources/playback_text.dart';
import 'dart:math' as math;
import 'package:tv_core/tv_core.dart' hide PlaybackPolicy;
import 'model.dart';

/// Pixel-independent rows and visible waterfall windows. Native owns dimensions.
class PlaybackLayouts {
  final bool informationOnly;
  final int windowSize;
  const PlaybackLayouts({
    required this.informationOnly,
    required this.windowSize,
  });

  PlaybackView cards(
    List<VideoCard> cards, {
    required String label,
    List<int>? rows,
    bool waterfall = false,
    int active = -1,
    bool work = false,
    TransitionCue? cue,
    String secondaryText = '',
    int completedDots = 0,
    int totalDots = 0,
    bool fullScreen = false,
    String stageLabel = PlaybackText.remaining,
  }) {
    final normalized =
        waterfall
            ? <int>[]
            : TrainingLayoutCalculator.normalizeRowLayouts(rows, cards.length);
    final start =
        waterfall
            ? math.min(
              math.max(active - 1, 0),
              math.max(cards.length - windowSize, 0),
            )
            : 0;
    final tiles = <PlaybackTile>[];
    if (!informationOnly) {
      var index = 0;
      if (waterfall) {
        for (
          var i = start;
          i < math.min(start + windowSize, cards.length);
          i++
        ) {
          tiles.add(_tile(cards[i], i, i - start + 1, 1));
        }
      } else {
        for (var r = 0; r < normalized.length; r++) {
          for (var c = 1; c <= normalized[r] && index < cards.length; c++) {
            tiles.add(_tile(cards[index], index, r + 1, c));
            index++;
          }
        }
      }
    }
    return PlaybackView(
      layout:
          informationOnly
              ? PlaybackLayout.information
              : waterfall
              ? PlaybackLayout.waterfall
              : PlaybackLayout.grid,
      label: label,
      stageLabel: stageLabel,
      secondaryText: secondaryText,
      cue: cue,
      work: work,
      fullScreen: fullScreen,
      completedDots: completedDots,
      totalDots: totalDots,
      activeTileIndex: active,
      waterfallWindowStart: start,
      tiles: tiles,
      rowLayouts:
          informationOnly
              ? []
              : waterfall
              ? List.filled(tiles.length, 1)
              : normalized,
    );
  }

  PlaybackView screen(
    EffectivePodScreen? s, {
    required String label,
    TransitionCue? cue,
    int active = -1,
  }) => cards(
    s?.videoCards ?? [],
    label: label,
    cue: cue,
    active: active,
    waterfall: s?.waterfallLayout ?? false,
    rows: s?.sourceScreen?.rowLayouts,
  );

  PlaybackView waterfall(WaterfallSection? section, int active, String label) {
    final items = section?.items ?? <WaterfallItem>[];
    final view = cards(
      [
        for (final i in items)
          VideoCard(
            actionId: i.actionId,
            actionName: i.actionName,
            mediaUrl: i.mediaUrl,
          ),
      ],
      label: label,
      waterfall: true,
      active: active,
      stageLabel: label,
    );
    return view.copyWith(
      tiles: [
        for (final t in view.tiles)
          PlaybackTile(
            actionId: t.actionId,
            actionName: t.actionName,
            mediaIdentity: t.mediaIdentity,
            stationLabel: t.stationLabel,
            reps: t.reps,
            row: t.row,
            column: t.column,
            sourceIndex: t.sourceIndex,
            cueText: items[t.sourceIndex].cue ?? '',
          ),
      ],
    );
  }

  List<CoursePlanSectionLayout> coursePlan(Plan? plan) => [
    for (var i = 0; i < (plan?.sections?.length ?? 0); i++)
      CoursePlanSectionLayout(
        title: plan!.sections![i].title ?? '',
        items: [
          for (final item in plan.sections![i].items ?? <PlanItem>[])
            item.text ?? '',
        ],
        row:
            informationOnly
                ? i ~/ TrainingLayoutPolicy.doubleColumnCount + 1
                : i + 1,
        column:
            informationOnly
                ? i % TrainingLayoutPolicy.doubleColumnCount + 1
                : 1,
      ),
  ];
}

PlaybackTile _tile(VideoCard c, int index, int row, int column) => PlaybackTile(
  actionId: c.actionId ?? '',
  actionName: c.actionName ?? '',
  mediaIdentity: c.mediaUrl ?? '',
  stationLabel:
      c.stationNumber == null || trimLegacyWhitespace(c.stationNumber!).isEmpty
          ? '${index + 1}'
          : c.stationNumber!,
  reps: c.target,
  row: row,
  column: column,
  sourceIndex: index,
);
