import 'package:tv_core/src/course/model/course_script.dart';

Metadata metadata(String? rotation) => Metadata(
  id: 'id',
  name: 'course',
  version: '1',
  creator: 'test',
  defaultHydrateSeconds: 7,
  rotationType: rotation,
);
CourseScript course(List<VideoGroup?>? groups, List<Pod?>? pods) =>
    CourseScript(
      metadata: metadata('REGION'),
      warmup: emptySection(),
      cooldown: emptySection(),
      videoGroups: groups,
      pods: pods,
      plan: const Plan(),
    );
WaterfallSection emptySection() => const WaterfallSection(title: '');
VideoCard card(String? id, String? name, String? media) => VideoCard(
  actionId: id,
  actionName: name,
  mediaUrl: media,
  stationNumber: 'A',
);
VideoGroupScreen screen(int index, List<VideoCard?>? cards) =>
    VideoGroupScreen(screenIndex: index, stationLabel: '', videoCards: cards);
PodScreen rule(
  int index,
  int loops,
  int stationRest, [
  List<PodSetConfig?>? sets = const [],
]) => PodScreen(
  screenIndex: index,
  loopCount: loops,
  stationRestSeconds: stationRest,
  setConfigs: sets,
);
VideoGroup group(int count, [List<VideoGroupScreen?>? screens = const []]) =>
    VideoGroup(id: 'group', name: '', screenCount: count, screens: screens);
Pod pod(
  String? flow,
  String? ending,
  int seconds, [
  List<PodScreen?>? screens = const [],
]) => Pod(
  name: 'Pod',
  videoGroupId: 'group',
  ending: ending,
  endingSeconds: seconds,
  stationFlow: flow,
  screens: screens,
);
CourseScript one(
  int count,
  String flow,
  String ending,
  int seconds,
  int loops,
  int rest,
  List<VideoCard?>? cards, [
  List<PodSetConfig?>? sets = const [],
]) => course(
  [
    group(count, [screen(1, cards)]),
  ],
  [
    pod(flow, ending, seconds, [rule(1, loops, rest, sets)]),
  ],
);
