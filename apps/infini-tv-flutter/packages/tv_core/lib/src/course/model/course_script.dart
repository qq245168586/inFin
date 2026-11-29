import 'package:tv_contracts/tv_contracts.dart';
import 'package:tv_core/src/common/text_normalization.dart';

/// Legacy payload model. Lists intentionally retain Java-style mutable aliases.
/// Null collections/elements are retained for characterized invalid-input cases;
/// this model does not decode, validate, or repair a course schema.
class CourseScript {
  final Metadata? metadata;
  final WaterfallSection? warmup;
  final WaterfallSection? cooldown;
  final List<VideoGroup?>? videoGroups;
  final List<Pod?>? pods;
  final Plan? plan;

  const CourseScript({
    this.metadata,
    this.warmup,
    this.cooldown,
    this.videoGroups = const [],
    this.pods = const [],
    this.plan,
  });
}

class Plan {
  final List<PlanSection>? sections;
  const Plan({this.sections = const []});
}

class PlanSection {
  final String? title;
  final List<PlanItem>? items;
  const PlanSection({this.title, this.items = const []});
}

class PlanItem {
  final String? text;
  const PlanItem({this.text});
}

class Metadata {
  final String? id, name, version, creator;
  final int defaultHydrateSeconds,
      readyWarmupSeconds,
      readyWorkoutSeconds,
      readyCooldownSeconds,
      setCount,
      breakCount,
      workSeconds,
      restSeconds;
  final String description, topic, rotationType;

  Metadata({
    this.id,
    this.name,
    this.version,
    this.creator,
    this.defaultHydrateSeconds = 0,
    this.readyWarmupSeconds = 0,
    this.readyWorkoutSeconds = 0,
    this.readyCooldownSeconds = 0,
    this.setCount = 0,
    this.breakCount = 0,
    this.workSeconds = 0,
    this.restSeconds = 0,
    String? description,
    String? topic,
    String? rotationType,
  }) : description = description ?? '',
       topic = topic ?? '',
       rotationType =
           rotationType == null || trimLegacyWhitespace(rotationType).isEmpty
               ? CoursePolicy.defaultRotationType
               : rotationType;
}

class WaterfallSection {
  final String? title;
  final List<WaterfallItem>? items;
  const WaterfallSection({this.title, this.items = const []});
}

class WaterfallItem {
  final String? actionId, actionName, mediaUrl, cue;
  final int seconds;
  const WaterfallItem({
    this.actionId,
    this.actionName,
    this.mediaUrl,
    this.seconds = 0,
    this.cue,
  });
}

class VideoGroup {
  final String? id, name;
  final int screenCount;
  final List<VideoGroupScreen?>? screens;
  const VideoGroup({
    this.id,
    this.name,
    this.screenCount = 0,
    this.screens = const [],
  });
}

class VideoGroupScreen {
  final int screenIndex;
  final String? stationLabel;
  final List<int>? rowLayouts;
  final List<VideoCard?>? videoCards;
  const VideoGroupScreen({
    this.screenIndex = 0,
    this.stationLabel,
    this.rowLayouts = const [],
    this.videoCards = const [],
  });
}

class VideoCard {
  final String? actionId, actionName, mediaUrl, stationNumber;
  final String target;
  VideoCard({
    this.actionId,
    this.actionName,
    this.mediaUrl,
    this.stationNumber,
    String? target,
  }) : target = trimLegacyWhitespace(target ?? '');
}

class Pod {
  final String? name, videoGroupId, ending, stationFlow;
  final int endingSeconds;
  final List<PodScreen?>? screens;
  const Pod({
    this.name,
    this.videoGroupId,
    this.ending,
    this.endingSeconds = 0,
    this.stationFlow,
    this.screens = const [],
  });

  /// Only supported endings use fallback; explicit zero is not missing.
  int resolveEndingSeconds(int defaultHydrateSeconds) {
    if (ending != PodEnding.valueHydrate.wireValue &&
        ending != PodEnding.valueMoveZone.wireValue) {
      return 0;
    }
    return endingSeconds >= 0
        ? endingSeconds
        : defaultHydrateSeconds < 0
        ? 0
        : defaultHydrateSeconds;
  }
}

class PodScreen {
  final int screenIndex, loopCount, stationRestSeconds;
  final List<PodSetConfig?>? setConfigs;
  const PodScreen({
    this.screenIndex = 0,
    this.loopCount = 0,
    this.stationRestSeconds = 0,
    this.setConfigs = const [],
  });
}

class PodSetConfig {
  final int workSeconds, restSeconds;
  const PodSetConfig({this.workSeconds = 0, this.restSeconds = 0});
}
