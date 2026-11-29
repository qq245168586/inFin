import '../resources/playback_text.dart';
import 'package:tv_core/tv_core.dart' hide PlaybackPolicy;
import 'model.dart';
import 'policy.dart';
import 'course_rules.dart';
import 'layout.dart';
import 'dart:math' as math;
import 'dart:typed_data';

class PlaybackCompiler {
  final PlaybackPolicy policy;
  PlaybackCompiler({PlaybackPolicy? policy})
    : policy = policy ?? PlaybackPolicy.standard;
  PlaybackPlan compile(CourseScript course, {required int physicalScreen}) {
    final info = ScreenMapping.metadataOnly.contains(physicalScreen);
    final index = ScreenMapping.logicalToPhysical.indexOf(physicalScreen);
    if (!info && index < 0) {
      throw ArgumentError.value(physicalScreen, PlanFields.physicalScreen);
    }
    return _Compilation(
      course,
      policy,
      physicalScreen,
      info ? 1 : index + 1,
      info,
    ).run();
  }
}

class _Compilation {
  final CourseScript course;
  final PlaybackPolicy policy;
  final int physical, logical;
  final bool info;
  late final rules = CourseRules(course);
  late final layouts = PlaybackLayouts(
    informationOnly: info,
    windowSize: policy.waterfallWindowSize,
  );
  late final pods = (course.pods ?? <Pod>[]).cast<Pod>();
  final warnings = <String>[];
  _Compilation(
    this.course,
    this.policy,
    this.physical,
    this.logical,
    this.info,
  );

  PlaybackPlan run() {
    final segments = <_Segment>[];
    final warmup = course.warmup?.items ?? <WaterfallItem>[];
    final cooldown = course.cooldown?.items ?? <WaterfallItem>[];
    final training = <_Segment>[];
    var trainingSeconds = 0;
    for (var i = 0; i < pods.length; i++) {
      final p = pods[i];
      final display = rules.screen(p, logical);
      final hasCards = display != null && display.videoCards.isNotEmpty;
      final effective =
          !hasCards && (rules.group(p)?.screenCount ?? 0) > 1
              ? rules.progressScreen(p)
              : display;
      final localSeconds = rules.duration(p, effective);
      final globalSeconds = rules.duration(p, rules.progressScreen(p));
      if (localSeconds != globalSeconds) {
        warnings.add(
          'screen-duration-mismatch:$i:$localSeconds:$globalSeconds',
        );
      }
      if (effective?.waterfallLayout == true &&
          CourseRules.sets(effective!).length > 1) {
        warnings.add('waterfall-multiple-sets:$i');
      }
      final running = _running(p, effective, i);
      final idle = _idle(effective, i);
      final fitted = _fit(running, localSeconds, idle);
      training.addAll(
        !hasCards && effective != null && effective.videoCards.isNotEmpty
            ? fitted.map(
              (s) => s.withView(
                s.view.copyWith(
                  layout:
                      info
                          ? PlaybackLayout.information
                          : PlaybackLayout.message,
                  tiles: [],
                  rowLayouts: [],
                  fullScreen: true,
                  work: false,
                ),
              ),
            )
            : fitted,
      );
      final ending = rules.ending(p);
      if (ending > 0) {
        final next =
            i + 1 < pods.length ? rules.screen(pods[i + 1], logical) : null;
        final target = next ?? effective;
        final zone = p.ending == PodEnding.valueMoveZone.wireValue;
        training.add(
          _Segment(
            ending,
            zone ? PlaybackPhase.moveZone : PlaybackPhase.hydrate,
            layouts.screen(
              target,
              label: zone ? PlaybackText.moveZone : PlaybackText.hydrate,
              cue:
                  zone
                      ? TransitionCue.valueMoveZone
                      : TransitionCue.valueHydrate,
              active: target?.waterfallLayout == true ? 0 : -1,
            ),
            pod: i,
            transition: true,
          ),
        );
      }
      trainingSeconds += globalSeconds + ending;
    }
    final boundedTraining = _fit(
      training,
      trainingSeconds,
      _Segment(
        0,
        PlaybackPhase.idle,
        PlaybackView(
          layout: info ? PlaybackLayout.information : PlaybackLayout.message,
          label: PlaybackText.training,
          stageLabel: PlaybackText.training,
        ),
        countdown: false,
      ),
    );
    final warmReady =
        warmup.isEmpty
            ? 0
            : _ready(
              course.metadata?.readyWarmupSeconds,
              policy.warmupReadySeconds,
            );
    final workoutReady =
        pods.isEmpty
            ? 0
            : _ready(
              course.metadata?.readyWorkoutSeconds,
              policy.workoutReadySeconds,
            );
    final coolReady =
        cooldown.isEmpty
            ? 0
            : _ready(
              course.metadata?.readyCooldownSeconds,
              policy.cooldownReadySeconds,
            );
    if (warmReady > 0) {
      segments.add(
        _Segment(
          warmReady,
          PlaybackPhase.readyWarmup,
          layouts
              .waterfall(
                course.warmup,
                _initialWaterfallIndex(warmup),
                PlaybackText.readyWarmup,
              )
              .copyWith(stageLabel: ''),
        ),
      );
    }
    _appendWaterfall(
      segments,
      course.warmup,
      PlaybackPhase.warmup,
      PlaybackText.warmup,
    );
    if (workoutReady > 0) {
      segments.add(
        _Segment(
          workoutReady,
          PlaybackPhase.readyWorkout,
          (boundedTraining.isNotEmpty
                  ? boundedTraining.first.view
                  : layouts.screen(null, label: ''))
              .copyWith(
                label: PlaybackText.readyWorkout,
                stageLabel: '',
                secondaryText: '',
                completedDots: 0,
                totalDots: 0,
                work: false,
              ),
        ),
      );
    }
    final trainingStart = _total(segments);
    segments.addAll(boundedTraining);
    if (coolReady > 0) {
      segments.add(
        _Segment(
          coolReady,
          PlaybackPhase.readyCooldown,
          PlaybackView(
            layout: info ? PlaybackLayout.information : PlaybackLayout.message,
            label: PlaybackText.finish,
            fullScreen: true,
          ),
        ),
      );
    }
    _appendWaterfall(
      segments,
      course.cooldown,
      PlaybackPhase.cooldown,
      PlaybackText.cooldown,
    );
    final stages = _stages(segments);
    final total = _total(segments) * Duration.millisecondsPerSecond;
    stages.add(
      PlaybackStage(
        id: 'stage-${stages.length}',
        startMs: total,
        durationMs: 0,
        countdownEndMs: total,
        phase: PlaybackPhase.finish,
        view: PlaybackView(
          layout: info ? PlaybackLayout.information : PlaybackLayout.message,
          label: PlaybackText.finish,
          fullScreen: true,
        ),
      ),
    );
    final preview = _preview();
    return PlaybackPlan(
      schemaVersion: policy.planSchemaVersion,
      physicalScreen: physical,
      logicalScreen: logical,
      informationOnly: info,
      courseId: course.metadata?.id ?? '',
      courseName: course.metadata?.name ?? '',
      courseVersion: course.metadata?.version ?? '',
      totalMs: total,
      trainingStartMs: trainingStart * Duration.millisecondsPerSecond,
      trainingTotalMs: trainingSeconds * Duration.millisecondsPerSecond,
      stages: stages,
      preview: preview.$1,
      previewRemainingMs: preview.$2 * Duration.millisecondsPerSecond,
      coursePlan: layouts.coursePlan(course.plan),
      warnings: warnings,
    );
  }

  (PlaybackView, int) _preview() {
    for (var i = 0; i < pods.length; i++) {
      final s = rules.screen(pods[i], logical);
      if (s != null && s.videoCards.isNotEmpty) {
        if (!info) {
          return (
            layouts
                .screen(
                  s,
                  label: PlaybackText.preview,
                  active: s.waterfallLayout ? 0 : -1,
                )
                .copyWith(stageLabel: ''),
            0,
          );
        }
        final running = _running(pods[i], s, i);
        if (running.isNotEmpty) {
          return (running.first.view, running.first.seconds);
        }
        return (_idle(s, i).view.copyWith(label: PlaybackText.work), 0);
      }
      if (!info) {
        break; // Portrait does not search past the first pod.
      }
    }
    return (
      PlaybackView(
        layout: info ? PlaybackLayout.information : PlaybackLayout.message,
        label: PlaybackText.preview,
      ),
      0,
    );
  }

  List<_Segment> _running(Pod pod, EffectivePodScreen? s, int podIndex) {
    if (s == null || s.videoCards.isEmpty) {
      return [];
    }
    final cards = s.videoCards;
    final configs = CourseRules.sets(s);
    final loops = math.max(s.rule!.loopCount, 1);
    final stationRest = math.max(s.rule!.stationRestSeconds, 0);
    final result = <_Segment>[];
    void add(
      int seconds,
      PlaybackPhase phase, {
      int active = -1,
      bool work = false,
      TransitionCue? cue,
      bool transition = false,
      int round = -1,
      int set = -1,
      int completed = 0,
      int dots = 0,
      List<VideoCard>? sequence,
      String secondary = '',
    }) {
      if (seconds <= 0) {
        return;
      }
      result.add(
        _Segment(
          seconds,
          phase,
          layouts.cards(
            sequence ?? cards,
            label: _label(phase),
            waterfall: s.waterfallLayout,
            active: active,
            rows: s.sourceScreen?.rowLayouts,
            work: work,
            cue: cue,
            secondaryText: secondary,
            completedDots: completed,
            totalDots: dots,
          ),
          pod: podIndex,
          round: round,
          set: set,
          transition: transition,
        ),
      );
    }

    if (s.waterfallLayout) {
      final sequence = [for (var i = 0; i < loops; i++) ...cards];
      final work = math.max(configs.first.workSeconds, 0);
      for (var i = 0; i < sequence.length; i++) {
        add(
          work,
          PlaybackPhase.work,
          active: i,
          work: true,
          sequence: sequence,
          round: i ~/ cards.length,
          secondary: _context(pod, -1, 0, [sequence[i]]),
        );
        if (i < sequence.length - 1) {
          add(
            stationRest,
            PlaybackPhase.rest,
            active: i + 1,
            sequence: sequence,
            round: i ~/ cards.length,
            secondary: _context(pod, -1, 0, [sequence[i + 1]]),
          );
        }
      }
      return result;
    }
    final switching =
        CourseRules.isSwitch(pod) &&
        cards.length >= TimelinePolicy.switchPairCardCount;
    for (var round = 0; round < loops; round++) {
      final pair =
          switching
              ? SwitchPodSequence.getPairIndexForRound(
                    round,
                    SwitchPodSequence.getPairCount(cards.length),
                  ) *
                  TimelinePolicy.switchPairCardCount
              : -1;
      for (var set = 0; set < configs.length; set++) {
        final work = math.max(configs[set].workSeconds, 0);
        final context = _context(
          pod,
          set,
          configs.length,
          switching ? [cards[pair], cards[pair + 1]] : cards,
        );
        add(
          work,
          PlaybackPhase.work,
          active: pair,
          work: true,
          round: round,
          set: set,
          secondary: context,
          completed:
              switching ? set * TimelinePolicy.switchPairCardCount + 1 : 0,
        );
        if (switching) {
          add(
            stationRest,
            PlaybackPhase.switchStation,
            active: pair + 1,
            cue: TransitionCue.valueSwitch,
            transition: true,
            round: round,
            set: set,
            completed: set * TimelinePolicy.switchPairCardCount + 1,
          );
          add(
            work,
            PlaybackPhase.work,
            active: pair + 1,
            work: true,
            round: round,
            set: set,
            secondary: context,
            completed: (set + 1) * TimelinePolicy.switchPairCardCount,
          );
        }
        if (set < configs.length - 1) {
          add(
            math.max(configs[set].restSeconds, 0),
            switching ? PlaybackPhase.switchStation : PlaybackPhase.rest,
            cue:
                switching ? TransitionCue.valueSwitch : TransitionCue.valueRest,
            transition: true,
            round: round,
            set: set,
            completed: switching ? 0 : set + 1,
            dots: switching ? 0 : configs.length,
          );
        }
      }
      if (round < loops - 1) {
        add(
          stationRest,
          PlaybackPhase.moveStation,
          active:
              switching
                  ? SwitchPodSequence.getPairIndexForRound(
                        round + 1,
                        SwitchPodSequence.getPairCount(cards.length),
                      ) *
                      TimelinePolicy.switchPairCardCount
                  : -1,
          cue: TransitionCue.valueMoveStation,
          transition: true,
          round: round,
        );
      }
    }
    return result;
  }

  _Segment _idle(EffectivePodScreen? s, int pod) {
    final sequence =
        s?.waterfallLayout == true
            ? [
              for (var i = 0; i < math.max(s!.rule!.loopCount, 1); i++)
                ...s.videoCards,
            ]
            : s?.videoCards ?? <VideoCard>[];
    return _Segment(
      0,
      PlaybackPhase.idle,
      layouts.cards(
        sequence,
        label: info ? PlaybackText.training : '',
        stageLabel: PlaybackText.training,
        waterfall: s?.waterfallLayout ?? false,
        active: s?.waterfallLayout == true ? sequence.length - 1 : -1,
        rows: s?.sourceScreen?.rowLayouts,
      ),
      pod: pod,
      countdown: false,
    );
  }

  void _appendWaterfall(
    List<_Segment> target,
    WaterfallSection? section,
    PlaybackPhase phase,
    String label,
  ) {
    final items = section?.items ?? <WaterfallItem>[];
    for (var i = 0; i < items.length; i++) {
      final seconds = math.max(items[i].seconds, 0);
      if (seconds > 0) {
        target.add(
          _Segment(seconds, phase, layouts.waterfall(section, i, label)),
        );
      }
    }
  }

  List<_Segment> _fit(List<_Segment> source, int seconds, _Segment idle) {
    final result = <_Segment>[];
    var left = seconds;
    for (final s in source) {
      if (left <= 0) {
        break;
      }
      final take = math.min(s.seconds, left);
      result.add(s.resize(take));
      left -= take;
    }
    if (left > 0) {
      result.add(idle.resize(left));
    }
    return result;
  }

  List<PlaybackStage> _stages(List<_Segment> source) {
    final result = <PlaybackStage>[];
    var cursor = 0;
    for (final s in source) {
      final duration = s.seconds * Duration.millisecondsPerSecond;
      final countdown =
          s.countdown
              ? cursor + s.originalSeconds * Duration.millisecondsPerSecond
              : cursor;
      void append(int offset, int length, PlaybackView view) {
        if (length <= 0) {
          return;
        }
        result.add(
          PlaybackStage(
            id: 'stage-${result.length}',
            startMs: cursor + offset,
            durationMs: length,
            countdownEndMs: math.max(countdown, cursor + offset),
            phase: s.phase,
            podIndex: s.pod,
            roundIndex: s.round,
            setIndex: s.set,
            view: view,
          ),
        );
      }

      if (s.transition && !info && !s.view.fullScreen) {
        // Java computes Math.round(total * 2f / 3f), then uses strict >.
        final product = _float32(
          s.originalSeconds * policy.transitionRetainedNumerator,
        );
        final retained = math.max(
          (_float32(product / policy.transitionRetainedDenominator) + 0.5)
              .floor(),
          1,
        );
        final head = math.min(
          math.max(s.originalSeconds - retained, 0) *
              Duration.millisecondsPerSecond,
          duration,
        );
        append(0, head, s.view.copyWith(fullScreen: true));
        append(head, duration - head, s.view);
      } else {
        append(
          0,
          duration,
          s.transition && info ? s.view.copyWith(fullScreen: true) : s.view,
        );
      }
      cursor += duration;
    }
    return result;
  }
}

class _Segment {
  final int seconds, originalSeconds, pod, round, set;
  final PlaybackPhase phase;
  final PlaybackView view;
  final bool transition, countdown;
  _Segment(
    this.seconds,
    this.phase,
    this.view, {
    this.pod = -1,
    this.round = -1,
    this.set = -1,
    this.transition = false,
    this.countdown = true,
    int? originalSeconds,
  }) : originalSeconds = originalSeconds ?? seconds;
  _Segment resize(int seconds) => _Segment(
    seconds,
    phase,
    view,
    pod: pod,
    round: round,
    set: set,
    transition: transition,
    countdown: countdown,
    originalSeconds: originalSeconds,
  );
  _Segment withView(PlaybackView view) => _Segment(
    seconds,
    phase,
    view,
    pod: pod,
    round: round,
    set: set,
    transition: transition,
    countdown: countdown,
    originalSeconds: originalSeconds,
  );
}

int _ready(int? value, int fallback) =>
    value == null || value < 0 ? fallback : value;
int _total(List<_Segment> segments) =>
    segments.fold(0, (sum, s) => sum + s.seconds);
int _initialWaterfallIndex(List<WaterfallItem> items) {
  for (var i = 0; i < items.length; i++) {
    if (items[i].seconds > 0) {
      return i;
    }
  }
  return math.max(items.length - 1, 0);
}

double _float32(num value) => (Float32List(1)..[0] = value.toDouble())[0];
String _context(Pod p, int set, int total, List<VideoCard> cards) {
  final name = trimLegacyWhitespace(p.name ?? '');
  final stations = <String>{
    for (final c in cards)
      if (trimLegacyWhitespace(c.stationNumber ?? '').isNotEmpty)
        trimLegacyWhitespace(c.stationNumber!),
  };
  return [
    if (set >= 0) '${PlaybackText.setPrefix}${set + 1}/$total',
    if (name.isNotEmpty) name.toUpperCase(),
    if (stations.isNotEmpty)
      '${PlaybackText.stationPrefix}${stations.join(PlaybackText.stationSeparator)}',
  ].join(PlaybackText.contextSeparator);
}

String _label(PlaybackPhase phase) => switch (phase) {
  PlaybackPhase.work => PlaybackText.work,
  PlaybackPhase.rest => PlaybackText.rest,
  PlaybackPhase.switchStation => PlaybackText.switchStation,
  PlaybackPhase.moveStation => PlaybackText.moveStation,
  _ => throw StateError('Not a running phase'),
};
