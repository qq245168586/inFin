import 'package:tv_core/src/common/text_normalization.dart';
import 'package:tv_core/src/course/model/course_script.dart';

class EffectivePodScreen {
  final int displayScreenIndex;
  final PodScreen? rule;
  final VideoGroupScreen? sourceScreen;
  final List<VideoCard> videoCards;
  final bool waterfallLayout;

  EffectivePodScreen({
    this.displayScreenIndex = 0,
    this.rule,
    this.sourceScreen,
    this.waterfallLayout = false,
  }) : videoCards = filterPlayableCards(sourceScreen?.videoCards);

  /// Identity OR display text OR media makes a card playable, not all three.
  static List<VideoCard> filterPlayableCards(List<VideoCard?>? sourceCards) => [
    for (final card in sourceCards ?? <VideoCard?>[])
      if (card != null &&
          (_hasText(card.actionId) ||
              _hasText(card.actionName) ||
              _hasText(card.mediaUrl)))
        card,
  ];

  static bool _hasText(String? value) =>
      value != null && trimLegacyWhitespace(value).isNotEmpty;
}
