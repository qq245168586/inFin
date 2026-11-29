import 'dart:math' as math;
import 'dart:typed_data';
import 'package:tv_contracts/tv_contracts.dart';

abstract final class TrainingLayoutCalculator {
  // Preserve Java's single-precision arithmetic before Math.round(float).
  static double _float32(num value) =>
      (Float32List(1)..[0] = value.toDouble())[0];
  static int _round(double value) => (value + 0.5).floor();
  static int _aspectHeight(int width) => _round(
    _float32(
      _float32(_float32(width) * TrainingLayoutPolicy.videoAspectHeight) /
          TrainingLayoutPolicy.videoAspectWidth,
    ),
  );

  static int calculateWideRowHeight(
    int contentWidth,
    int minimumWidth,
    int minimumHeight,
  ) => math.max(
    _aspectHeight(math.max(contentWidth, minimumWidth)),
    minimumHeight,
  );
  static int calculateGridRowHeight(
    int contentWidth,
    int columnGap,
    int minimumColumnWidth,
    int minimumPreviewWidth,
    int minimumHeight,
  ) {
    final columnWidth = math.max(
      (contentWidth - columnGap) ~/ TrainingLayoutPolicy.doubleColumnCount,
      minimumColumnWidth,
    );
    return math.max(
      _aspectHeight(math.max(columnWidth, minimumPreviewWidth)),
      minimumHeight,
    );
  }

  /// Fits explicit rows to pixel dimensions; legacy card/column inputs do not
  /// override the supplied row count. The result floor can exceed the viewport.
  static int calculateFitRowHeight(
    int cardCount,
    int columns,
    int rowCount,
    int rowGap,
    int viewportHeight,
    int extraChromeHeight,
    int minimumAvailableHeight,
    int minimumFitHeight,
    int aspectHeight,
    int minimumResultHeight,
  ) {
    final verticalChrome =
        extraChromeHeight + math.max(rowCount - 1, 0) * rowGap;
    final availableHeight = math.max(
      viewportHeight - verticalChrome,
      minimumAvailableHeight,
    );
    final fitHeight = math.max(
      availableHeight ~/ math.max(rowCount, 1),
      minimumFitHeight,
    );
    return math.max(math.min(aspectHeight, fitHeight), minimumResultHeight);
  }

  static int calculateRowGap(
    int rowCount,
    int compactGap,
    int mediumGap,
    int regularGap,
  ) {
    if (rowCount >= TrainingLayoutPolicy.compactRowThreshold) {
      return compactGap;
    }
    if (rowCount >= TrainingLayoutPolicy.mediumRowThreshold) {
      return mediumGap;
    }
    return regularGap;
  }

  /// Preserves legacy absent-layout columns and fills missing explicit rows
  /// with one column, including a possibly partially occupied final row.
  static List<int> normalizeRowLayouts(List<int>? rowLayouts, int cardCount) {
    final rows = <int>[];
    if (cardCount <= 0) {
      return rows;
    }
    if (rowLayouts == null || rowLayouts.isEmpty) {
      final columns =
          cardCount == 1 ||
                  cardCount == TrainingLayoutPolicy.legacySingleColumnCardCount
              ? 1
              : TrainingLayoutPolicy.doubleColumnCount;
      for (var consumed = 0; consumed < cardCount; consumed += columns) {
        rows.add(columns);
      }
      return rows;
    }
    var consumed = 0;
    for (var row = 0; consumed < cardCount; row++) {
      final columns =
          row < rowLayouts.length &&
                  rowLayouts[row] == TrainingLayoutPolicy.doubleColumnCount
              ? TrainingLayoutPolicy.doubleColumnCount
              : 1;
      rows.add(columns);
      consumed += columns;
    }
    return rows;
  }

  /// Scales pixel heights proportionally, then removes rounding overflow from
  /// the last row backwards. Minimum floors may leave unavoidable overflow.
  static List<int> calculateRowHeights(
    List<int>? rowLayouts,
    int rowGap,
    int viewportHeight,
    int wideRowHeight,
    int gridRowHeight,
    int viewportPadding,
    int minimumAvailableHeight,
    int minimumScaledHeight,
    int minimumOverflowHeight,
  ) {
    if (rowLayouts == null || rowLayouts.isEmpty) {
      return [];
    }
    final heights =
        rowLayouts
            .map((columns) => columns == 1 ? wideRowHeight : gridRowHeight)
            .toList();
    final desired = heights.fold<int>(0, (sum, height) => sum + height);
    final available = math.max(
      viewportHeight -
          viewportPadding -
          math.max(rowLayouts.length - 1, 0) * rowGap,
      minimumAvailableHeight,
    );
    if (desired <= available || desired <= 0) {
      return heights;
    }
    final scale = _float32(_float32(available) / _float32(desired));
    var used = 0;
    for (var index = 0; index < heights.length; index++) {
      heights[index] = math.max(
        _round(_float32(_float32(heights[index]) * scale)),
        minimumScaledHeight,
      );
      used += heights[index];
    }
    var overflow = used - available;
    for (var index = heights.length - 1; overflow > 0 && index >= 0; index--) {
      final current = heights[index];
      final next = math.max(current - overflow, minimumOverflowHeight);
      overflow -= current - next;
      heights[index] = next;
    }
    return heights;
  }
}
