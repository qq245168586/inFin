import 'dart:math' as math;
import 'package:tv_contracts/tv_contracts.dart';

abstract final class SwitchPodSequence {
  /// An unmatched final card is not a pair; negative counts behave as empty.
  static int getPairCount(int cardCount) =>
      math.max(cardCount, 0) ~/ TimelinePolicy.switchPairCardCount;
  static int getPairIndexForRound(int roundIndex, int pairCount) =>
      pairCount <= 0 ? -1 : math.max(roundIndex, 0) % pairCount;
}
