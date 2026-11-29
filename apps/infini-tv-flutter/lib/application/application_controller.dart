import 'dart:async';
import 'dart:convert';
import 'dart:io';

import 'package:flutter/foundation.dart';
import 'package:flutter/services.dart';
import 'package:tv_contracts/tv_contracts.dart';
import 'package:tv_infrastructure/tv_infrastructure.dart';
import 'package:tv_playback/tv_playback.dart' as playback;
import 'package:tv_runtime/tv_runtime.dart';

import '../platform/generated/playback.g.dart' as native;
import '../presentation/ui_controller.dart';
import 'app_configuration.dart';
import 'native_plan_mapper.dart';
import 'runtime_ports.dart';
import 'session_codec.dart';
import 'update_coordinator.dart';

/// One composition owner per Flutter engine. Pages receive a projection, never
/// a network client or a second session owner.
class ApplicationController extends UiController
    implements native.PlaybackEvents {
  ApplicationController({
    required this.capabilities,
    required this.store,
    required this.nativeApi,
    this.gatewayFactory,
    this.mqttWire,
  });
  final native.NativeCapabilities capabilities;
  final JsonStore store;
  final native.NativePlaybackApi nativeApi;
  final ApiGateway Function(AppConfiguration, ApiIdentity Function())?
  gatewayFactory;
  final MqttWire? mqttWire;
  @override
  final ValueNotifier<UiState> state = ValueNotifier<UiState>(const UiState());
  AppConfiguration? _configuration;
  ApiGateway? _gateway;
  AppRuntimePorts? _ports;
  TvRuntime? _runtime;
  MqttTransport? _mqtt;
  DiagnosticSpool? _diagnostics;
  DeviceIdentity? _initialIdentity;
  StreamSubscription<RuntimeSnapshot>? _subscription;
  Timer? _presenceTimer;
  Timer? _finishTimer;
  var _configurationEpoch = 0;
  var _nativeRevision = 0;
  var _nativeIntent = 0;
  var _bindingIntent = 0;
  var _networkRevision = 0;
  bool? _networkAvailable;
  Future<void>? _mqttAttempt;
  bool _presenceBusy = false;
  var _completed = 0;
  var _total = 0;
  var _mqttConnected = false;
  var _disposed = false;
  String? _nativeSession;
  String? _nativeSignature;
  String? _mqttNamespace;
  ({int intent, int bindingGeneration, RuntimeSession? baseline})? _localPreview;
  Future<void> _nativeQueue = Future.value();
  UiLanguage _language = UiLanguage.zh;
  UiSurface? _explicitSurface;
  CoursePlanUi _coursePlan = const CoursePlanUi();
  PackagesUi _packages = const PackagesUi();
  UpdateUi _update = const UpdateUi();
  UiMessage? _configurationMessage;
  UpdateCoordinator? _updater;
  final Map<String, Map<String, Object?>> _packageRecords = {};
  bool _saving = false;
  int? _orientationScreen;
  native.NativePlaybackAssets? _audioAssets;
  bool _bootAutostart = false;
  bool _bootAutostartBusy = false;
  var _packageRequest = 0;
  final _compiled = <CourseRecord, playback.PlaybackPlan>{};
  final _logos = <String, Uint8List>{};
  final _loadingLogos = <String>{};

  String get _deviceId =>
      _ports?.currentDeviceIdentity?.deviceId ??
      _initialIdentity?.deviceId ??
      capabilities.deviceId.trim().toUpperCase();

  Future<void> initialize() async {
    native.PlaybackEvents.setUp(this);
    _initialIdentity = await AppRuntimePorts.loadIdentity(
      store,
      capabilities.deviceId,
    );
    _diagnostics = DiagnosticSpool(
      root: Directory('${capabilities.supportDirectory}/diagnostics'),
      redactor: DiagnosticRedactor(secrets: [_initialIdentity!.pairToken]),
    );
    try {
      _audioAssets = await nativeApi.getPlaybackAssets();
      _bootAutostart = await nativeApi.getBootAutostartEnabled();
    } catch (_) {
      await report(
        DiagnosticType.valuePlaybackError,
        'NATIVE_CAPABILITIES',
        'Optional playback assets or boot preference unavailable',
      );
    }
    final crash = await nativeApi.readNativeCrash();
    if (crash != null) {
      // Acknowledge only after the durable upload spool accepts the crash.
      await _diagnostics!.append({
        DiagnosticFields.type: DiagnosticType.valueCrash.wireValue,
        DiagnosticFields.code: 'NATIVE_CRASH',
        DiagnosticFields.message: 'Native host crashed',
        DiagnosticFields.context: jsonDecode(crash),
        DiagnosticFields.deviceId: _deviceId,
        DiagnosticFields.appVersion: capabilities.appVersion,
      });
      await nativeApi.clearNativeCrash(crash);
    }
    final preferences = await store.read(ApplicationFields.locale);
    final savedLanguage = preferences?[ApplicationFields.language];
    _language = UiLanguage.values.firstWhere(
      (value) => value.name == savedLanguage,
      orElse: () => UiLanguage.zh,
    );
    final saved = await store.read(ApplicationFields.configuration);
    if (saved != null) {
      try {
        _configuration = AppConfiguration.restore(
          saved,
          environment: AppConfiguration.fromEnvironment(),
        );
      } on FormatException {
        _configurationMessage = const UiMessage(UiText.invalidHttps);
      }
    }
    _configuration ??= AppConfiguration.fromEnvironment();
    if (_configuration != null) await _connect(_configuration!);
    _publish();
  }

  Future<void> _disconnect() async {
    ++_bindingIntent;
    _mqttAttempt = null;
    _presenceBusy = false;
    _updater?.cancel();
    _updater = null;
    _packageRecords.clear();
    _presenceTimer?.cancel();
    _finishTimer?.cancel();
    await _subscription?.cancel();
    _subscription = null;
    await _runtime?.dispose();
    _runtime = null;
    await _mqtt?.close();
    _mqtt = null;
    _gateway?.close();
    _gateway = null;
    _mqttConnected = false;
    _mqttNamespace = null;
    _compiled.clear();
    _logos.clear();
    _loadingLogos.clear();
    await _closeNative();
  }

  Future<void> _connect(AppConfiguration configuration) async {
    final epoch = ++_configurationEpoch;
    await _disconnect();
    if (epoch != _configurationEpoch || _disposed) return;
    _configuration = configuration;
    ApiIdentity identity() {
      final device = _ports?.currentDeviceIdentity;
      return ApiIdentity(
        appVersion: capabilities.appVersion,
        deviceId: _deviceId,
        pairToken: device?.pairToken ?? '',
        namespace: device?.binding?.namespace ?? '',
        screenNumber: device?.binding?.screenNumber ?? 0,
        authorization:
            configuration.authorization.isEmpty
                ? null
                : configuration.authorization,
      );
    }

    final gateway =
        gatewayFactory?.call(configuration, identity) ??
        ApiGateway(
          baseUri: configuration.apiBase,
          fallbackBaseUri: configuration.apiFallback,
          headers: identity,
          policy: HttpPolicy.defaults(),
          onFailure:
              (failure, operation) => report(
                failure.kind == ApiFailureKind.network ||
                        failure.kind == ApiFailureKind.timeout
                    ? DiagnosticType.valueNetworkError
                    : DiagnosticType.valueApiError,
                failure.status?.toString() ?? failure.kind.name,
                'API request failed',
                context: {
                  DiagnosticFields.type: failure.kind.name,
                  DiagnosticFields.message: operation,
                },
              ),
        );
    _gateway = gateway;
    _updater = UpdateCoordinator(
      gateway: gateway,
      root: Directory('${capabilities.supportDirectory}/updates'),
      inspect: (path) async => (await nativeApi.inspectApk(path)).accepted,
      install: nativeApi.installApk,
      publish: (update) {
        if (epoch == _configurationEpoch) {
          _update = update;
          _publish();
        }
      },
    );
    final media = MediaCache(
      root: Directory('${capabilities.supportDirectory}/media'),
      download: gateway.media,
      maxPending: TransportPolicy.maxPendingMedia,
    );
    final clientId =
        'flutter-$_deviceId-${DateTime.now().microsecondsSinceEpoch}';
    final ports = AppRuntimePorts(
      store: store,
      gateway: gateway,
      mediaCache: media,
      deviceId: _deviceId,
      appVersion: capabilities.appVersion,
      platform: HttpValues.client,
      clientId: clientId,
      onMediaFailure:
          (source, code) => report(
            DiagnosticType.valueDownloadError,
            code,
            'Local media cache could not be prepared',
            context: {
              MediaFields.url:
                  Uri.tryParse(
                    source,
                  )?.replace(query: '', fragment: '').toString() ??
                  '',
            },
          ),
      onSyncProgress: (completed, total) {
        if (epoch != _configurationEpoch) return;
        _completed = completed;
        _total = total;
        _publish();
      },
    );
    _ports = ports;
    final device = await ports.load();
    if (epoch != _configurationEpoch || _disposed) return;
    _diagnostics = DiagnosticSpool(
      root: Directory('${capabilities.supportDirectory}/diagnostics'),
      redactor: DiagnosticRedactor(
        secrets: [
          configuration.password,
          configuration.authorization,
          device.pairToken,
        ],
      ),
    );
    final runtime = TvRuntime(
      instanceId: clientId,
      ports: RuntimePorts(
        identity: ports,
        current: ports,
        heartbeat: ports,
        schedules: ports,
        offline: ports,
      ),
      clock: StopwatchRuntimeClock(),
      scheduler: const TimerRuntimeScheduler(),
      policy: RuntimePolicy(
        heartbeatInterval: const Duration(
          milliseconds: RuntimeDefaults.heartbeatIntervalMs,
        ),
        checksumInterval: const Duration(
          milliseconds: RuntimeDefaults.checksumIntervalMs,
        ),
        maxHalfRttMs: RuntimeDefaults.maxHalfRttMs,
      ),
    );
    _runtime = runtime;
    _subscription = runtime.watch().listen((snapshot) {
      if (epoch != _configurationEpoch) return;
      _publish();
      _synchronizeMqttScope(snapshot.binding);
      _queuePlayback(snapshot);
    });
    final networkRevision = _networkRevision;
    final initialOnline = await nativeApi.isNetworkAvailable();
    if (epoch != _configurationEpoch || _disposed) return;
    runtime.setOnline(
      networkRevision == _networkRevision
          ? initialOnline
          : _networkAvailable ?? initialOnline,
    );
    await runtime.start();
    if (epoch != _configurationEpoch || _disposed) return;
    final mqtt = MqttTransport(
      endpoint: configuration.broker,
      fallbackEndpoint: configuration.mqttFallback,
      clientId: clientId,
      username:
          configuration.username.isEmpty
              ? device.deviceId
              : configuration.username,
      password: configuration.password,
      scope: MqttScope(
        deviceId: device.deviceId,
        namespace: device.binding?.namespace,
      ),
      maxPayloadBytes: TransportPolicy.maxMqttPayloadBytes,
      wire: mqttWire,
      onConnected: () {
        if (epoch != _configurationEpoch || _disposed) return;
        _mqttConnected = true;
        runtime.current();
        runtime.refresh();
        _publish();
      },
      onFailure: (code) {
        unawaited(
          report(DiagnosticType.valueMqttError, code, 'MQTT transport failure'),
        );
      },
      onEvent: (event) {
        if (epoch == _configurationEpoch) unawaited(_handleEvent(event));
      },
    );
    _mqtt = mqtt;
    _mqttNamespace = device.binding?.namespace;
    await _ensureMqttConnection();
    if (epoch != _configurationEpoch || _disposed) return;
    _presenceTimer = Timer.periodic(
      const Duration(milliseconds: RuntimeDefaults.pairingIntervalMs),
      (_) {
        unawaited(_presence());
        final spool = _diagnostics;
        if (spool != null) {
          unawaited(
            spool.uploadPending(
              DiagnosticUploader(gateway: gateway, identity: identity).upload,
            ),
          );
        }
      },
    );
    await _presence();
    _publish();
  }

  Future<void> _presence() async {
    if (_presenceBusy || _runtime?.snapshot.online != true) return;
    final epoch = _configurationEpoch;
    _presenceBusy = true;
    try {
      await _ensureMqttConnection();
      if (epoch != _configurationEpoch || _disposed) return;
      final ports = _ports;
      final runtime = _runtime;
      final device = ports?.currentDeviceIdentity;
      if (device == null || device.binding != null) return;
      try {
        await _mqtt?.publishPairingPresence(device.pairToken);
      } catch (_) {
        _mqttConnected = false;
      }
      final intent = _bindingIntent;
      final response = await ports!.sendPresence();
      if (epoch == _configurationEpoch &&
          intent == _bindingIntent &&
          runtime == _runtime &&
          ports.currentDeviceIdentity?.binding == null &&
          response.bindingChanged) {
        await runtime?.rebind(response.binding);
      }
    } catch (_) {
      /* HTTPS presence retries independently of the broker. */
    } finally {
      if (epoch == _configurationEpoch) _presenceBusy = false;
      _publish();
    }
  }

  Future<void> _ensureMqttConnection() {
    final mqtt = _mqtt;
    if (mqtt == null ||
        _disposed ||
        _mqttConnected ||
        _runtime?.snapshot.online != true) {
      return Future.value();
    }
    if (_mqttAttempt != null) return _mqttAttempt!;
    final epoch = _configurationEpoch;
    final attempt = () async {
      try {
        await mqtt.connect();
        if (epoch == _configurationEpoch && mqtt == _mqtt && !_disposed) {
          _mqttConnected = true;
        }
      } catch (_) {
        if (epoch == _configurationEpoch) {
          await report(
            DiagnosticType.valueMqttError,
            'MQTT_CONNECT',
            'MQTT connection failed',
          );
        }
      }
    }();
    _mqttAttempt = attempt;
    return attempt.whenComplete(() {
      if (identical(_mqttAttempt, attempt)) _mqttAttempt = null;
    });
  }

  void _synchronizeMqttScope(DeviceBinding? binding) {
    if (_mqtt == null || binding?.namespace == _mqttNamespace) return;
    _mqttNamespace = binding?.namespace;
    unawaited(
      _mqtt!
          .setScope(
            MqttScope(
              deviceId: _deviceId,
              namespace: binding?.namespace,
            ),
          )
          .catchError((Object _) {
            _mqttConnected = false;
            _publish();
          }),
    );
  }

  Future<void> _handleEvent(MqttEvent event) async {
    final runtime = _runtime;
    if (runtime == null) return;
    final data = event.payload;
    final targetScreen = data[MqttFields.screenNumber];
    if (event.type != MqttMessageType.valueAssignScreen &&
        targetScreen != null &&
        SessionCodec.integer(targetScreen) !=
            runtime.snapshot.binding?.screenNumber) {
      return;
    }
    try {
      switch (event.type) {
        case MqttMessageType.valueAssignScreen:
          final intent = ++_bindingIntent;
          final namespace = SessionCodec.text(
            data[MqttFields.accountNamespace] ??
                data[MqttFields.namespace] ??
                data[MqttFields.venueId],
          );
          final binding = DeviceBinding(
            namespace: namespace,
            screenNumber: SessionCodec.integer(targetScreen),
          );
          final registration = await _ports!.registerBinding(binding);
          if (intent != _bindingIntent || runtime != _runtime || _disposed) {
            return;
          }
          if (registration.binding != binding) {
            throw StateError('Binding was not acknowledged');
          }
          await runtime.rebind(binding);
        case MqttMessageType.valueUnbindScreen:
        case MqttMessageType.valueVenueDeleted:
          ++_bindingIntent;
          await runtime.rebind(null);
          _explicitSurface = null;
          await _closeNative();
        case MqttMessageType.valueRefreshChecksum:
          ++_nativeIntent;
          runtime.refresh(force: true);
        case MqttMessageType.valueClearCache:
          await _closeNative();
          await runtime.stop();
          await _ports!.clearMediaCache();
          await runtime.start();
          runtime.refresh(force: true);
        case MqttMessageType.valueShowCoursePlan:
          final plan = data[MqttFields.coursePlan];
          if (plan is Map<String, Object?>) {
            await _closeNative();
            _showPlan(plan, SessionCodec.text(data[MqttFields.courseName]));
          }
        case MqttMessageType.valueTerminateCourse:
          final id = SessionCodec.text(
            data[MqttFields.sessionId] ?? data[MqttFields.playbackSessionId],
          );
          // An old session's delayed terminal hint must not close a new session.
          if (id.isNotEmpty &&
              runtime.snapshot.session != null &&
              id != runtime.snapshot.session!.id) {
            runtime.current();
            return;
          }
          _explicitSurface = null;
          _localPreview = null;
          runtime.sessionHint(
            sessionId: id.isEmpty ? null : id,
            terminal: true,
          );
          await _closeNative();
        case MqttMessageType.valuePreviewCourse:
        case MqttMessageType.valueStartCourse:
        case MqttMessageType.valuePauseCourse:
        case MqttMessageType.valueResumeCourse:
        case MqttMessageType.valueSessionUpdated:
          runtime.sessionHint(
            sessionId: SessionCodec.text(data[MqttFields.sessionId]),
          );
        case MqttMessageType.valueInstallAppUpdate:
          // The legacy TV feed contains a different Android application. Never
          // install its command into this independent app or overwrite the old TV.
          _update = const UpdateUi(
            phase: UpdatePhase.error,
            message: UiMessage(UiText.packageUnavailable),
            canDismiss: true,
          );
          _publish();
        case MqttMessageType.valueTvPairingPresence:
        case MqttMessageType.valueTvUnbound:
          break;
      }
    } catch (_) {
      await report(
        DiagnosticType.valueMqttError,
        'MQTT_APPLY',
        'MQTT event rejected',
      );
    }
  }

  playback.PlaybackPlan _compile(CourseRecord course) {
    return _compiled.putIfAbsent(
      course,
      () => playback.PlaybackCompiler(
        policy: playback.PlaybackPolicy.standard,
      ).compile(
        const playback.CourseJsonCodec().fromJson(
          SessionCodec.object(course.payload[BundleFields.courseScript]),
        ),
        physicalScreen: _runtime!.snapshot.binding!.screenNumber,
      ),
    );
  }

  Map<String, String> _media(CourseRecord course) {
    final value = course.payload[ApplicationFields.localMedia];
    return value is Map
        ? value.map((key, value) => MapEntry(key.toString(), value.toString()))
        : {};
  }

  void _queuePlayback(RuntimeSnapshot captured) {
    _nativeQueue = _nativeQueue
        .then((_) async {
          final runtime = _runtime;
          if (runtime == null ||
              captured.revision != runtime.snapshot.revision) {
            return;
          }
          final snapshot = runtime.snapshot;
          final session = snapshot.session;
          final course = snapshot.course;
          final active =
              snapshot.playback == LocalPlaybackStatus.valuePreview ||
              snapshot.playback == LocalPlaybackStatus.valueRunning ||
              snapshot.playback == LocalPlaybackStatus.valuePaused;
          if (!active || session == null || course == null) {
            if (!_preservesLocalPreview(snapshot)) {
              await _closeNative();
            }
            return;
          }
          final signature =
              '${snapshot.bindingGeneration}:${session.id}:${session.version}:${snapshot.playback.name}:${snapshot.bundle?.checksum}';
          if (signature == _nativeSignature && _nativeSession == session.id) {
            return;
          }
          final compiled = _compile(course);
          // A still-RUNNING server session can outlive its local timeline. Never
          // open its finish page repeatedly on every subsequent heartbeat.
          if (snapshot.playback == LocalPlaybackStatus.valueRunning &&
              snapshot.elapsedMs >=
                  compiled.totalMs + RuntimeDefaults.finishReturnMs) {
            await _closeNative();
            return;
          }
          final intent = ++_nativeIntent;
          _explicitSurface = null;
          _localPreview = null;
          final plan = nativePlan(
            compiled,
            sessionId: session.id,
            revision: ++_nativeRevision,
            elapsedMs: runtime.snapshot.elapsedMs,
            playing: snapshot.playback == LocalPlaybackStatus.valueRunning,
            preview: snapshot.playback == LocalPlaybackStatus.valuePreview,
            showTrainingTime: _debugTime(snapshot.binding),
            localMedia: _media(course),
            audioAssets: _audioAssets,
            logoLocalPath: SessionCodec.text(
              course.payload[ApplicationFields.logoUrl],
            ),
          );
          final result =
              _nativeSession == session.id
                  ? await nativeApi.updatePlayback(plan)
                  : await nativeApi.openPlayback(plan);
          if (!result.accepted) throw StateError('Native plan rejected');
          final latest = runtime.snapshot;
          if (intent != _nativeIntent ||
              runtime != _runtime ||
              _disposed ||
              latest.session?.id != session.id ||
              latest.session?.version != session.version ||
              latest.playback != snapshot.playback ||
              latest.syncInProgress ||
              latest.bindingGeneration != snapshot.bindingGeneration) {
            await nativeApi.closePlayback(plan.sessionId, plan.revision);
            return;
          }
          _nativeSession = session.id;
          _nativeSignature = signature;
          _finishTimer?.cancel();
          if (plan.playing) {
            _finishTimer = Timer(
              Duration(
                milliseconds: (plan.totalMs - plan.elapsedMs).clamp(
                  0,
                  plan.totalMs,
                ),
              ),
              () {
                if (_nativeSession == session.id) unawaited(_closeNative());
              },
            );
          }
          _publish();
        })
        .catchError((Object _) async {
          await report(
            DiagnosticType.valuePlaybackError,
            'NATIVE_PLAN',
            'Native playback plan failed',
          );
          _publish();
        });
  }

  bool _debugTime(DeviceBinding? binding) {
    const configured = String.fromEnvironment(Environment.debugVenueRuleEnvKey);
    return configured.isNotEmpty && binding?.namespace == configured;
  }

  bool _preservesLocalPreview(RuntimeSnapshot snapshot) {
    final local = _localPreview;
    if (local == null ||
        local.intent != _nativeIntent ||
        local.bindingGeneration != snapshot.bindingGeneration ||
        snapshot.syncInProgress) {
      return false;
    }
    final session = snapshot.session;
    // An already-finished remote session does not own a later local presentation.
    return session == null ||
        (session.terminal &&
            local.baseline?.terminal == true &&
            session.id == local.baseline?.id &&
            session.version == local.baseline?.version &&
            session.state == local.baseline?.state);
  }

  Future<void> _closeNative() async {
    ++_nativeIntent;
    _finishTimer?.cancel();
    final session = _nativeSession;
    _nativeSession = null;
    _nativeSignature = null;
    _localPreview = null;
    if (session != null) {
      await nativeApi.closePlayback(session, ++_nativeRevision);
    }
    _publish();
  }

  void _showPlan(Map<String, Object?> raw, String title) {
    final plan = const playback.CourseJsonCodec().decodePlan(raw);
    _coursePlan = CoursePlanUi(
      title: title,
      sections: [
        for (final section in plan.sections ?? [])
          PlanSectionUi(
            title: section.title ?? '',
            items: [for (final item in section.items ?? []) item.text ?? ''],
          ),
      ],
    );
    _explicitSurface = UiSurface.coursePlan;
    _publish();
  }

  void _publish() {
    if (_disposed) return;
    final snapshot = _runtime?.snapshot;
    final identity = _ports?.currentDeviceIdentity ?? _initialIdentity;
    final bound = snapshot?.binding;
    final config = _configuration;
    if (_orientationScreen != bound?.screenNumber) {
      _orientationScreen = bound?.screenNumber;
      unawaited(
        SystemChrome.setPreferredOrientations(
          bound == null
              ? []
              : ScreenMapping.metadataOnly.contains(bound.screenNumber)
              ? [DeviceOrientation.landscapeLeft]
              : [DeviceOrientation.portraitUp],
        ),
      );
    }
    final courses = snapshot?.bundle?.courses ?? const <CourseRecord>[];
    for (final course in courses) {
      final path = SessionCodec.text(course.payload[ApplicationFields.logoUrl]);
      if (path.isNotEmpty &&
          !_logos.containsKey(path) &&
          _loadingLogos.add(path)) {
        final epoch = _configurationEpoch;
        unawaited(
          File(path)
              .readAsBytes()
              .then((bytes) {
                if (epoch == _configurationEpoch && !_disposed) {
                  _logos[path] = bytes;
                  _publish();
                }
              })
              .catchError((Object _) {
                /* A missing logo must not hide the schedule. */
              }),
        );
      }
    }
    final failed = snapshot?.failure != null;
    state.value = UiState(
      language: _language,
      bootAutostart: _bootAutostart,
      bootAutostartBusy: _bootAutostartBusy,
      surface:
          _nativeSession != null
              ? UiSurface.nativePlayback
              : _explicitSurface ??
                  (bound == null ? UiSurface.pairing : UiSurface.schedule),
      device: DeviceUi(
        id: _deviceId,
        version: capabilities.appVersion,
        screenNumber: bound?.screenNumber,
        venue: bound?.namespace ?? '',
        online: snapshot?.online ?? false,
      ),
      pairing: PairingUi(
        phase:
            config == null
                ? PairingPhase.error
                : _mqttConnected
                ? PairingPhase.ready
                : PairingPhase.offline,
        code: identity?.pairToken ?? '',
        qrPayload:
            identity == null
                ? ''
                : Uri(
                  scheme: ApplicationFields.pairingScheme,
                  host: ApplicationFields.pairingHost,
                  queryParameters: {
                    MqttFields.deviceId: identity.deviceId,
                    MqttFields.pairToken: identity.pairToken,
                  },
                ).toString(),
        message:
            config == null ? const UiMessage(UiText.connectionSettings) : null,
      ),
      schedule: ScheduleUi(
        phase:
            snapshot?.syncInProgress == true && courses.isEmpty
                ? LoadPhase.loading
                : failed && courses.isEmpty
                ? LoadPhase.error
                : courses.isEmpty
                ? LoadPhase.empty
                : LoadPhase.ready,
        date: DateTime.now().toUtc().add(
          const Duration(minutes: CoursePolicy.timeZoneOffsetMinutes),
        ),
        courses: courses.map(_courseUi).toList(growable: false),
        syncing: snapshot?.syncInProgress ?? false,
        completed: _completed,
        total: _total,
        message: failed ? const UiMessage(UiText.scheduleError) : null,
      ),
      packages: _packages,
      update: _update,
      coursePlan: _coursePlan,
      configuration: ConfigurationUi(
        httpsApiBase: config?.apiBase.toString() ?? '',
        wssBroker: config?.broker.toString() ?? '',
        mqttUsername: config?.username ?? '',
        hasStoredPassword: config?.password.isNotEmpty ?? false,
        saving: _saving,
        message: _configurationMessage,
      ),
    );
  }

  CourseUi _courseUi(CourseRecord course) {
    final raw = course.payload;
    final data =
        raw[ScheduleFields.course] is Map<String, Object?>
            ? raw[ScheduleFields.course] as Map<String, Object?>
            : <String, Object?>{};
    final script =
        raw[BundleFields.courseScript] as Map<String, Object?>? ?? {};
    final metadata =
        script[CourseFields.metadata] as Map<String, Object?>? ?? {};
    String text(String key) =>
        SessionCodec.text(raw[key] ?? data[key] ?? metadata[key]);
    final display =
        raw[ApplicationFields.display] as Map<String, Object?>? ?? {};
    String metric(String key) => SessionCodec.text(display[key]);
    return CourseUi(
      id: course.scheduleId,
      name:
          text(ScheduleFields.courseName).isNotEmpty
              ? text(ScheduleFields.courseName)
              : text(CourseFields.nameKey),
      number: text(CourseFields.version),
      topic: text(CourseFields.topic),
      description: text(CourseFields.description),
      logoText: text(CourseFields.nameKey),
      logoBytes: _logos[SessionCodec.text(raw[ApplicationFields.logoUrl])],
      sets: metric(ApplicationFields.sets),
      work: metric(ApplicationFields.work),
      rest: metric(ApplicationFields.rest),
      switchText: metric(ApplicationFields.switchText),
    );
  }

  @override
  Future<void> refreshPairing() async {
    if (_configuration != null) await _connect(_configuration!);
  }

  @override
  Future<void> refreshSchedule() async => _runtime?.refresh(force: true);
  @override
  Future<void> previewCourse(String courseId) async {
    final runtime = _runtime;
    if (runtime == null || runtime.snapshot.syncInProgress) return;
    final items = runtime.snapshot.bundle?.courses.where(
      (item) => item.scheduleId == courseId,
    );
    if (items == null || items.isEmpty || !items.first.mediaReady) {
      throw StateError('Not ready');
    }
    final course = items.first;
    final intent = ++_nativeIntent;
    final bindingGeneration = runtime.snapshot.bindingGeneration;
    final id = 'local:${course.scheduleId}';
    final plan = nativePlan(
      _compile(course),
      sessionId: id,
      revision: ++_nativeRevision,
      elapsedMs: 0,
      playing: false,
      preview: true,
      showTrainingTime: _debugTime(runtime.snapshot.binding),
      localMedia: _media(course),
      audioAssets: _audioAssets,
      logoLocalPath: SessionCodec.text(
        course.payload[ApplicationFields.logoUrl],
      ),
    );
    _localPreview = (
      intent: intent,
      bindingGeneration: bindingGeneration,
      baseline: runtime.snapshot.session,
    );
    try {
      final result = await nativeApi.openPlayback(plan);
      if (!result.accepted) throw StateError('Preview rejected');
      if (intent != _nativeIntent ||
          runtime != _runtime ||
          _disposed ||
          !_preservesLocalPreview(runtime.snapshot)) {
        if (_localPreview?.intent == intent) _localPreview = null;
        await nativeApi.closePlayback(plan.sessionId, plan.revision);
        return;
      }
      _nativeSession = id;
      _explicitSurface = null;
      _publish();
    } catch (_) {
      if (_localPreview?.intent == intent) _localPreview = null;
      rethrow;
    }
  }

  @override
  Future<void> loadPackages() async {
    final epoch = _configurationEpoch;
    final request = ++_packageRequest;
    final gateway = _gateway;
    bool current() =>
        !_disposed &&
        epoch == _configurationEpoch &&
        request == _packageRequest &&
        identical(gateway, _gateway);
    _packages = const PackagesUi(phase: LoadPhase.loading);
    _publish();
    try {
      final response = await gateway!.getJson(
        AppPackagesApi.path,
        query: {AppPackagesApi.queryPlatform: HttpValues.platform},
      );
      if (!current()) return;
      final data = response[PackageFields.data];
      final items =
          data is Map<String, Object?>
              ? data[PackageFields.packages] as List
              : data as List? ?? [];
      _packageRecords.clear();
      for (final raw in items.whereType<Map<String, Object?>>()) {
        _packageRecords[SessionCodec.text(raw[PackageFields.id])] = raw;
      }
      _packages = PackagesUi(
        phase: items.isEmpty ? LoadPhase.empty : LoadPhase.ready,
        items: [
          for (final raw in items.whereType<Map<String, Object?>>())
            PackageUi(
              id: SessionCodec.text(raw[PackageFields.id]),
              label: SessionCodec.text(raw[PackageFields.label]),
              version: SessionCodec.text(raw[PackageFields.version]),
              sizeBytes: SessionCodec.integer(raw[PackageFields.sizeBytes]),
              updatedAt: SessionCodec.text(raw[PackageFields.updateTime]),
              canInstall:
                  SessionCodec.text(raw[PackageFields.checksum]).isNotEmpty &&
                  SessionCodec.integer(raw[PackageFields.sizeBytes]) > 0,
            ),
        ],
      );
    } catch (_) {
      if (!current()) return;
      _packages = const PackagesUi(
        phase: LoadPhase.error,
        message: UiMessage(UiText.packagesError),
      );
    }
    _publish();
  }

  @override
  Future<void> selectPackage(String packageId) async {
    final package = _packageRecords[packageId];
    if (package == null || _updater == null) {
      throw StateError('Package missing');
    }
    await _updater!.select(package);
  }

  @override
  Future<void> installDownloadedUpdate() async => _updater?.confirmInstall();
  @override
  Future<void> openInstallPermission() async {
    await nativeApi.openInstallPermissionSettings();
  }

  @override
  Future<void> dismissUpdate() async {
    _updater?.cancel();
    _update = const UpdateUi();
    _publish();
  }

  @override
  Future<void> closeCoursePlan() async {
    _explicitSurface = null;
    _publish();
  }

  @override
  Future<void> requestBack() async {
    await _closeNative();
    _runtime?.dismissPlayback();
  }

  @override
  Future<void> setLanguage(UiLanguage language) async {
    _language = language;
    await store.write(ApplicationFields.locale, {
      ApplicationFields.language: language.name,
    });
    _publish();
  }

  @override
  Future<void> setBootAutostart(bool enabled) async {
    if (_bootAutostartBusy || _disposed) return;
    _bootAutostartBusy = true;
    _publish();
    try {
      final accepted = await nativeApi.setBootAutostartEnabled(enabled);
      _bootAutostart = await nativeApi.getBootAutostartEnabled();
      if (!accepted) throw StateError('Boot preference rejected');
    } catch (_) {
      await report(
        DiagnosticType.valueApiError,
        'BOOT_PREFERENCE',
        'Native boot preference could not be changed',
      );
    } finally {
      _bootAutostartBusy = false;
      _publish();
    }
  }

  @override
  Future<void> saveConfiguration(ConnectionDraft draft) async {
    if (_saving) return;
    final apiBase = Uri.parse(draft.httpsApiBase.trim());
    final broker = Uri.parse(draft.wssBroker.trim());
    final previous =
        _configuration ?? AppConfiguration(apiBase: apiBase, broker: broker);
    final config = previous.updatedConnection(
      apiBase: apiBase,
      broker: broker,
      username:
          draft.credentialEdit == CredentialEdit.clear
              ? ''
              : draft.mqttUsername,
      password: switch (draft.credentialEdit) {
        CredentialEdit.preserve =>
          previous.broker == broker ? previous.password : '',
        CredentialEdit.clear => '',
        CredentialEdit.replace => draft.password,
      },
    );
    _saving = true;
    _publish();
    try {
      await store.write(ApplicationFields.configuration, config.toJson());
      await _connect(config);
      _configurationMessage = const UiMessage(UiText.configSaved);
    } finally {
      _saving = false;
      _publish();
    }
  }

  Future<void> report(
    DiagnosticType type,
    String code,
    String message, {
    Map<String, Object?>? context,
  }) async {
    try {
      await _diagnostics?.append({
        DiagnosticFields.type: type.wireValue,
        DiagnosticFields.code: code,
        DiagnosticFields.message: message,
        if (context != null) DiagnosticFields.context: context,
        DiagnosticFields.deviceId: _deviceId,
        DiagnosticFields.appVersion: capabilities.appVersion,
        DiagnosticFields.accountNamespace:
            _runtime?.snapshot.binding?.namespace ?? '',
        DiagnosticFields.screenNumber:
            _runtime?.snapshot.binding?.screenNumber ?? 0,
      });
    } catch (_) {
      /* Diagnostic failures must not become recursive crashes. */
    }
  }

  @override
  void playerFailure(native.PlayerFailure event) {
    unawaited(
      report(
        DiagnosticType.valuePlaybackError,
        event.code,
        'Local video playback failed',
        context: {
          MqttFields.sessionId: event.sessionId,
          CurrentFields.version: event.revision,
          PlanFields.id: event.stageId,
          CourseFields.actionId: event.tileId,
        },
      ),
    );
  }

  @override
  void hostClosed(native.PlaybackHostClosed event) {
    if (event.sessionId != _nativeSession ||
        event.revision != _nativeRevision) {
      return;
    }
    _nativeSession = null;
    _nativeSignature = null;
    _localPreview = null;
    _finishTimer?.cancel();
    if (event.reason == native.HostCloseReason.back) {
      _runtime?.dismissPlayback();
    }
    _publish();
  }

  @override
  void networkChanged(bool available) {
    ++_networkRevision;
    _networkAvailable = available;
    _runtime?.setOnline(available);
    if (available) unawaited(_presence());
    _publish();
  }

  Future<void> dispose() async {
    _disposed = true;
    ++_configurationEpoch;
    native.PlaybackEvents.setUp(null);
    await _disconnect();
    state.dispose();
  }
}
