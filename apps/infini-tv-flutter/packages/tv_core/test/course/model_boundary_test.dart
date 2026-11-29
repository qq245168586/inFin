import 'package:test/test.dart';
import 'package:tv_core/src/course/model/course_script.dart';
import 'package:tv_core/src/course/model/tv_schedule_item.dart';
import '../support/boundary_courses.dart';

void main() {
  test('DART_MODEL_001 runtimeConstructorsPreservePayloadAndListIdentity', () {
    final item = PlanItem(text: 'body');
    final items = [item];
    final section = PlanSection(title: 'header', items: items);
    final sections = [section];
    final plan = Plan(sections: sections);
    expect(plan.sections, same(sections));
    expect(section.items, same(items));
    expect(item.text, 'body');
    final action = WaterfallItem(
      actionId: 'id',
      actionName: 'Action',
      mediaUrl: '/file',
      seconds: 9,
      cue: 'cue',
    );
    final actions = [action];
    final waterfall = WaterfallSection(title: 'title', items: actions);
    expect(waterfall.items, same(actions));
    expect(waterfall.title, 'title');
    expect(
      [action.actionId, action.actionName, action.mediaUrl, action.cue],
      ['id', 'Action', '/file', 'cue'],
    );
    expect(action.seconds, 9);
    final set = PodSetConfig(workSeconds: -3, restSeconds: -4);
    expect(set.workSeconds, -3);
    expect(set.restSeconds, -4);
    final rules = [
      PodScreen(
        screenIndex: 3,
        loopCount: 2,
        stationRestSeconds: 7,
        setConfigs: [set],
      ),
    ];
    final p = Pod(
      name: 'pod',
      videoGroupId: 'group',
      ending: 'UNKNOWN',
      endingSeconds: -2,
      stationFlow: 'NORMAL',
      screens: rules,
    );
    expect(p.screens, same(rules));
    final layouts = [1, 2];
    final cards = [card('id', 'Action', '/file')];
    final screens = [
      VideoGroupScreen(
        screenIndex: 3,
        stationLabel: 'station',
        rowLayouts: layouts,
        videoCards: cards,
      ),
    ];
    final g = VideoGroup(
      id: 'group',
      name: 'name',
      screenCount: 3,
      screens: screens,
    );
    final groups = [g];
    final pods = [p];
    final meta = metadata('REGION');
    final c = CourseScript(
      metadata: meta,
      warmup: waterfall,
      cooldown: waterfall,
      videoGroups: groups,
      pods: pods,
      plan: plan,
    );
    expect(c.metadata, same(meta));
    expect(c.plan, same(plan));
    expect(c.videoGroups, same(groups));
    expect(c.pods, same(pods));
    expect(g.screens, same(screens));
    expect(g.name, 'name');
    expect(screens[0].rowLayouts, same(layouts));
    expect(screens[0].videoCards, same(cards));
    expect(screens[0].stationLabel, 'station');
    // Same aliasing as Java: model collections are not silently copied/frozen.
    items.add(PlanItem(text: 'later'));
    expect(c.plan!.sections!.first.items, hasLength(2));
  });
  test('G1_MODEL_001 metadataDefaultsOnlyMissingOrBlankRotation', () {
    expect(metadata(null).rotationType, 'REGION');
    expect(metadata(' ').rotationType, 'REGION');
    expect(metadata('unknown').rotationType, 'unknown');
    expect(metadata(null).description, '');
    expect(metadata(null).topic, '');
    final supplied = Metadata(
      id: 'i',
      name: 'n',
      version: 'v',
      creator: 'c',
      defaultHydrateSeconds: 1,
      readyWarmupSeconds: 2,
      readyWorkoutSeconds: 3,
      readyCooldownSeconds: 4,
      setCount: 5,
      breakCount: 6,
      workSeconds: 7,
      restSeconds: 8,
      description: 'desc',
      topic: 'topic',
      rotationType: ' REGION ',
    );
    expect(supplied.description, 'desc');
    expect(supplied.topic, 'topic');
    expect(supplied.rotationType, ' REGION ');
  });
  test('G1_MODEL_002 podExplicitZeroAndUnknownEndingDoNotUseFallback', () {
    expect(pod('NORMAL', 'HYDRATE', 0).resolveEndingSeconds(7), 0);
    expect(pod('NORMAL', 'MOVE_ZONE', -1).resolveEndingSeconds(7), 7);
    expect(pod('NORMAL', 'HYDRATE', -1).resolveEndingSeconds(-4), 0);
    expect(pod('NORMAL', null, 4).resolveEndingSeconds(7), 0);
    expect(pod('NORMAL', 'UNKNOWN', 4).resolveEndingSeconds(7), 0);
    expect(card('a', 'A', null).target, '');
    expect(
      VideoCard(
        actionId: 'a',
        actionName: 'A',
        mediaUrl: '',
        stationNumber: '1',
        target: ' target ',
      ).target,
      'target',
    );
    const section = PlanSection(
      title: 'header',
      items: [PlanItem(text: 'body')],
    );
    expect(section.items![0].text, 'body');
    expect(section.title, 'header');
  });
  test('G1_MODEL_003 scheduleDisplayNullNormalizationAndTrimming', () {
    final empty = ScheduleDisplayFields(
      setText: null,
      workText: null,
      restText: null,
      switchText: null,
      portText: null,
      leaderText: null,
    );
    expect(
      [
        empty.setText,
        empty.workText,
        empty.restText,
        empty.switchText,
        empty.portText,
        empty.leaderText,
      ],
      ['', '', '', '', '', ''],
    );
    final display = ScheduleDisplayFields(
      setText: ' s ',
      workText: ' w ',
      restText: ' r ',
      switchText: ' x ',
      portText: ' p ',
      leaderText: ' l ',
    );
    final start = DateTime(2026, 1, 1, 10);
    final first = TvScheduleItem(
      id: 'id',
      courseId: 4,
      courseName: 'name',
      version: 'v',
      contentChecksum: 'sum',
      startTime: start,
      endTime: start.add(const Duration(hours: 1)),
      isLive: true,
      logoText: 'L',
      logoSource: '',
    );
    expect(first.displayFields, same(ScheduleDisplayFields.EMPTY));
    final second = TvScheduleItem(
      id: 'id',
      courseId: 4,
      courseName: 'name',
      version: 'v',
      contentChecksum: 'sum',
      startTime: start,
      endTime: start.add(const Duration(hours: 1)),
      isLive: false,
      logoText: 'L',
      logoSource: '',
      displayFields: display,
    );
    expect(second.displayFields, same(display));
    expect(second.startTime, start);
    expect(second.isLive, isFalse);
    expect(
      [
        display.setText,
        display.workText,
        display.restText,
        display.switchText,
        display.portText,
        display.leaderText,
      ],
      ['s', 'w', 'r', 'x', 'p', 'l'],
    );
  });
}
