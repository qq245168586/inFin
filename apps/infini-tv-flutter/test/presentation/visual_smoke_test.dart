import 'dart:io';
import 'dart:ui' as ui;
import 'package:flutter/material.dart';
import 'package:flutter/rendering.dart';
import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:infini_tv_flutter/presentation/infini_tv_app.dart';
import 'package:infini_tv_flutter/presentation/l10n/ui_strings.dart';
import 'fake_ui_controller.dart';

// Optional host-font renders are diagnostic artifacts, never baseline goldens.
const output = String.fromEnvironment('UI_SCREENSHOT_DIR');
const hostFont = String.fromEnvironment('UI_FONT_PATH');

void main() {
  setUpAll(() async {
    if (hostFont.isNotEmpty) {
      final bytes = ByteData.sublistView(await File(hostFont).readAsBytes());
      for (final family in ['Roboto', 'Ahem']) {
        final loader = FontLoader(family)..addFont(Future.value(bytes));
        await loader.load();
      }
      final icons = FontLoader('MaterialIcons')
        ..addFont(rootBundle.load('fonts/MaterialIcons-Regular.otf'));
      await icons.load();
    }
  });
  for (final scenario in [
    'pairing',
    'schedule',
    'plan',
    'settings',
    'version',
    'packages',
    'connection',
    'update',
    'empty',
    'sync-error',
  ]) {
    for (final viewport in ['portrait', 'landscape', 'phone-ru']) {
      testWidgets('UI-VISUAL-$scenario-$viewport', (tester) async {
        final language = viewport == 'phone-ru' ? UiLanguage.ru : UiLanguage.en;
        final strings = UiStrings(language);
        final size = switch (viewport) {
          'portrait' => const Size(1080, 1920),
          'landscape' => const Size(1920, 1080),
          _ => const Size(360, 640),
        };
        tester.view.physicalSize = size;
        tester.view.devicePixelRatio = 1;
        addTearDown(tester.view.resetPhysicalSize);
        addTearDown(tester.view.resetDevicePixelRatio);
        final state = UiState(
          language: language,
          surface: switch (scenario) {
            'schedule' || 'empty' || 'sync-error' => UiSurface.schedule,
            'plan' => UiSurface.coursePlan,
            _ => UiSurface.pairing,
          },
          device: const DeviceUi(
            id: 'TEST-DEVICE',
            version: '0.1.0',
            screenNumber: 1,
            venue: 'Test venue',
          ),
          pairing: const PairingUi(
            phase: PairingPhase.ready,
            code: 'TEST123',
            qrPayload: 'https://example.invalid/test-pair',
          ),
          schedule: ScheduleUi(
            date: DateTime(2026, 11, 19),
            phase:
                scenario == 'empty'
                    ? LoadPhase.empty
                    : scenario == 'sync-error'
                    ? LoadPhase.error
                    : LoadPhase.ready,
            courses:
                ['empty', 'sync-error'].contains(scenario)
                    ? const []
                    : testCourses,
          ),
          packages: const PackagesUi(
            phase: LoadPhase.ready,
            items: [
              PackageUi(
                id: 'test',
                label: 'Test build',
                version: '0.1.0',
                sizeBytes: 10485760,
                isCurrent: true,
              ),
              PackageUi(
                id: 'test2',
                label: 'Isolated candidate',
                version: '0.2.0',
                sizeBytes: 12582912,
                canInstall: true,
              ),
            ],
          ),
          coursePlan: CoursePlanUi(
            title: 'Strength and conditioning',
            sections: [
              for (var index = 0; index < 8; index++)
                PlanSectionUi(
                  title: 'Section ${index + 1}',
                  items: [
                    'Squat / 45 seconds',
                    'Recovery / 15 seconds',
                    'Press / 45 seconds',
                  ],
                ),
            ],
          ),
          update:
              scenario == 'update'
                  ? const UpdateUi(
                    phase: UpdatePhase.permissionRequired,
                    version: '0.2.0',
                    progress: 1,
                    canInstall: true,
                    canOpenPermission: true,
                    canDismiss: true,
                  )
                  : const UpdateUi(),
        );
        final controller = FakeUiController(state);
        addTearDown(controller.state.dispose);
        final boundaryKey = GlobalKey();
        await tester.pumpWidget(
          RepaintBoundary(
            key: boundaryKey,
            child: InfiniTvApp(controller: controller),
          ),
        );
        await tester.pumpAndSettle();
        if ([
          'settings',
          'version',
          'packages',
          'connection',
        ].contains(scenario)) {
          await tester.tap(find.byKey(const ValueKey('open-settings')));
          await tester.pumpAndSettle();
          if (scenario != 'settings') {
            await tester.tap(
              find.text(
                strings.text(switch (scenario) {
                  'version' => UiText.versionInfo,
                  'packages' => UiText.packageList,
                  _ => UiText.connectionSettings,
                }),
              ),
            );
            await tester.pumpAndSettle();
          }
        }
        expect(tester.takeException(), isNull);
        if (output.isNotEmpty) {
          final boundary =
              boundaryKey.currentContext!.findRenderObject()!
                  as RenderRepaintBoundary;
          await tester.runAsync(() async {
            final image = await boundary.toImage();
            final bytes = await image.toByteData(
              format: ui.ImageByteFormat.png,
            );
            File(
              '$output/$scenario-$viewport.png',
            ).writeAsBytesSync(bytes!.buffer.asUint8List());
            image.dispose();
          });
        }
      });
    }
  }
}
