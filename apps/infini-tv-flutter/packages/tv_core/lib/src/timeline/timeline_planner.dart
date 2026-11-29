import 'dart:math' as math;
import 'package:tv_contracts/tv_contracts.dart';
import 'package:tv_core/src/course/model/course_script.dart';
import 'package:tv_core/resources/legacy_timeline_text.dart';
import 'package:tv_core/src/timeline/model/playback_step.dart';
import 'package:tv_core/src/timeline/switch_pod_sequence.dart';

/// Legacy helper parity only, not the actual playback evaluator or runtime.
class TimelinePlanner {
  /// Offsets/durations are seconds, including warmup/cooldown. Unlike progress,
  /// this legacy helper requires complete sections, rules and non-null cards.
  List<PlaybackStep> build(CourseScript courseScript) {
    final steps = <PlaybackStep>[];
    var offset = 0;
    for (final item in courseScript.warmup!.items!) {
      steps.add(
        PlaybackStep(
          stage: TimelineStage.valueWarmupWaterfall.wireValue,
          label: courseScript.warmup!.title,
          startOffsetSeconds: offset,
          durationSeconds: item.seconds,
          stationNumber: '',
          actionName: item.actionName,
          overlayText: item.cue,
        ),
      );
      offset += item.seconds;
    }
    for (final nullablePod in courseScript.pods!) {
      final pod = nullablePod!;
      final group = _findGroup(courseScript, pod.videoGroupId);
      var podDuration = 0;
      for (final screen in _materializeScreens(pod, group)) {
        podDuration = math.max(
          podDuration,
          _buildScreenSteps(steps, pod, screen, offset),
        );
      }
      final hydrate = pod.ending == PodEnding.valueHydrate.wireValue;
      final moveZone = pod.ending == PodEnding.valueMoveZone.wireValue;
      final endingSeconds =
          hydrate || moveZone
              ? pod.resolveEndingSeconds(
                courseScript.metadata!.defaultHydrateSeconds,
              )
              : 0;
      steps.add(
        PlaybackStep(
          stage:
              (hydrate
                      ? TimelineStage.valuePodHydrate
                      : moveZone
                      ? TimelineStage.valuePodMoveZone
                      : TimelineStage.valuePodFinish)
                  .wireValue,
          label:
              '${pod.name}${hydrate
                  ? LegacyTimelineText.breakSuffix
                  : moveZone
                  ? LegacyTimelineText.moveZoneSuffix
                  : LegacyTimelineText.finishSuffix}',
          startOffsetSeconds: offset + podDuration,
          durationSeconds: endingSeconds,
          stationNumber: '',
          actionName: '',
          overlayText:
              (hydrate
                      ? TransitionCue.valueBreak
                      : moveZone
                      ? TransitionCue.valueMoveZone
                      : TransitionCue.valueCongratulate)
                  .wireValue,
        ),
      );
      offset += podDuration + endingSeconds;
    }
    for (final item in courseScript.cooldown!.items!) {
      steps.add(
        PlaybackStep(
          stage: TimelineStage.valueCooldownWaterfall.wireValue,
          label: courseScript.cooldown!.title,
          startOffsetSeconds: offset,
          durationSeconds: item.seconds,
          stationNumber: '',
          actionName: item.actionName,
          overlayText: item.cue,
        ),
      );
      offset += item.seconds;
    }
    // Java List.sort is stable; Dart List.sort does not promise stable ties.
    final indexed = steps.indexed.toList();
    indexed.sort((a, b) {
      var order = a.$2.startOffsetSeconds.compareTo(b.$2.startOffsetSeconds);
      if (order == 0) {
        order = a.$2.screenIndex.compareTo(b.$2.screenIndex);
      }
      return order == 0 ? a.$1.compareTo(b.$1) : order;
    });
    return indexed.map((entry) => entry.$2).toList();
  }

  int _buildScreenSteps(
    List<PlaybackStep> steps,
    Pod pod,
    _PlannerScreen screen,
    int courseOffset,
  ) {
    if (pod.stationFlow == StationFlow.valueSwitch.wireValue &&
        screen.videoCards.length >= TimelinePolicy.switchPairCardCount) {
      return _buildSwitchScreenSteps(steps, pod, screen, courseOffset);
    }
    final actions = <VideoCard?>[
      for (var loop = 0; loop < math.max(screen.rule.loopCount, 1); loop++)
        ...screen.videoCards,
    ];
    var offset = 0;
    for (var action = 0; action < actions.length; action++) {
      final current = actions[action]!;
      final next = action + 1 < actions.length ? actions[action + 1] : null;
      // Java never reads set configs when the action sequence is empty.
      final sets = screen.rule.setConfigs!;
      for (var index = 0; index < sets.length; index++) {
        final set = sets[index]!;
        steps.add(
          _step(
            TimelineStage.valuePodWork,
            '${pod.name}${LegacyTimelineText.actionSeparator}${current.actionName}',
            courseOffset + offset,
            set.workSeconds,
            screen,
            current,
            '',
          ),
        );
        offset += set.workSeconds;
        if (index < sets.length - 1 && set.restSeconds > 0) {
          steps.add(
            _step(
              TimelineStage.valuePodRest,
              '${pod.name}${LegacyTimelineText.restSuffix}',
              courseOffset + offset,
              set.restSeconds,
              screen,
              current,
              '',
            ),
          );
          offset += set.restSeconds;
        }
      }
      if (next != null && screen.rule.stationRestSeconds > 0) {
        steps.add(
          _step(
            TimelineStage.valuePodRest,
            '${pod.name}${LegacyTimelineText.restSuffix}',
            courseOffset + offset,
            screen.rule.stationRestSeconds,
            screen,
            next,
            current.actionName == next.actionName
                ? ''
                : TransitionCue.valueMoveStation.wireValue,
          ),
        );
        offset += screen.rule.stationRestSeconds;
      }
    }
    return offset;
  }

  /// Loops rotate through pairs, not a Cartesian product of loops and pairs.
  int _buildSwitchScreenSteps(
    List<PlaybackStep> steps,
    Pod pod,
    _PlannerScreen screen,
    int courseOffset,
  ) {
    var offset = 0;
    final loops = math.max(screen.rule.loopCount, 1);
    final pairs = SwitchPodSequence.getPairCount(screen.videoCards.length);
    final sets = screen.rule.setConfigs!;
    for (var loop = 0; loop < loops; loop++) {
      final pair = SwitchPodSequence.getPairIndexForRound(loop, pairs);
      final a = screen.videoCards[pair * TimelinePolicy.switchPairCardCount]!;
      final b =
          screen.videoCards[pair * TimelinePolicy.switchPairCardCount + 1]!;
      for (var index = 0; index < sets.length; index++) {
        final set = sets[index]!;
        steps.add(
          _step(
            TimelineStage.valuePodWork,
            '${pod.name}${LegacyTimelineText.switchASeparator}${a.actionName}',
            courseOffset + offset,
            set.workSeconds,
            screen,
            a,
            '',
          ),
        );
        offset += set.workSeconds;
        if (screen.rule.stationRestSeconds > 0) {
          steps.add(
            _step(
              TimelineStage.valuePodRest,
              '${pod.name}${LegacyTimelineText.switchAToBSuffix}',
              courseOffset + offset,
              screen.rule.stationRestSeconds,
              screen,
              b,
              TransitionCue.valueSwitch.wireValue,
            ),
          );
          offset += screen.rule.stationRestSeconds;
        }
        steps.add(
          _step(
            TimelineStage.valuePodWork,
            '${pod.name}${LegacyTimelineText.switchBSeparator}${b.actionName}',
            courseOffset + offset,
            set.workSeconds,
            screen,
            b,
            '',
          ),
        );
        offset += set.workSeconds;
        if (index < sets.length - 1 && set.restSeconds > 0) {
          steps.add(
            _step(
              TimelineStage.valuePodRest,
              '${pod.name}${LegacyTimelineText.switchSuffix}',
              courseOffset + offset,
              set.restSeconds,
              screen,
              a,
              TransitionCue.valueSwitch.wireValue,
            ),
          );
          offset += set.restSeconds;
        }
      }
      if (loop < loops - 1 && screen.rule.stationRestSeconds > 0) {
        final nextPair = SwitchPodSequence.getPairIndexForRound(
          loop + 1,
          pairs,
        );
        final next =
            screen.videoCards[nextPair * TimelinePolicy.switchPairCardCount]!;
        steps.add(
          _step(
            TimelineStage.valuePodRest,
            '${pod.name}${LegacyTimelineText.nextStationSuffix}',
            courseOffset + offset,
            screen.rule.stationRestSeconds,
            screen,
            next,
            TransitionCue.valueMoveStation.wireValue,
          ),
        );
        offset += screen.rule.stationRestSeconds;
      }
    }
    return offset;
  }

  PlaybackStep _step(
    TimelineStage stage,
    String label,
    int start,
    int duration,
    _PlannerScreen screen,
    VideoCard card,
    String overlay,
  ) => PlaybackStep(
    stage: stage.wireValue,
    label: label,
    startOffsetSeconds: start,
    durationSeconds: duration,
    screenIndex: screen.displayScreenIndex,
    stationNumber: card.stationNumber,
    actionName: card.actionName,
    overlayText: overlay,
  );

  /// Planner deliberately retains raw cards; progress uses playable-card filtering.
  List<_PlannerScreen> _materializeScreens(Pod pod, VideoGroup? group) {
    if (group == null) {
      return [];
    }
    if (group.screenCount == 1) {
      final rule = pod.screens!.first!;
      final source = group.screens!.first!;
      return [
        for (
          var index = 1;
          index <= ScreenMapping.logicalToPhysical.length;
          index++
        )
          _PlannerScreen(index, rule, source.videoCards!),
      ];
    }
    final screens = <_PlannerScreen>[];
    for (final nullableRule in pod.screens!) {
      final rule = nullableRule!;
      VideoGroupScreen? source;
      for (final candidate in group.screens!) {
        if (candidate!.screenIndex == rule.screenIndex) {
          source = candidate;
          break;
        }
      }
      if (source != null) {
        screens.add(_PlannerScreen(rule.screenIndex, rule, source.videoCards!));
      }
    }
    return screens;
  }

  VideoGroup? _findGroup(CourseScript course, String? id) {
    for (final group in course.videoGroups!) {
      final groupId = group!.id;
      if (groupId == null) {
        throw StateError('TimelinePlanner requires a non-null video group ID');
      }
      if (groupId == id) {
        return group;
      }
    }
    return null;
  }
}

// Java's private nested EffectivePodScreen is distinct from the screen model.
class _PlannerScreen {
  final int displayScreenIndex;
  final PodScreen rule;
  final List<VideoCard?> videoCards;
  _PlannerScreen(this.displayScreenIndex, this.rule, this.videoCards);
}
