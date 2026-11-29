package com.infini.tv;

import com.infini.tv.model.CourseScript;
import java.util.List;
import java.util.ArrayList;

class EffectivePodScreen {
  final int displayScreenIndex;
  final CourseScript.PodScreen rule;
  final CourseScript.VideoGroupScreen sourceScreen;
  final List<CourseScript.VideoCard> videoCards;
  final boolean waterfallLayout;

  EffectivePodScreen(
      int displayScreenIndex,
      CourseScript.PodScreen rule,
      CourseScript.VideoGroupScreen sourceScreen,
      boolean waterfallLayout) {
    this.displayScreenIndex = displayScreenIndex;
    this.rule = rule;
    this.sourceScreen = sourceScreen;
    this.waterfallLayout = waterfallLayout;
    this.videoCards = filterPlayableCards(sourceScreen == null ? null : sourceScreen.videoCards);
  }

  private List<CourseScript.VideoCard> filterPlayableCards(List<CourseScript.VideoCard> sourceCards) {
    List<CourseScript.VideoCard> cards = new ArrayList<>();
    if (sourceCards == null) {
      return cards;
    }

    for (CourseScript.VideoCard card : sourceCards) {
      if (card == null) {
        continue;
      }
      if (hasText(card.actionId) || hasText(card.actionName) || hasText(card.mediaUrl)) {
        cards.add(card);
      }
    }
    return cards;
  }

  private boolean hasText(String value) {
    return value != null && !value.trim().isEmpty();
  }
}
