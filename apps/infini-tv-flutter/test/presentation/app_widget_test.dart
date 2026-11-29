import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:infini_tv_flutter/presentation/infini_tv_app.dart';
import 'package:infini_tv_flutter/presentation/l10n/ui_strings.dart';
import 'fake_ui_controller.dart';

Future<void> mount(
  WidgetTester tester,
  FakeUiController controller, {
  Size size = const Size(1280, 720),
}) async {
  tester.view.physicalSize = size;
  tester.view.devicePixelRatio = 1;
  addTearDown(tester.view.resetPhysicalSize);
  addTearDown(tester.view.resetDevicePixelRatio);
  addTearDown(controller.state.dispose);
  await tester.pumpWidget(InfiniTvApp(controller: controller));
  await tester.pumpAndSettle();
}

void main() {
  test('UI-L10N-001 every resource is present in all three languages', () {
    for (final language in UiLanguage.values) {
      final strings = UiStrings(language);
      for (final key in UiText.values) {
        expect(strings.text(key), isNotEmpty, reason: '${language.name}: $key');
      }
    }
  });

  testWidgets('UI-NAV-001 settings stack Back restores gear focus', (
    tester,
  ) async {
    final controller = FakeUiController();
    await mount(tester, controller);
    await tester.sendKeyEvent(LogicalKeyboardKey.select);
    await tester.pumpAndSettle();
    expect(find.text('App version information'), findsOneWidget);
    await tester.tap(find.text('App version information'));
    await tester.pumpAndSettle();
    expect(find.text('Current version'), findsOneWidget);
    await tester.sendKeyEvent(LogicalKeyboardKey.escape);
    await tester.pumpAndSettle();
    expect(find.text('App versions'), findsOneWidget);
    await tester.sendKeyEvent(LogicalKeyboardKey.escape);
    await tester.pumpAndSettle();
    expect(find.text('INFINI TV'), findsOneWidget);
    expect(FocusManager.instance.primaryFocus?.debugLabel, 'settings');
    await tester.binding.handlePopRoute();
    await tester.pump();
    expect(controller.calls, ['back']);
  });

  testWidgets(
    'UI-FOCUS-001 DPAD selects second course; no formal playback action',
    (tester) async {
      final controller = FakeUiController(
        const UiState(
          language: UiLanguage.en,
          surface: UiSurface.schedule,
          schedule: ScheduleUi(phase: LoadPhase.ready, courses: testCourses),
        ),
      );
      await mount(tester, controller);
      await tester.sendKeyEvent(LogicalKeyboardKey.arrowDown);
      await tester.pumpAndSettle();
      await tester.sendKeyEvent(LogicalKeyboardKey.select);
      await tester.pumpAndSettle();
      expect(controller.calls, ['preview:b']);
      expect(tester.takeException(), isNull);
    },
  );

  testWidgets('UI-SYNC-002 selection waits while syncing', (tester) async {
    final controller = FakeUiController(
      const UiState(
        language: UiLanguage.en,
        surface: UiSurface.schedule,
        schedule: ScheduleUi(
          phase: LoadPhase.ready,
          courses: testCourses,
          syncing: true,
          completed: 2,
          total: 4,
        ),
      ),
    );
    await mount(tester, controller);
    await tester.tap(find.byKey(const ValueKey('course-a')));
    await tester.pump();
    expect(controller.calls, isEmpty);
    expect(
      find.text('Course resources are downloading. Please wait.'),
      findsOneWidget,
    );
    expect(find.textContaining('Sync 2/4'), findsOneWidget);
  });

  testWidgets('UI-UPDATE-002 overlay blocks background input and Back', (
    tester,
  ) async {
    final controller = FakeUiController(
      const UiState(
        language: UiLanguage.en,
        surface: UiSurface.schedule,
        schedule: ScheduleUi(phase: LoadPhase.ready, courses: testCourses),
        update: UpdateUi(
          phase: UpdatePhase.permissionRequired,
          progress: 1,
          canOpenPermission: true,
          canInstall: true,
        ),
      ),
    );
    await mount(tester, controller);
    await tester.sendKeyEvent(LogicalKeyboardKey.escape);
    await tester.pump();
    expect(controller.calls, isEmpty);
    await tester.tap(find.text('Installation permission'));
    await tester.pump();
    expect(controller.calls, ['permission']);
    await tester.tap(find.text('Install'));
    await tester.pump();
    expect(controller.calls, ['permission', 'install']);
  });

  testWidgets('UI-CONFIG-003 validates then submits without defaults', (
    tester,
  ) async {
    final controller = FakeUiController();
    await mount(tester, controller);
    await tester.tap(find.byKey(const ValueKey('open-settings')));
    await tester.pumpAndSettle();
    await tester.tap(find.text('Connection settings'));
    await tester.pumpAndSettle();
    expect(find.text('https://'), findsNothing);
    await tester.tap(find.byKey(const ValueKey('config-save')));
    await tester.pump();
    expect(controller.savedDraft, isNull);
    await tester.enterText(
      find.byKey(const ValueKey('config-api')),
      'https://example.invalid/api/v2/',
    );
    await tester.enterText(
      find.byKey(const ValueKey('config-broker')),
      'wss://example.invalid/mqtt',
    );
    await tester.tap(find.byKey(const ValueKey('config-save')));
    await tester.pumpAndSettle();
    expect(
      controller.savedDraft!.httpsApiBase,
      'https://example.invalid/api/v2/',
    );
    expect(controller.savedDraft!.password, isEmpty);
    expect(controller.savedDraft!.credentialEdit, CredentialEdit.preserve);
  });

  testWidgets('UI-L10N-002 language selection delegates persistence', (
    tester,
  ) async {
    final controller = FakeUiController();
    await mount(tester, controller);
    await tester.tap(find.byKey(const ValueKey('open-settings')));
    await tester.pumpAndSettle();
    await tester.tap(find.byKey(const ValueKey('language-selector')));
    await tester.pumpAndSettle();
    await tester.tap(find.text('Русский').last);
    await tester.pumpAndSettle();
    expect(controller.selectedLanguage, UiLanguage.ru);
  });

  testWidgets(
    'UI-PACKAGES-001 opening fetches; disabled package never installs',
    (tester) async {
      final controller = FakeUiController(
        const UiState(
          language: UiLanguage.en,
          pairing: PairingUi(phase: PairingPhase.error),
          packages: PackagesUi(
            phase: LoadPhase.ready,
            items: [
              PackageUi(
                id: 'blocked',
                label: 'Blocked package',
                version: '0.1',
              ),
            ],
          ),
        ),
      );
      await mount(tester, controller);
      await tester.tap(find.byKey(const ValueKey('open-settings')));
      await tester.pumpAndSettle();
      await tester.tap(find.text('App versions'));
      await tester.pumpAndSettle();
      expect(controller.calls, ['packages']);
      await tester.tap(find.byKey(const ValueKey('package-blocked')));
      await tester.pump();
      expect(controller.calls, ['packages']);
      expect(
        find.text('This version is not available for installation.'),
        findsOneWidget,
      );
    },
  );

  for (final language in UiLanguage.values) {
    for (final size in [
      const Size(360, 640),
      const Size(1080, 1920),
      const Size(1920, 1080),
    ]) {
      testWidgets(
        'UI-LAYOUT-${language.name}-${size.width} schedule long text fits',
        (tester) async {
          final controller = FakeUiController(
            UiState(
              language: language,
              surface: UiSurface.schedule,
              schedule: ScheduleUi(
                phase: LoadPhase.ready,
                courses: [
                  CourseUi(
                    id: 'long',
                    name: 'Длинное название занятия ' * 5,
                    description: 'Описание тренировки ' * 8,
                    logoText: 'INFINI',
                    topic: 'STRENGTH CONDITIONING',
                    number: '01',
                    sets: '999',
                    work: '99:59',
                    rest: '99:59',
                    switchText: '123 / 456 / 789',
                  ),
                ],
              ),
            ),
          );
          await mount(tester, controller, size: size);
          expect(tester.takeException(), isNull);
          expect(find.byKey(const ValueKey('course-long')), findsOneWidget);
        },
      );
    }
  }

  testWidgets('UI-PLAN-002 remote surface Back delegates plan dismissal', (
    tester,
  ) async {
    final controller = FakeUiController(
      const UiState(
        language: UiLanguage.ru,
        surface: UiSurface.coursePlan,
        coursePlan: CoursePlanUi(
          title: 'Test plan',
          sections: [
            PlanSectionUi(items: ['Item 1', 'Item 2']),
          ],
        ),
      ),
    );
    await mount(tester, controller);
    await tester.sendKeyEvent(LogicalKeyboardKey.escape);
    await tester.pump();
    expect(controller.calls, ['close-plan']);
    expect(tester.takeException(), isNull);
  });
}
