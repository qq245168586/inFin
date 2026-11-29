import 'package:flutter/foundation.dart';
import 'package:infini_tv_flutter/presentation/ui_controller.dart';

/// Test-only fake. Never imported by application composition.
class FakeUiController implements UiController {
  FakeUiController([
    UiState initial = const UiState(
      language: UiLanguage.en,
      pairing: PairingUi(
        phase: PairingPhase.ready,
        code: 'TEST-ONLY',
        qrPayload: 'https://example.invalid/pair/test',
      ),
    ),
  ]) : state = ValueNotifier(initial);
  @override
  final ValueNotifier<UiState> state;
  final calls = <String>[];
  ConnectionDraft? savedDraft;
  UiLanguage? selectedLanguage;
  bool? selectedBootAutostart;
  Future<void> Function(bool)? onBootAutostart;
  @override
  Future<void> refreshPairing() async => calls.add('pairing');
  @override
  Future<void> refreshSchedule() async => calls.add('schedule');
  @override
  Future<void> previewCourse(String courseId) async =>
      calls.add('preview:$courseId');
  @override
  Future<void> loadPackages() async => calls.add('packages');
  @override
  Future<void> selectPackage(String packageId) async =>
      calls.add('package:$packageId');
  @override
  Future<void> installDownloadedUpdate() async => calls.add('install');
  @override
  Future<void> openInstallPermission() async => calls.add('permission');
  @override
  Future<void> dismissUpdate() async => calls.add('dismiss');
  @override
  Future<void> closeCoursePlan() async => calls.add('close-plan');
  @override
  Future<void> requestBack() async => calls.add('back');
  @override
  Future<void> saveConfiguration(ConnectionDraft draft) async {
    savedDraft = draft;
    calls.add('save');
  }

  @override
  Future<void> setLanguage(UiLanguage language) async {
    selectedLanguage = language;
    calls.add('language');
  }

  @override
  Future<void> setBootAutostart(bool enabled) async {
    selectedBootAutostart = enabled;
    calls.add('boot:$enabled');
    await onBootAutostart?.call(enabled);
  }
}

const testCourses = [
  CourseUi(
    id: 'a',
    number: '01',
    topic: 'STRENGTH',
    name: 'Full body strength',
    description: 'Fixture course description',
    logoText: 'INFINI',
    sets: '3',
    work: '45s',
    rest: '15s',
    switchText: '30s',
  ),
  CourseUi(
    id: 'b',
    number: '02',
    topic: 'CONDITIONING',
    name: 'Endurance',
    description: 'Fixture course description',
    logoText: 'INFINI',
    sets: '4',
    work: '40s',
    rest: '20s',
    switchText: '60s',
  ),
  CourseUi(
    id: 'c',
    number: '03',
    topic: 'RECOVERY',
    name: 'Mobility',
    logoText: 'INFINI',
    sets: '2',
    work: '60s',
    rest: '10s',
    switchText: '15s',
  ),
];
