import 'dart:math' as math;
import 'package:tv_contracts/tv_contracts.dart';
import 'package:tv_core/src/course/model/course_script.dart';
import 'package:tv_core/src/course/screen/effective_pod_screen.dart';
import 'package:tv_core/src/timeline/switch_pod_sequence.dart';

/// Uses native Dart integer arithmetic, not Java int32 wrapping. The future
/// runtime must validate duration bounds before accepting external course data.
abstract final class TrainingProgressCalculator {
  static List<WorkSegment> buildHorizontalWorkTimeline(CourseScript? course) =>
      [
        for (final timing in buildHorizontalWorkTimings(course))
          WorkSegment(
            startOffsetSeconds: timing.workStartSeconds,
            durationSeconds: timing.durationSeconds,
            markerAfter: timing.markerAfter,
          ),
      ];

  /// Real offsets include rests and endings; work offsets exclude both.
  static List<WorkTiming> buildHorizontalWorkTimings(CourseScript? course) {
    final timings = <WorkTiming>[];
    var realOffset = 0;
    var workOffset = 0;
    for (final pod in course?.pods ?? <Pod?>[]) {
      final screen = _materializeProgressPodScreen(course, pod);
      final firstIndex = timings.length;
      workOffset = _addWorkTimings(
        timings,
        pod,
        screen,
        realOffset,
        workOffset,
      );
      final endingDuration = _endingDuration(course, pod);
      if (endingDuration > 0 && timings.length > firstIndex) {
        timings.last.markerAfter = true;
      }
      realOffset += _podDuration(pod, screen) + endingDuration;
    }
    return timings;
  }

  static int getWorkTotalSeconds(List<WorkSegment?>? segments) {
    var total = 0;
    for (final segment in segments ?? <WorkSegment?>[]) {
      if (segment != null) {
        total += math.max(segment.durationSeconds, 0);
      }
    }
    return total;
  }

  /// Training excludes warmup/cooldown and includes explicit pod endings.
  static int getTrainingTotalSeconds(CourseScript? course) {
    var total = 0;
    for (final pod in course?.pods ?? <Pod?>[]) {
      total += _podDuration(pod, _materializeProgressPodScreen(course, pod));
      total += _endingDuration(course, pod);
    }
    return total;
  }

  /// Formal training includes between-set/station rests, but excludes endings.
  static int getFormalTrainingTotalSeconds(CourseScript? course) {
    var total = 0;
    for (final pod in course?.pods ?? <Pod?>[]) {
      total += _podDuration(pod, _materializeProgressPodScreen(course, pod));
    }
    return total;
  }

  static int resolveFormalTrainingElapsedSeconds(
    CourseScript? course,
    int elapsedSeconds,
  ) {
    final elapsed = math.max(elapsedSeconds, 0);
    var realOffset = 0;
    var formalElapsed = 0;
    for (final pod in course?.pods ?? <Pod?>[]) {
      final duration = _podDuration(
        pod,
        _materializeProgressPodScreen(course, pod),
      );
      final podEnd = realOffset + duration;
      if (elapsed < podEnd) {
        return formalElapsed + math.max(elapsed - realOffset, 0);
      }
      formalElapsed += duration;
      realOffset = podEnd;
      final endingEnd = realOffset + _endingDuration(course, pod);
      if (elapsed < endingEnd) {
        return formalElapsed;
      }
      realOffset = endingEnd;
    }
    return formalElapsed;
  }

  static int resolveHorizontalWorkElapsedSeconds(
    CourseScript? course,
    int elapsedSeconds,
  ) {
    final elapsed = math.max(elapsedSeconds, 0);
    var workElapsed = 0;
    for (final timing in buildHorizontalWorkTimings(course)) {
      if (elapsed < timing.realStartSeconds) {
        return workElapsed;
      }
      final end = timing.realStartSeconds + timing.durationSeconds;
      if (elapsed < end) {
        return timing.workStartSeconds +
            math.max(elapsed - timing.realStartSeconds, 0);
      }
      workElapsed = timing.workStartSeconds + timing.durationSeconds;
    }
    return workElapsed;
  }

  static int _addWorkTimings(
    List<WorkTiming> timings,
    Pod? pod,
    ProgressPodScreen? screen,
    int realOffset,
    int workOffset,
  ) {
    final sets = screen?.rule.setConfigs;
    if (pod == null ||
        screen == null ||
        sets == null ||
        sets.isEmpty ||
        screen.videoCards.isEmpty) {
      return workOffset;
    }
    var screenOffset = 0;
    final loops = math.max(screen.rule.loopCount, 1);
    final switchPair =
        _isSwitch(pod) &&
        screen.videoCards.length >= TimelinePolicy.switchPairCardCount;
    final rounds =
        switchPair || !screen.waterfallLayout
            ? loops
            : loops * screen.videoCards.length;
    for (var round = 0; round < rounds; round++) {
      for (var setIndex = 0; setIndex < sets.length; setIndex++) {
        final set = sets[setIndex];
        final work = math.max(set?.workSeconds ?? 0, 0);
        if (work > 0) {
          timings.add(
            WorkTiming(
              realStartSeconds: realOffset + screenOffset,
              workStartSeconds: workOffset,
              durationSeconds: work,
            ),
          );
          workOffset += work;
        }
        screenOffset += work;
        if (switchPair) {
          screenOffset += math.max(screen.rule.stationRestSeconds, 0);
          if (work > 0) {
            timings.add(
              WorkTiming(
                realStartSeconds: realOffset + screenOffset,
                workStartSeconds: workOffset,
                durationSeconds: work,
              ),
            );
            workOffset += work;
          }
          screenOffset += work;
        }
        if (setIndex < sets.length - 1 && set != null && set.restSeconds > 0) {
          screenOffset += set.restSeconds;
        }
      }
      if (round < rounds - 1 && screen.rule.stationRestSeconds > 0) {
        screenOffset += screen.rule.stationRestSeconds;
      }
    }
    return workOffset;
  }

  // Intentionally separate from timing generation: legacy single-screen SWITCH
  // duration follows waterfall rules, while its work timings follow pair rules.
  static int _podDuration(Pod? pod, ProgressPodScreen? screen) {
    if (screen == null || screen.videoCards.isEmpty) {
      return 0;
    }
    final rawSets = screen.rule.setConfigs;
    final sets =
        rawSets != null && rawSets.isNotEmpty
            ? rawSets
            : const [PodSetConfig()];
    final loops = math.max(screen.rule.loopCount, 1);
    final stationRest = math.max(screen.rule.stationRestSeconds, 0);
    final switchPair = !screen.waterfallLayout && _isSwitch(pod);
    if (switchPair &&
        SwitchPodSequence.getPairCount(screen.videoCards.length) <= 0) {
      return 0;
    }
    final rounds =
        screen.waterfallLayout ? screen.videoCards.length * loops : loops;
    var duration = 0;
    for (var round = 0; round < rounds; round++) {
      for (var index = 0; index < sets.length; index++) {
        final set = sets[index]!;
        duration +=
            math.max(set.workSeconds, 0) *
            (switchPair ? TimelinePolicy.switchPairCardCount : 1);
        if (switchPair) {
          duration += stationRest;
        }
        if (index < sets.length - 1) {
          duration += math.max(set.restSeconds, 0);
        }
      }
      if (round < rounds - 1) {
        duration += stationRest;
      }
    }
    return duration;
  }

  static int _endingDuration(CourseScript? course, Pod? pod) {
    if (course?.metadata == null || pod == null) {
      return 0;
    }
    return pod.resolveEndingSeconds(course!.metadata!.defaultHydrateSeconds);
  }

  static VideoGroup? _findGroup(CourseScript? course, String? id) {
    if (id == null) {
      return null;
    }
    for (final group in course?.videoGroups ?? <VideoGroup?>[]) {
      if (group != null && group.id == id) {
        return group;
      }
    }
    return null;
  }

  static PodScreen? _findRule(Pod? pod, int index) {
    for (final rule in pod?.screens ?? <PodScreen?>[]) {
      if (rule != null && rule.screenIndex == index) {
        return rule;
      }
    }
    return null;
  }

  static VideoGroupScreen? _findScreen(VideoGroup group, int index) {
    for (final screen in group.screens ?? <VideoGroupScreen?>[]) {
      if (screen != null && screen.screenIndex == index) {
        return screen;
      }
    }
    return null;
  }

  /// Characterization: most positive work segments wins, NOT longest duration.
  /// A tie keeps the first screen. Do not reuse this as runtime authority.
  static ProgressPodScreen? _materializeProgressPodScreen(
    CourseScript? course,
    Pod? pod,
  ) {
    final group = _findGroup(course, pod?.videoGroupId);
    if (group == null) {
      return null;
    }
    if (group.screenCount <= 1) {
      final screens = group.screens;
      final rules = pod?.screens;
      if (screens == null ||
          screens.isEmpty ||
          rules == null ||
          rules.isEmpty) {
        return null;
      }
      final rule = rules.first;
      final source = screens.first;
      if (rule == null || source == null) {
        return null;
      }
      return ProgressPodScreen(
        rule: rule,
        sourceScreen: source,
        waterfallLayout: true,
      );
    }
    ProgressPodScreen? best;
    var bestCount = -1;
    for (
      var index = 1;
      index <=
          math.max(group.screenCount, ScreenMapping.logicalToPhysical.length);
      index++
    ) {
      final rule = _findRule(pod, index);
      final source = _findScreen(group, index);
      if (rule == null || source == null) {
        continue;
      }
      final candidate = ProgressPodScreen(
        rule: rule,
        sourceScreen: source,
        waterfallLayout: false,
      );
      final count = _countWorkSegments(pod, candidate);
      if (count > bestCount) {
        best = candidate;
        bestCount = count;
      }
    }
    return best;
  }

  static int _countWorkSegments(Pod? pod, ProgressPodScreen screen) {
    final sets = screen.rule.setConfigs;
    if (pod == null ||
        sets == null ||
        sets.isEmpty ||
        screen.videoCards.isEmpty) {
      return 0;
    }
    final positive =
        sets.where((set) => set != null && set.workSeconds > 0).length;
    if (positive == 0) {
      return 0;
    }
    final loops = math.max(screen.rule.loopCount, 1);
    if (_isSwitch(pod) &&
        screen.videoCards.length >= TimelinePolicy.switchPairCardCount) {
      return loops * positive * TimelinePolicy.switchPairCardCount;
    }
    return loops * positive;
  }

  static bool _isSwitch(Pod? pod) =>
      pod?.stationFlow == StationFlow.valueSwitch.wireValue;
}

class ProgressPodScreen {
  final PodScreen rule;
  final List<VideoCard> videoCards;
  final bool waterfallLayout;
  ProgressPodScreen({
    required this.rule,
    VideoGroupScreen? sourceScreen,
    this.waterfallLayout = false,
  }) : videoCards = EffectivePodScreen.filterPlayableCards(
         sourceScreen?.videoCards,
       );
}

class WorkSegment {
  final int startOffsetSeconds, durationSeconds;
  final bool markerAfter;
  WorkSegment({
    int startOffsetSeconds = 0,
    int durationSeconds = 0,
    this.markerAfter = false,
  }) : startOffsetSeconds = math.max(startOffsetSeconds, 0),
       durationSeconds = math.max(durationSeconds, 0);
}

class WorkTiming {
  final int realStartSeconds, workStartSeconds, durationSeconds;
  bool markerAfter;
  WorkTiming({
    int realStartSeconds = 0,
    int workStartSeconds = 0,
    int durationSeconds = 0,
    this.markerAfter = false,
  }) : realStartSeconds = math.max(realStartSeconds, 0),
       workStartSeconds = math.max(workStartSeconds, 0),
       durationSeconds = math.max(durationSeconds, 0);
}
