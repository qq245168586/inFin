import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:infini_tv_flutter/presentation/infini_tv_app.dart';
import 'fake_ui_controller.dart';

void main() {
  Future<FakeUiController> mount(WidgetTester tester, UiState state) async {
    tester.view.physicalSize = const Size(360, 640);
    tester.view.devicePixelRatio = 1;
    addTearDown(tester.view.resetPhysicalSize);
    addTearDown(tester.view.resetDevicePixelRatio);
    final controller = FakeUiController(state);
    addTearDown(controller.state.dispose);
    await tester.pumpWidget(InfiniTvApp(controller: controller));
    await tester.pump(const Duration(milliseconds: 400));
    return controller;
  }

  for (final phase in PairingPhase.values) {
    testWidgets('UI-PAIRING-STATE-${phase.name}', (tester) async {
      await mount(
        tester,
        UiState(
          language: UiLanguage.zh,
          pairing: PairingUi(
            phase: phase,
            code: 'TEST',
            qrPayload: 'https://example.invalid/test',
          ),
        ),
      );
      expect(tester.takeException(), isNull);
      expect(find.byKey(const ValueKey('open-settings')), findsOneWidget);
    });
  }
  for (final phase in LoadPhase.values) {
    testWidgets('UI-SCHEDULE-STATE-${phase.name}', (tester) async {
      await mount(
        tester,
        UiState(
          language: UiLanguage.ru,
          surface: UiSurface.schedule,
          schedule: ScheduleUi(phase: phase),
        ),
      );
      expect(tester.takeException(), isNull);
    });
  }
  for (final phase in UpdatePhase.values) {
    testWidgets('UI-UPDATE-STATE-${phase.name}', (tester) async {
      await mount(
        tester,
        UiState(
          language: UiLanguage.ru,
          pairing: const PairingUi(phase: PairingPhase.error),
          update: UpdateUi(phase: phase, progress: null),
        ),
      );
      expect(tester.takeException(), isNull);
    });
  }
  testWidgets('UI-NAV-002 system Back pops settings, not application', (
    tester,
  ) async {
    final controller = await mount(
      tester,
      const UiState(
        language: UiLanguage.en,
        pairing: PairingUi(phase: PairingPhase.error),
      ),
    );
    await tester.tap(find.byKey(const ValueKey('open-settings')));
    await tester.pumpAndSettle();
    await tester.tap(find.text('App version information'));
    await tester.pumpAndSettle();
    await tester.binding.handlePopRoute();
    await tester.pumpAndSettle();
    expect(find.text('App versions'), findsOneWidget);
    expect(controller.calls, isEmpty);
  });
  testWidgets('UI-UPDATE-003 live overlay restores focus inside settings', (
    tester,
  ) async {
    final controller = await mount(
      tester,
      const UiState(
        language: UiLanguage.en,
        pairing: PairingUi(phase: PairingPhase.error),
      ),
    );
    await tester.tap(find.byKey(const ValueKey('open-settings')));
    await tester.pumpAndSettle();
    final previous = FocusManager.instance.primaryFocus;
    controller.state.value = const UiState(
      language: UiLanguage.en,
      pairing: PairingUi(phase: PairingPhase.error),
      update: UpdateUi(
        phase: UpdatePhase.downloaded,
        progress: 1,
        canInstall: true,
        canDismiss: true,
      ),
    );
    await tester.pumpAndSettle();
    expect(FocusManager.instance.primaryFocus, isNot(previous));
    controller.state.value = const UiState(
      language: UiLanguage.en,
      pairing: PairingUi(phase: PairingPhase.error),
    );
    await tester.pumpAndSettle();
    expect(FocusManager.instance.primaryFocus, same(previous));
  });
}
