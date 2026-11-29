import 'package:test/test.dart';
import 'package:tv_core/src/course/model/course_script.dart';
import 'package:tv_core/src/course/screen/effective_pod_screen.dart';
import '../support/course_script_fixtures.dart';
import '../support/boundary_courses.dart' as b;

void main() {
  test(
    'LEG-SCREEN-001 constructor_filtersBlankCardsSoNoActionScreensRemainEmpty',
    () {
      final source = VideoGroupScreen(
        screenIndex: 1,
        stationLabel: 'Empty',
        videoCards: [CourseScriptFixtures.blankCard(), null],
      );
      const rule = PodScreen(
        screenIndex: 1,
        loopCount: 1,
        setConfigs: [PodSetConfig(workSeconds: 20)],
      );
      expect(
        EffectivePodScreen(
          displayScreenIndex: 1,
          rule: rule,
          sourceScreen: source,
        ).videoCards,
        isEmpty,
      );
    },
  );
  test(
    'LEG-SCREEN-002 constructor_keepsPlayableCardsWithActionTextOrMedia',
    () {
      final source = VideoGroupScreen(
        screenIndex: 1,
        stationLabel: 'Mixed',
        videoCards: [
          CourseScriptFixtures.blankCard(),
          CourseScriptFixtures.card('row', 'Row', '2'),
        ],
      );
      const rule = PodScreen(
        screenIndex: 1,
        loopCount: 1,
        setConfigs: [PodSetConfig(workSeconds: 20)],
      );
      final effective = EffectivePodScreen(
        displayScreenIndex: 1,
        rule: rule,
        sourceScreen: source,
      );
      expect(effective.videoCards, hasLength(1));
      expect(effective.videoCards[0].actionName, 'Row');
    },
  );
  test('G1_SCREEN_001 nullSourcesAreEmptyAndIdentityFieldsArePreserved', () {
    expect(
      EffectivePodScreen(
        displayScreenIndex: 3,
        waterfallLayout: true,
      ).videoCards,
      isEmpty,
    );
    expect(
      EffectivePodScreen(
        displayScreenIndex: 3,
        sourceScreen: b.screen(1, null),
        waterfallLayout: true,
      ).videoCards,
      isEmpty,
    );
    final result = EffectivePodScreen(
      displayScreenIndex: 3,
      sourceScreen: b.screen(1, [
        b.card(null, null, null),
        b.card('id', null, null),
        b.card(null, 'name', null),
        b.card(null, null, '/file.mp4'),
      ]),
      waterfallLayout: true,
    );
    expect(result.videoCards, hasLength(3));
    expect(result.displayScreenIndex, 3);
    expect(result.waterfallLayout, isTrue);
  });
}
