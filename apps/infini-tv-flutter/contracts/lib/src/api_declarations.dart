// Generated from contracts/tv_define.yaml. DO NOT EDIT.

import 'tv_define.dart';

abstract final class ApiDeclarations {
  static const dailyBundle = DailyBundleApi.path;
  static const dailyChecksum = DailyChecksumApi.path;
  static const scheduleBundle = ScheduleBundleApi.path;
  static const currentSession = CurrentSessionApi.path;
  static const bindScreen = BindScreenApi.path;
  static const screenHeartbeat = ScreenHeartbeatApi.path;
  static const appPackages = AppPackagesApi.path;
  static const diagnostics = DiagnosticsApi.path;
}

abstract final class ApiHeaders {
  static const client = Headers.client;
  static const appVersion = Headers.appVersion;
  static const deviceId = Headers.deviceId;
  static const screenNumber = Headers.screenNumber;
  static const mediaIntent = Headers.mediaIntent;
  static const mediaChecksum = Headers.mediaChecksum;
  static const namespace = Headers.namespace;
  static const pairToken = Headers.pairToken;
  static const logId = Headers.logId;
}

  // API-DAILY-BUNDLE: DailyBundle shared Dart request declaration; the shared adapter owns URI parameter encoding, never concatenate query strings.
abstract final class DailyBundleApi {
  static const method = "GET";
  static const path = "/tv/daily-bundle";
  static const bodyEncoding = "none";
  static const queryDate = Query.date;
  static const queryTimeZone = Query.timeZone;
  static const queryAccountNamespace = Query.accountNamespace;
  static const queryDeviceId = Query.deviceId;
  static const queryScreenNumber = Query.screenNumber;
  static const headersClient = Headers.client;
  static const headersAppVersion = Headers.appVersion;
  static const responseDate = BundleFields.date;
  static const responseChecksum = BundleFields.checksum;
  static const responseResources = BundleFields.resources;
  static const responseSchedules = BundleFields.schedules;
  static const responseSchedule = BundleFields.schedule;
  static const responseScheduleCount = BundleFields.scheduleCount;
  static const responseCourseScript = BundleFields.courseScript;
  static const responseCoursePlan = BundleFields.coursePlan;
  static const responseContentChecksum = BundleFields.contentChecksum;
}

  // API-DAILY-CHECKSUM: DailyChecksum shared Dart request declaration; the shared adapter owns URI parameter encoding, never concatenate query strings.
abstract final class DailyChecksumApi {
  static const method = "GET";
  static const path = "/tv/daily-checksum";
  static const bodyEncoding = "none";
  static const queryDate = Query.date;
  static const queryTimeZone = Query.timeZone;
  static const queryAccountNamespace = Query.accountNamespace;
  static const queryDeviceId = Query.deviceId;
  static const queryScreenNumber = Query.screenNumber;
  static const headersClient = Headers.client;
  static const headersAppVersion = Headers.appVersion;
  static const responseDate = BundleFields.date;
  static const responseChecksum = BundleFields.checksum;
  static const responseResources = BundleFields.resources;
  static const responseSchedules = BundleFields.schedules;
  static const responseSchedule = BundleFields.schedule;
  static const responseScheduleCount = BundleFields.scheduleCount;
  static const responseCourseScript = BundleFields.courseScript;
  static const responseCoursePlan = BundleFields.coursePlan;
  static const responseContentChecksum = BundleFields.contentChecksum;
}

  // API-SCHEDULE-BUNDLE: ScheduleBundle shared Dart request declaration; the shared adapter owns URI parameter encoding, never concatenate query strings.
abstract final class ScheduleBundleApi {
  static const method = "GET";
  static const path = "/tv/schedule-bundle";
  static const bodyEncoding = "none";
  static const queryScheduleId = Query.scheduleId;
  static const headersClient = Headers.client;
  static const headersAppVersion = Headers.appVersion;
  static const responseDate = BundleFields.date;
  static const responseChecksum = BundleFields.checksum;
  static const responseResources = BundleFields.resources;
  static const responseSchedules = BundleFields.schedules;
  static const responseSchedule = BundleFields.schedule;
  static const responseScheduleCount = BundleFields.scheduleCount;
  static const responseCourseScript = BundleFields.courseScript;
  static const responseCoursePlan = BundleFields.coursePlan;
  static const responseContentChecksum = BundleFields.contentChecksum;
}

  // API-CURRENT-SESSION: CurrentSession shared Dart request declaration; the shared adapter owns URI parameter encoding, never concatenate query strings.
abstract final class CurrentSessionApi {
  static const method = "GET";
  static const path = "/tv/playback-sessions/current";
  static const bodyEncoding = "none";
  static const queryAccountNamespace = Query.accountNamespace;
  static const queryDeviceId = Query.deviceId;
  static const queryScreenNumber = Query.screenNumber;
  static const headersClient = Headers.client;
  static const headersAppVersion = Headers.appVersion;
  static const responseData = CurrentFields.data;
  static const responseSession = CurrentFields.session;
  static const responseServerNowMs = CurrentFields.serverNowMs;
  static const responseId = CurrentFields.id;
  static const responseSessionId = CurrentFields.sessionId;
  static const responseState = CurrentFields.state;
  static const responseVersion = CurrentFields.version;
  static const responseScheduleId = CurrentFields.scheduleId;
  static const responseCourseId = CurrentFields.courseId;
  static const responseBundleChecksum = CurrentFields.bundleChecksum;
  static const responseServerStartAtMs = CurrentFields.serverStartAtMs;
  static const responsePausedAccumulatedMs = CurrentFields.pausedAccumulatedMs;
  static const responsePausedAtMs = CurrentFields.pausedAtMs;
  static const responseEndedAtMs = CurrentFields.endedAtMs;
  static const responseTerminatedAtMs = CurrentFields.terminatedAtMs;
}

  // API-BIND-SCREEN: BindScreen shared Dart request declaration; the shared adapter owns URI parameter encoding, never concatenate query strings.
abstract final class BindScreenApi {
  static const method = "POST";
  static const path = "/tv/screens/bind";
  static const bodyEncoding = "json";
  static const headersClient = Headers.client;
  static const headersAppVersion = Headers.appVersion;
  static const bodyAccountNamespace = ScreenStatusFields.accountNamespace;
  static const bodyDeviceId = ScreenStatusFields.deviceId;
  static const bodyScreenNumber = ScreenStatusFields.screenNumber;
  static const bodyPairToken = ScreenStatusFields.pairToken;
  static const bodyMqttClientId = ScreenStatusFields.mqttClientId;
  static const bodyAppVersion = ScreenStatusFields.appVersion;
  static const bodyPlaybackState = ScreenStatusFields.playbackState;
  static const bodyActiveScheduleId = ScreenStatusFields.activeScheduleId;
  static const bodyPreviewMode = ScreenStatusFields.previewMode;
  static const bodyPlaybackSessionId = ScreenStatusFields.playbackSessionId;
  static const bodySessionVersion = ScreenStatusFields.sessionVersion;
  static const bodyBundleChecksum = ScreenStatusFields.bundleChecksum;
  static const bodyPlaybackElapsedMs = ScreenStatusFields.playbackElapsedMs;
  static const bodyUpdateState = ScreenStatusFields.updateState;
  static const bodyUpdateTargetVersion = ScreenStatusFields.updateTargetVersion;
  static const bodyUpdateProgressPercent = ScreenStatusFields.updateProgressPercent;
  static const bodyUpdateMessage = ScreenStatusFields.updateMessage;
  static const bodyCacheBytes = ScreenStatusFields.cacheBytes;
  static const bodyCacheFileCount = ScreenStatusFields.cacheFileCount;
  static const bodyCacheUpdatedAt = ScreenStatusFields.cacheUpdatedAt;
  static const bodyPlatform = ScreenStatusFields.platform;
  static const responseData = RegistrationFields.data;
  static const responseAccountNamespace = RegistrationFields.accountNamespace;
  static const responseScreenNumber = RegistrationFields.screenNumber;
  static const responseDeviceId = RegistrationFields.deviceId;
  static const responseOnline = RegistrationFields.online;
  static const responseServerNowMs = RegistrationFields.serverNowMs;
  static const responseSessionOutdated = RegistrationFields.sessionOutdated;
  static const responseSession = RegistrationFields.session;
}

  // API-SCREEN-HEARTBEAT: ScreenHeartbeat shared Dart request declaration; the shared adapter owns URI parameter encoding, never concatenate query strings.
abstract final class ScreenHeartbeatApi {
  static const method = "POST";
  static const path = "/tv/screens/heartbeat";
  static const bodyEncoding = "json";
  static const headersClient = Headers.client;
  static const headersAppVersion = Headers.appVersion;
  static const bodyAccountNamespace = ScreenStatusFields.accountNamespace;
  static const bodyDeviceId = ScreenStatusFields.deviceId;
  static const bodyScreenNumber = ScreenStatusFields.screenNumber;
  static const bodyPairToken = ScreenStatusFields.pairToken;
  static const bodyMqttClientId = ScreenStatusFields.mqttClientId;
  static const bodyAppVersion = ScreenStatusFields.appVersion;
  static const bodyPlaybackState = ScreenStatusFields.playbackState;
  static const bodyActiveScheduleId = ScreenStatusFields.activeScheduleId;
  static const bodyPreviewMode = ScreenStatusFields.previewMode;
  static const bodyPlaybackSessionId = ScreenStatusFields.playbackSessionId;
  static const bodySessionVersion = ScreenStatusFields.sessionVersion;
  static const bodyBundleChecksum = ScreenStatusFields.bundleChecksum;
  static const bodyPlaybackElapsedMs = ScreenStatusFields.playbackElapsedMs;
  static const bodyUpdateState = ScreenStatusFields.updateState;
  static const bodyUpdateTargetVersion = ScreenStatusFields.updateTargetVersion;
  static const bodyUpdateProgressPercent = ScreenStatusFields.updateProgressPercent;
  static const bodyUpdateMessage = ScreenStatusFields.updateMessage;
  static const bodyCacheBytes = ScreenStatusFields.cacheBytes;
  static const bodyCacheFileCount = ScreenStatusFields.cacheFileCount;
  static const bodyCacheUpdatedAt = ScreenStatusFields.cacheUpdatedAt;
  static const bodyPlatform = ScreenStatusFields.platform;
  static const responseData = RegistrationFields.data;
  static const responseAccountNamespace = RegistrationFields.accountNamespace;
  static const responseScreenNumber = RegistrationFields.screenNumber;
  static const responseDeviceId = RegistrationFields.deviceId;
  static const responseOnline = RegistrationFields.online;
  static const responseServerNowMs = RegistrationFields.serverNowMs;
  static const responseSessionOutdated = RegistrationFields.sessionOutdated;
  static const responseSession = RegistrationFields.session;
}

  // API-APP-PACKAGES: AppPackages shared Dart request declaration; the shared adapter owns URI parameter encoding, never concatenate query strings.
abstract final class AppPackagesApi {
  static const method = "GET";
  static const path = "/app-packages";
  static const bodyEncoding = "none";
  static const queryPlatform = Query.platform;
  static const headersClient = Headers.client;
  static const headersAppVersion = Headers.appVersion;
  static const responseData = PackageFields.data;
  static const responseId = PackageFields.id;
  static const responseVersion = PackageFields.version;
  static const responseLabel = PackageFields.label;
  static const responseFilename = PackageFields.filename;
  static const responseDownloadPath = PackageFields.downloadPath;
  static const responseChecksum = PackageFields.checksum;
  static const responseSizeBytes = PackageFields.sizeBytes;
  static const responseUpdateTime = PackageFields.updateTime;
}

  // API-DIAGNOSTICS: Diagnostics shared Dart request declaration; the shared adapter owns URI parameter encoding, never concatenate query strings.
abstract final class DiagnosticsApi {
  static const method = "POST";
  static const path = "/tv/diagnostics";
  static const bodyEncoding = "ndjson-file";
  static const headersClient = Headers.client;
  static const headersAppVersion = Headers.appVersion;
  static const headersDeviceId = Headers.deviceId;
  static const headersNamespace = Headers.namespace;
  static const headersScreenNumber = Headers.screenNumber;
  static const headersPairToken = Headers.pairToken;
  static const headersLogId = Headers.logId;
  static const bodyId = DiagnosticFields.id;
  static const bodyType = DiagnosticFields.type;
  static const bodyCode = DiagnosticFields.code;
  static const bodyMessage = DiagnosticFields.message;
  static const bodyTime = DiagnosticFields.time;
  static const bodyContext = DiagnosticFields.context;
  static const bodyDeviceId = DiagnosticFields.deviceId;
  static const bodyAccountNamespace = DiagnosticFields.accountNamespace;
  static const bodyScreenNumber = DiagnosticFields.screenNumber;
  static const bodyAppVersion = DiagnosticFields.appVersion;
  static const bodyLogId = DiagnosticFields.logId;
  static const bodyData = DiagnosticFields.data;
  static const responseId = DiagnosticFields.id;
  static const responseType = DiagnosticFields.type;
  static const responseCode = DiagnosticFields.code;
  static const responseMessage = DiagnosticFields.message;
  static const responseTime = DiagnosticFields.time;
  static const responseContext = DiagnosticFields.context;
  static const responseDeviceId = DiagnosticFields.deviceId;
  static const responseAccountNamespace = DiagnosticFields.accountNamespace;
  static const responseScreenNumber = DiagnosticFields.screenNumber;
  static const responseAppVersion = DiagnosticFields.appVersion;
  static const responseLogId = DiagnosticFields.logId;
  static const responseData = DiagnosticFields.data;
}
