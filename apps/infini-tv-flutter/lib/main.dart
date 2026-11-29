import 'dart:async';
import 'dart:io';
import 'dart:ui';

import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:tv_contracts/tv_contracts.dart';
import 'package:tv_infrastructure/tv_infrastructure.dart';

import 'application/application_controller.dart';
import 'platform/generated/playback.g.dart';
import 'presentation/infini_tv_app.dart';

Future<void> main() async {
  WidgetsFlutterBinding.ensureInitialized();
  await SystemChrome.setEnabledSystemUIMode(SystemUiMode.immersiveSticky);
  final api = NativePlaybackApi();
  final capabilities = await api.getCapabilities();
  final controller = ApplicationController(
    capabilities: capabilities,
    store: JsonStore(Directory('${capabilities.supportDirectory}/state')),
    nativeApi: api,
  );
  FlutterError.onError = (details) {
    unawaited(
      controller.report(
        DiagnosticType.valueCrash,
        'FLUTTER_FRAME',
        'Flutter rendering error',
      ),
    );
    FlutterError.presentError(details);
  };
  PlatformDispatcher.instance.onError = (error, stack) {
    unawaited(
      controller.report(
        DiagnosticType.valueCrash,
        'DART_UNHANDLED',
        'Unhandled Dart error',
      ),
    );
    return true;
  };
  runApp(InfiniTvApp(controller: controller));
  try {
    await controller.initialize();
  } catch (_) {
    await controller.report(
      DiagnosticType.valueApiError,
      'BOOTSTRAP',
      'Application initialization failed',
    );
    controller.state.value = UiState(
      device: DeviceUi(
        id: capabilities.deviceId,
        version: capabilities.appVersion,
        online: false,
      ),
      pairing: const PairingUi(
        phase: PairingPhase.error,
        message: UiMessage(UiText.pairingError),
      ),
    );
  }
}
