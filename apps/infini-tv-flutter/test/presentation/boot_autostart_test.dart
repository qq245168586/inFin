import 'dart:async';

import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:infini_tv_flutter/presentation/infini_tv_app.dart';
import 'package:infini_tv_flutter/presentation/l10n/ui_strings.dart';
import 'fake_ui_controller.dart';

const toggleKey = ValueKey('boot-autostart-switch');

Future<void> openSettings(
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
  await tester.tap(find.byKey(const ValueKey('open-settings')));
  await tester.pumpAndSettle();
}

void main() {
  test('UI-BOOT-000 display defaults never opt in', () {
    const state = UiState();
    expect(state.bootAutostart, isFalse);
    expect(state.bootAutostartBusy, isFalse);
  });

  testWidgets('UI-BOOT-001 settings exposes opt-in switch', (tester) async {
    await openSettings(tester, FakeUiController());
    final toggle = find.byKey(toggleKey);
    expect(toggle, findsOneWidget);
    expect(tester.widget<SwitchListTile>(toggle).value, isFalse);
  });

  testWidgets('UI-BOOT-002 both values delegate; state remains authoritative', (
    tester,
  ) async {
    final controller = FakeUiController();
    await openSettings(tester, controller);
    final toggle = find.byKey(toggleKey);
    await tester.tap(toggle);
    await tester.pumpAndSettle();
    expect(controller.selectedBootAutostart, isTrue);
    expect(tester.widget<SwitchListTile>(toggle).value, isFalse);
    controller.state.value = const UiState(
      language: UiLanguage.en,
      pairing: PairingUi(phase: PairingPhase.error),
      bootAutostart: true,
    );
    await tester.pumpAndSettle();
    expect(tester.widget<SwitchListTile>(toggle).value, isTrue);
    await tester.tap(toggle);
    await tester.pumpAndSettle();
    expect(controller.selectedBootAutostart, isFalse);
    expect(controller.calls, ['boot:true', 'boot:false']);
    expect(tester.widget<SwitchListTile>(toggle).value, isTrue);
  });

  testWidgets('UI-BOOT-003 busy disables changes without losing saved value', (
    tester,
  ) async {
    final controller = FakeUiController(
      const UiState(
        language: UiLanguage.en,
        pairing: PairingUi(phase: PairingPhase.error),
        bootAutostart: true,
        bootAutostartBusy: true,
      ),
    );
    await openSettings(tester, controller);
    final toggle = find.byKey(toggleKey);
    expect(tester.widget<SwitchListTile>(toggle).onChanged, isNull);
    expect(tester.widget<SwitchListTile>(toggle).value, isTrue);
    await tester.tap(toggle);
    await tester.pump();
    expect(controller.calls, isEmpty);
    controller.state.value = const UiState(
      language: UiLanguage.en,
      pairing: PairingUi(phase: PairingPhase.error),
      bootAutostart: true,
    );
    await tester.pumpAndSettle();
    expect(tester.widget<SwitchListTile>(toggle).onChanged, isNotNull);
    await tester.tap(toggle);
    await tester.pumpAndSettle();
    expect(controller.calls, ['boot:false']);
  });

  testWidgets('UI-BOOT-004 failed action keeps value and permits retry', (
    tester,
  ) async {
    final controller =
        FakeUiController()
          ..onBootAutostart = (_) async => throw StateError('fixture failure');
    await openSettings(tester, controller);
    await tester.tap(find.byKey(toggleKey));
    await tester.pumpAndSettle();
    expect(
      find.text(const UiStrings(UiLanguage.en).text(UiText.actionError)),
      findsOneWidget,
    );
    expect(controller.state.value.bootAutostart, isFalse);
    controller.onBootAutostart = null;
    await tester.tap(find.byKey(toggleKey));
    await tester.pumpAndSettle();
    expect(controller.calls, ['boot:true', 'boot:true']);
    expect(tester.takeException(), isNull);
  });

  testWidgets('UI-BOOT-005 DPAD reaches switch and Select delegates', (
    tester,
  ) async {
    final controller = FakeUiController();
    await openSettings(tester, controller);
    for (var i = 0; i < 3; i++) {
      await tester.sendKeyEvent(LogicalKeyboardKey.arrowDown);
      await tester.pumpAndSettle();
    }
    await tester.sendKeyEvent(LogicalKeyboardKey.select);
    await tester.pumpAndSettle();
    expect(controller.calls, ['boot:true']);
    await tester.sendKeyEvent(LogicalKeyboardKey.escape);
    await tester.pumpAndSettle();
    expect(FocusManager.instance.primaryFocus?.debugLabel, 'settings');
  });

  testWidgets('UI-BOOT-006 pending request rejects duplicate activation', (
    tester,
  ) async {
    final gate = Completer<void>();
    addTearDown(() {
      if (!gate.isCompleted) gate.complete();
    });
    final controller = FakeUiController()..onBootAutostart = (_) => gate.future;
    await openSettings(tester, controller);
    await tester.tap(find.byKey(toggleKey));
    await tester.pump();
    await tester.tap(find.byKey(toggleKey));
    await tester.pump();
    expect(controller.calls, ['boot:true']);
    gate.complete();
    await tester.pumpAndSettle();
  });

  const labels = {
    UiLanguage.zh: '开机自动启动',
    UiLanguage.en: 'Start on boot',
    UiLanguage.ru: 'Запуск при включении',
  };
  for (final language in UiLanguage.values) {
    for (final size in [
      const Size(1080, 1920),
      const Size(1920, 1080),
      const Size(360, 640),
    ]) {
      testWidgets('UI-BOOT-LAYOUT-${language.name}-${size.width}', (
        tester,
      ) async {
        final controller = FakeUiController(
          UiState(
            language: language,
            pairing: const PairingUi(phase: PairingPhase.error),
          ),
        );
        await openSettings(tester, controller, size: size);
        final toggle = find.byKey(toggleKey);
        await tester.ensureVisible(toggle);
        await tester.pumpAndSettle();
        expect(find.text(labels[language]!), findsOneWidget);
        final bounds = tester.getRect(toggle);
        final label = tester.getRect(find.text(labels[language]!));
        expect(bounds.contains(label.topLeft), isTrue);
        expect(bounds.contains(label.bottomRight), isTrue);
        expect(tester.takeException(), isNull);
      });
    }
  }
}
