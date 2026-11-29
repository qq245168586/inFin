import 'dart:math' as math;
import 'package:tv_core/tv_core.dart';

/// Actual Activity materialization and duration rules, not TimelinePlanner.
class CourseRules {
  final CourseScript course;
  const CourseRules(this.course);

  VideoGroup? group(Pod pod) {
    for (final g in course.videoGroups ?? <VideoGroup>[]) {
      if (g != null && pod.videoGroupId != null && g.id == pod.videoGroupId) {
        return g;
      }
    }
    return null;
  }

  EffectivePodScreen? screen(Pod pod, int logical) {
    final g = group(pod);
    if (g == null || g.screens == null || g.screens!.isEmpty) {
      return null;
    }
    PodScreen? rule;
    VideoGroupScreen? source;
    if (g.screenCount <= 1) {
      rule =
          (pod.screens == null || pod.screens!.isEmpty)
              ? null
              : pod.screens!.first;
      source = g.screens!.first;
    } else {
      for (final s in pod.screens ?? <PodScreen>[]) {
        if (s?.screenIndex == logical) {
          rule = s;
          break;
        }
      }
      for (final s in g.screens!) {
        if (s?.screenIndex == logical) {
          source = s;
          break;
        }
      }
    }
    return rule == null || source == null
        ? null
        : EffectivePodScreen(
          displayScreenIndex: logical,
          rule: rule,
          sourceScreen: source,
          waterfallLayout: g.screenCount <= 1,
        );
  }

  EffectivePodScreen? progressScreen(Pod pod) {
    final g = group(pod);
    if (g == null) {
      return null;
    }
    if (g.screenCount <= 1) {
      return screen(pod, 1);
    }
    EffectivePodScreen? best;
    var bestCount = -1;
    // Ties deliberately retain the first logical screen, not longest duration.
    for (
      var i = 1;
      i <= math.max(g.screenCount, ScreenMapping.logicalToPhysical.length);
      i++
    ) {
      final candidate = screen(pod, i);
      if (candidate == null) {
        continue;
      }
      final count = workSegments(pod, candidate);
      if (count > bestCount) {
        best = candidate;
        bestCount = count;
      }
    }
    return best;
  }

  int workSegments(Pod pod, EffectivePodScreen s) {
    if (s.videoCards.isEmpty) {
      return 0;
    }
    final positive =
        (s.rule!.setConfigs ?? <PodSetConfig>[])
            .where((c) => c != null && c.workSeconds > 0)
            .length;
    final rounds = math.max(s.rule!.loopCount, 1);
    if (isSwitch(pod) &&
        s.videoCards.length >= TimelinePolicy.switchPairCardCount) {
      return rounds * positive * TimelinePolicy.switchPairCardCount;
    }
    return rounds * positive * (s.waterfallLayout ? s.videoCards.length : 1);
  }

  static bool isSwitch(Pod p) =>
      p.stationFlow == StationFlow.valueSwitch.wireValue;
  static List<PodSetConfig> sets(EffectivePodScreen s) =>
      s.rule!.setConfigs == null || s.rule!.setConfigs!.isEmpty
          ? [const PodSetConfig()]
          : s.rule!.setConfigs!.cast<PodSetConfig>();

  int duration(Pod pod, EffectivePodScreen? s) {
    if (s == null || s.videoCards.isEmpty) {
      return 0;
    }
    final configs = sets(s);
    final loops = math.max(s.rule!.loopCount, 1);
    final rest = math.max(s.rule!.stationRestSeconds, 0);
    final switching = !s.waterfallLayout && isSwitch(pod);
    if (switching && SwitchPodSequence.getPairCount(s.videoCards.length) <= 0) {
      return 0;
    }
    var perRound = 0;
    for (var i = 0; i < configs.length; i++) {
      perRound +=
          math.max(configs[i].workSeconds, 0) *
          (switching ? TimelinePolicy.switchPairCardCount : 1);
      if (switching) {
        perRound += rest;
      }
      if (i < configs.length - 1) {
        perRound += math.max(configs[i].restSeconds, 0);
      }
    }
    final count = loops * (s.waterfallLayout ? s.videoCards.length : 1);
    return perRound * count + math.max(count - 1, 0) * rest;
  }

  int ending(Pod p) =>
      course.metadata == null
          ? 0
          : p.resolveEndingSeconds(course.metadata!.defaultHydrateSeconds);
}
