import 'package:test/test.dart';
import 'package:tv_core/src/playback/layout/training_layout_calculator.dart';

void main() {
  test(
    'LEG-LAYOUT-001 normalizeRowLayouts_usesLegacySingleColumnForThreeCards',
    () {
      expect(TrainingLayoutCalculator.normalizeRowLayouts([], 3), [1, 1, 1]);
    },
  );
  test(
    'LEG-LAYOUT-002 normalizeRowLayouts_respectsProvidedSingleAndDoubleRowsUntilCardsConsumed',
    () {
      expect(TrainingLayoutCalculator.normalizeRowLayouts([2, 0, 2], 5), [
        2,
        1,
        2,
      ]);
    },
  );
  test(
    'LEG-LAYOUT-003 calculateVideoRowHeights_preservesSixteenByNineForWideAndGridRows',
    () {
      expect(
        TrainingLayoutCalculator.calculateWideRowHeight(320, 260, 146),
        180,
      );
      expect(
        TrainingLayoutCalculator.calculateGridRowHeight(760, 20, 180, 160, 90),
        208,
      );
    },
  );
  test('LEG-LAYOUT-004 calculateRowHeights_scalesMixedRowsToFitViewport', () {
    expect(
      TrainingLayoutCalculator.calculateRowHeights(
        [1, 2, 1],
        10,
        500,
        300,
        180,
        40,
        100,
        80,
        72,
      ),
      [169, 102, 169],
    );
  });
  test('LEG-LAYOUT-005 calculateRowGap_compactsDenseLayouts', () {
    expect(TrainingLayoutCalculator.calculateRowGap(5, 6, 8, 12), 6);
    expect(TrainingLayoutCalculator.calculateRowGap(3, 6, 8, 12), 8);
    expect(TrainingLayoutCalculator.calculateRowGap(2, 6, 8, 12), 12);
  });
  test('G1_LAYOUT_001_emptyAndLegacyOddCardFallbacks', () {
    expect(TrainingLayoutCalculator.normalizeRowLayouts(null, 0), isEmpty);
    expect(TrainingLayoutCalculator.normalizeRowLayouts(null, 1), [1]);
    expect(TrainingLayoutCalculator.normalizeRowLayouts(null, 5), [2, 2, 2]);
    expect(TrainingLayoutCalculator.normalizeRowLayouts([2], 4), [2, 1, 1]);
  });
  test('G1_LAYOUT_002_fitHeightUsesExplicitViewportAndMinimumInputs', () {
    expect(
      TrainingLayoutCalculator.calculateFitRowHeight(
        4,
        2,
        2,
        10,
        200,
        20,
        40,
        10,
        50,
        5,
      ),
      50,
    );
    expect(
      TrainingLayoutCalculator.calculateFitRowHeight(
        0,
        1,
        0,
        10,
        -10,
        20,
        40,
        10,
        80,
        5,
      ),
      40,
    );
    expect(TrainingLayoutCalculator.calculateWideRowHeight(0, 16, 50), 50);
    expect(
      TrainingLayoutCalculator.calculateGridRowHeight(0, 0, 16, 16, 50),
      50,
    );
  });
  test('G1_LAYOUT_003_emptyNaturalAndOverflowRowsRetainLegacyFloors', () {
    expect(
      TrainingLayoutCalculator.calculateRowHeights(
        null,
        0,
        10,
        10,
        10,
        0,
        0,
        0,
        0,
      ),
      isEmpty,
    );
    expect(
      TrainingLayoutCalculator.calculateRowHeights(
        [],
        0,
        10,
        10,
        10,
        0,
        0,
        0,
        0,
      ),
      isEmpty,
    );
    expect(
      TrainingLayoutCalculator.calculateRowHeights(
        [1, 2],
        0,
        100,
        20,
        10,
        0,
        0,
        0,
        0,
      ),
      [20, 10],
    );
    expect(
      TrainingLayoutCalculator.calculateRowHeights([1], 0, 0, 0, 0, 0, 0, 0, 0),
      [0],
    );
    expect(
      TrainingLayoutCalculator.calculateRowHeights(
        [2, 2],
        10,
        10,
        100,
        50,
        0,
        0,
        20,
        10,
      ),
      [10, 10],
    );
  });
}
