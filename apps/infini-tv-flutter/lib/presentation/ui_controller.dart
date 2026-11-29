import 'package:flutter/foundation.dart';

import 'l10n/ui_text.dart';

export 'l10n/ui_text.dart';
export 'l10n/ui_arguments.dart';

/// Display-only contract. The application adapter owns IO, session authority,
/// validation against server policy, and native playback. No demo defaults.
abstract class UiController {
  ValueListenable<UiState> get state;
  Future<void> refreshPairing();
  Future<void> refreshSchedule();
  Future<void> previewCourse(String courseId);
  Future<void> loadPackages();
  Future<void> selectPackage(String packageId);
  Future<void> installDownloadedUpdate();
  Future<void> openInstallPermission();
  Future<void> dismissUpdate();
  Future<void> closeCoursePlan();
  Future<void> requestBack();
  Future<void> saveConfiguration(ConnectionDraft draft);
  Future<void> setLanguage(UiLanguage language);
  Future<void> setBootAutostart(bool enabled);
}

enum UiLanguage { zh, en, ru }

enum UiSurface { pairing, schedule, coursePlan, nativePlayback }

enum LoadPhase { idle, loading, ready, empty, error, offline }

enum PairingPhase { loading, ready, expired, error, offline, assigned }

enum UpdatePhase {
  hidden,
  downloading,
  downloaded,
  installing,
  installed,
  installerFallback,
  systemInstaller,
  permissionRequired,
  error,
}

enum CredentialEdit { preserve, replace, clear }

@immutable
class UiMessage {
  const UiMessage(this.key, [this.arguments = const {}]);
  final UiText key;
  final Map<String, String> arguments;
}

/// Publish a fresh snapshot after every change; collections must not be mutated.
@immutable
class UiState {
  const UiState({
    this.language = UiLanguage.zh,
    this.surface = UiSurface.pairing,
    this.device = const DeviceUi(),
    this.pairing = const PairingUi(),
    this.schedule = const ScheduleUi(),
    this.packages = const PackagesUi(),
    this.update = const UpdateUi(),
    this.coursePlan = const CoursePlanUi(),
    this.configuration = const ConfigurationUi(),
    this.bootAutostart = false,
    this.bootAutostartBusy = false,
  });
  final UiLanguage language;
  final UiSurface surface;
  final DeviceUi device;
  final PairingUi pairing;
  final ScheduleUi schedule;
  final PackagesUi packages;
  final UpdateUi update;
  final CoursePlanUi coursePlan;
  final ConfigurationUi configuration;
  final bool bootAutostart;
  final bool bootAutostartBusy;
}

@immutable
class DeviceUi {
  const DeviceUi({
    this.id = '',
    this.version = '',
    this.screenNumber,
    this.venue = '',
    this.online = true,
  });
  final String id;
  final String version;
  final int? screenNumber;
  final String venue;
  final bool online;
}

@immutable
class PairingUi {
  const PairingUi({
    this.phase = PairingPhase.loading,
    this.code = '',
    this.qrPayload = '',
    this.message,
  });
  final PairingPhase phase;
  final String code;

  /// Opaque payload supplied by runtime; never fabricated or logged by UI.
  final String qrPayload;
  final UiMessage? message;
}

@immutable
class ScheduleUi {
  const ScheduleUi({
    this.phase = LoadPhase.idle,
    this.date,
    this.courses = const [],
    this.completed = 0,
    this.total = 0,
    this.syncing = false,
    this.message,
  });
  final LoadPhase phase;
  final DateTime? date;
  final List<CourseUi> courses;
  final int completed;
  final int total;
  final bool syncing;
  final UiMessage? message;
}

@immutable
class CourseUi {
  const CourseUi({
    required this.id,
    this.name = '',
    this.number = '',
    this.topic = '',
    this.description = '',
    this.logoBytes,
    this.logoText = '',
    this.sets = '',
    this.work = '',
    this.rest = '',
    this.switchText = '',
    this.compactSwitchText = '',
  });
  final String id;
  final String name;
  final String number;
  final String topic;
  final String description;

  /// Runtime-resolved local/cached image bytes; UI never fetches course assets.
  final Uint8List? logoBytes;
  final String logoText;
  final String sets;
  final String work;
  final String rest;
  final String switchText;
  final String compactSwitchText;
}

@immutable
class PackagesUi {
  const PackagesUi({
    this.phase = LoadPhase.idle,
    this.items = const [],
    this.message,
  });
  final LoadPhase phase;
  final List<PackageUi> items;
  final UiMessage? message;
}

@immutable
class PackageUi {
  const PackageUi({
    required this.id,
    this.label = '',
    this.version = '',
    this.sizeBytes = 0,
    this.updatedAt = '',
    this.isCurrent = false,
    this.canInstall = false,
  });
  final String id;
  final String label;
  final String version;
  final int sizeBytes;
  final String updatedAt;
  final bool isCurrent;

  /// Runtime policy decision, including isolated update-feed authorization.
  final bool canInstall;
}

@immutable
class UpdateUi {
  const UpdateUi({
    this.phase = UpdatePhase.hidden,
    this.version = '',
    this.progress,
    this.message,
    this.canOpenPermission = false,
    this.canInstall = false,
    this.canDismiss = false,
  });
  final UpdatePhase phase;
  final String version;

  /// Fraction 0..1. Null means indeterminate, not a fabricated zero.
  final double? progress;
  final UiMessage? message;
  final bool canOpenPermission;
  final bool canInstall;
  final bool canDismiss;
}

@immutable
class CoursePlanUi {
  const CoursePlanUi({this.title = '', this.sections = const [], this.message});
  final String title;
  final List<PlanSectionUi> sections;
  final UiMessage? message;
}

@immutable
class PlanSectionUi {
  const PlanSectionUi({this.title = '', this.items = const []});
  final String title;
  final List<String> items;
}

@immutable
class ConfigurationUi {
  const ConfigurationUi({
    this.httpsApiBase = '',
    this.wssBroker = '',
    this.mqttUsername = '',
    this.hasStoredPassword = false,
    this.saving = false,
    this.message,
  });
  final String httpsApiBase;
  final String wssBroker;
  final String mqttUsername;

  /// Secret values never travel back to a display snapshot.
  final bool hasStoredPassword;
  final bool saving;
  final UiMessage? message;
}

@immutable
class ConnectionDraft {
  const ConnectionDraft({
    required this.httpsApiBase,
    required this.wssBroker,
    this.mqttUsername = '',
    this.password = '',
    this.credentialEdit = CredentialEdit.preserve,
  });
  final String httpsApiBase;
  final String wssBroker;
  final String mqttUsername;
  final String password;
  final CredentialEdit credentialEdit;
}
