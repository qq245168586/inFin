import 'dart:async';
import 'dart:convert';
import 'package:mqtt_client/mqtt_client.dart' as mqtt;
import 'package:mqtt_client/mqtt_server_client.dart';
import 'package:tv_contracts/tv_contracts.dart';
import 'atomic_io.dart';

class MqttScope {
  MqttScope({required String deviceId, String? namespace})
    : deviceId = deviceId.trim().toUpperCase(),
      namespace = _namespace(namespace) {
    if (this.deviceId.isEmpty ||
        RegExp(r'[\x00-\x20]').hasMatch(this.deviceId)) {
      throw ArgumentError('Invalid device id');
    }
  }
  final String deviceId;
  final String? namespace;
  static String? _namespace(String? value) {
    final normalized = value?.trim().toLowerCase();
    if (normalized == null || normalized.isEmpty) {
      return null;
    }
    if (!RegExp(r'^[a-z0-9][a-z0-9_.-]*$').hasMatch(normalized) ||
        normalized == MqttTopics.unboundNamespace) {
      throw ArgumentError('Invalid namespace');
    }
    return normalized;
  }

  List<String> get topics => [MqttTopics.control, MqttTopics.session]
      .map(
        (template) => template.replaceAll(
          '{namespace}',
          namespace ?? MqttTopics.unboundNamespace,
        ),
      )
      .toList(growable: false);
}

class MqttEvent {
  MqttEvent(this.type, Map<String, Object?> payload)
    : payload = _freeze(payload) as Map<String, Object?>;
  final MqttMessageType type;
  final Map<String, Object?> payload;
  static Object? _freeze(Object? value) {
    if (value is Map<String, Object?>) {
      return Map<String, Object?>.unmodifiable(
        value.map((key, value) => MapEntry(key, _freeze(value))),
      );
    }
    if (value is List) {
      return List<Object?>.unmodifiable(value.map(_freeze));
    }
    return value;
  }
}

class MqttPacket {
  MqttPacket(this.topic, this.payload);
  final String topic;
  final List<int> payload;
}

abstract interface class MqttWire {
  Stream<MqttPacket> get messages;
  Stream<void> get reconnected;
  Future<void> connect();
  Future<void> subscribe(String topic, int qos);
  Future<void> unsubscribe(String topic);
  Future<void> publish(String topic, List<int> payload, int qos, bool retain);
  Future<void> close();
}

class MqttEventDecoder {
  MqttEventDecoder({required this.maxPayloadBytes}) {
    if (maxPayloadBytes < 1) {
      throw ArgumentError('Invalid MQTT payload bound');
    }
  }
  final int maxPayloadBytes;
  MqttEvent? decode(String topic, List<int> bytes, MqttScope scope) {
    if (bytes.isEmpty ||
        bytes.length > maxPayloadBytes ||
        !scope.topics.contains(topic)) {
      return null;
    }
    try {
      final decoded = jsonDecode(utf8.decode(bytes));
      if (decoded is! Map<String, dynamic>) {
        return null;
      }
      final data = Map<String, Object?>.from(decoded);
      final typeValue = data[MqttFields.type];
      final type =
          typeValue is String ? MqttMessageType.fromWire(typeValue) : null;
      if (type == null ||
          type == MqttMessageType.valueTvPairingPresence ||
          type == MqttMessageType.valueTvUnbound) {
        return null;
      }
      final aliases = <String>{};
      for (final key in [
        MqttFields.venueId,
        MqttFields.accountNamespace,
        MqttFields.namespace,
      ]) {
        if (!data.containsKey(key)) {
          continue;
        }
        final value = data[key];
        if (value is! String) {
          return null;
        }
        final normalized = MqttScope._namespace(value);
        if (normalized == null) {
          return null;
        }
        aliases.add(normalized);
      }
      if (aliases.length > 1) {
        return null;
      }
      final targeted = {
        MqttMessageType.valueAssignScreen,
        MqttMessageType.valueUnbindScreen,
        MqttMessageType.valueClearCache,
        MqttMessageType.valueInstallAppUpdate,
      }.contains(type);
      final target = data[MqttFields.deviceId];
      if (targeted &&
          (target is! String ||
              target.trim().toUpperCase() != scope.deviceId)) {
        return null;
      }
      if (target != null &&
          (target is! String ||
              target.trim().toUpperCase() != scope.deviceId)) {
        return null;
      }
      if (targeted && topic != scope.topics.first) {
        return null;
      }
      if (type == MqttMessageType.valueAssignScreen) {
        if (aliases.isEmpty || !_screen(data[MqttFields.screenNumber])) {
          return null;
        }
      } else {
        if (scope.namespace == null && !targeted) {
          return null;
        }
        if (aliases.isNotEmpty && aliases.single != scope.namespace) {
          return null;
        }
      }
      if (!_validFields(type, data)) {
        return null;
      }
      if (target is String) {
        data[MqttFields.deviceId] = target.trim().toUpperCase();
      }
      if (aliases.isNotEmpty) {
        data[MqttFields.venueId] = aliases.single;
      }
      return MqttEvent(type, data);
    } on FormatException {
      return null;
    } on ArgumentError {
      return null;
    }
  }

  static bool _screen(Object? value) =>
      value is int &&
      [
        ...ScreenMapping.logicalToPhysical,
        ...ScreenMapping.metadataOnly,
      ].contains(value);
  static bool _text(Object? value) =>
      value is String && value.trim().isNotEmpty;
  static bool _positive(Object? value) => value is int && value > 0;
  static bool _validFields(MqttMessageType type, Map<String, Object?> data) {
    switch (type) {
      case MqttMessageType.valueRefreshChecksum:
      case MqttMessageType.valueAssignScreen:
      case MqttMessageType.valueUnbindScreen:
      case MqttMessageType.valueClearCache:
      case MqttMessageType.valueVenueDeleted:
        return true;
      case MqttMessageType.valueInstallAppUpdate:
        final url = data[MqttFields.downloadUrl];
        final uri = url is String ? Uri.tryParse(url) : null;
        final checksum = data[MqttFields.checksum];
        return _screen(data[MqttFields.screenNumber]) &&
            _text(data[MqttFields.packageId]) &&
            _text(data[MqttFields.version]) &&
            uri != null &&
            uri.scheme == 'https' &&
            uri.host.isNotEmpty &&
            uri.userInfo.isEmpty &&
            !uri.hasFragment &&
            checksum is String &&
            RegExp(r'^[a-fA-F0-9]{64}$').hasMatch(checksum);
      case MqttMessageType.valueShowCoursePlan:
        // Coach Web can display a plan before it creates a playback session.
        return _text(data[MqttFields.scheduleId]) &&
            _positive(data[MqttFields.courseId]) &&
            data[MqttFields.playbackSessionId] is String &&
            data[MqttFields.coursePlan] is Map;
      case MqttMessageType.valueSessionUpdated:
        final state = data[MqttFields.state];
        final version = data[MqttFields.version];
        return _text(data[MqttFields.sessionId]) &&
            version is int &&
            version >= 0 &&
            state is String &&
            ServerSessionState.fromWire(state) != null &&
            _positive(data[MqttFields.serverNowMs]);
      case MqttMessageType.valueTvPairingPresence:
      case MqttMessageType.valueTvUnbound:
        return false;
      default:
        if (!_text(data[MqttFields.scheduleId]) ||
            !_positive(data[MqttFields.courseId]) ||
            !_text(data[MqttFields.playbackSessionId])) {
          return false;
        }
        return switch (type) {
          MqttMessageType.valuePreviewCourse =>
            _positive(data[MqttFields.scheduledStartAtMs]) &&
                _text(data[MqttFields.bundleChecksum]),
          MqttMessageType.valueStartCourse =>
            _positive(data[MqttFields.scheduledStartAtMs]) &&
                _positive(data[MqttFields.playbackStartAtMs]) &&
                _positive(data[MqttFields.serverNowMs]) &&
                _text(data[MqttFields.bundleChecksum]),
          MqttMessageType.valuePauseCourse => _positive(
            data[MqttFields.pausedAtMs],
          ),
          MqttMessageType.valueResumeCourse => _positive(
            data[MqttFields.resumedAtMs],
          ),
          MqttMessageType.valueTerminateCourse => true,
          _ => false,
        };
    }
  }
}

class MqttTransport {
  MqttTransport({
    required Uri endpoint,
    required String clientId,
    required String username,
    required String password,
    required MqttScope scope,
    required void Function(MqttEvent) onEvent,
    required int maxPayloadBytes,
    MqttWire? wire,
    this.fallbackEndpoint,
    MqttWire Function(Uri endpoint)? wireFactory,
    this.onFailure,
    this.onConnected,
  }) : _scope = scope,
       _primaryEndpoint = endpoint,
       _activeEndpoint = endpoint,
       _onEvent = onEvent,
       _decoder = MqttEventDecoder(maxPayloadBytes: maxPayloadBytes) {
    _validateEndpoint(endpoint);
    final fallback = fallbackEndpoint;
    if (fallback != null) {
      _validateEndpoint(fallback);
    }
    if (wire != null && (wireFactory != null || fallback != null)) {
      throw ArgumentError('Use wireFactory for multiple MQTT endpoints');
    }
    _wireFactory =
        wireFactory ??
        (uri) => MqttClientWire(
          endpoint: uri,
          clientId: clientId,
          username: username,
          password: password,
        );
    _wire = wire ?? _wireFactory(endpoint);
  }

  static void _validateEndpoint(Uri endpoint) {
    if (endpoint.scheme != 'wss' ||
        endpoint.host.isEmpty ||
        (endpoint.hasPort && endpoint.port != 443) ||
        endpoint.userInfo.isNotEmpty ||
        endpoint.hasFragment ||
        endpoint.hasQuery) {
      throw ArgumentError('MQTT requires WSS port 443');
    }
  }

  late MqttWire _wire;
  late final MqttWire Function(Uri endpoint) _wireFactory;
  final Uri _primaryEndpoint;
  Uri _activeEndpoint;
  final Uri? fallbackEndpoint;
  MqttScope _scope;
  final void Function(MqttEvent) _onEvent;
  final MqttEventDecoder _decoder;
  final void Function(String code)? onFailure;
  final FutureOr<void> Function()? onConnected;
  final _serial = SerialExecutor();
  final _subscribed = <String>{};
  StreamSubscription<MqttPacket>? _messages;
  StreamSubscription<void>? _reconnected;
  Future<void>? _connecting;
  Future<void>? _closing;
  bool _connected = false, _closed = false, _ready = false;
  bool _wireClosed = false, _replacementRequired = false;
  int _wireGeneration = 0, _primaryConnectFailures = 0;
  void _failure(String code) {
    try {
      onFailure?.call(code);
    } catch (_) {}
  }

  Future<void> connect() {
    if (_closed) {
      return Future.error(StateError('MQTT transport closed'));
    }
    if (_connected) {
      return _serial.run(() async {
        await _subscribe();
        _notifyConnected();
      });
    }
    return _connecting ??= _serial.run(() async {
      try {
        await _selectWire(_primaryEndpoint);
        if (_closed) {
          return;
        }
        _listenToWire();
        try {
          await _wire.connect();
          _primaryConnectFailures = 0;
        } catch (_) {
          if (_primaryConnectFailures < SecureFallback.failureThreshold) {
            _primaryConnectFailures++;
          }
          final fallback = fallbackEndpoint;
          if (_closed ||
              fallback == null ||
              fallback.replace(port: 443) ==
                  _primaryEndpoint.replace(port: 443) ||
              _primaryConnectFailures < SecureFallback.failureThreshold) {
            rethrow;
          }
          await _selectWire(fallback);
          if (_closed) {
            return;
          }
          _listenToWire();
          await _wire.connect();
        }
        _connected = true;
        if (!_closed) {
          await _subscribe();
          _notifyConnected();
        }
      } catch (_) {
        throw StateError(
          _connected ? 'MQTT subscription failed' : 'MQTT connection failed',
        );
      } finally {
        _connecting = null;
      }
    });
  }

  void _listenToWire() {
    final generation = _wireGeneration;
    bool current() => !_closed && generation == _wireGeneration;
    _messages ??= _wire.messages.listen(
      (packet) {
        if (!current()) {
          return;
        }
        final event = _decoder.decode(packet.topic, packet.payload, _scope);
        if (event == null) {
          _failure('invalid-event');
          return;
        }
        try {
          _onEvent(event);
        } catch (_) {
          _failure('callback-failed');
        }
      },
      onError: (Object _) {
        if (current()) {
          _failure('receive-failed');
        }
      },
    );
    _reconnected ??= _wire.reconnected.listen(
      (_) {
        if (!current()) {
          return;
        }
        unawaited(
          _serial
              .run(() async {
                if (!current()) {
                  return;
                }
                _ready = false;
                await _subscribe(force: true);
                if (current()) {
                  _connected = true;
                  _notifyConnected();
                }
              })
              .catchError((Object _) {
                if (current()) {
                  _failure('subscribe-failed');
                }
              }),
        );
      },
      onError: (Object _) {
        if (current()) {
          _failure('reconnect-failed');
        }
      },
    );
  }

  Future<void> _selectWire(Uri endpoint) async {
    if (endpoint == _activeEndpoint && !_wireClosed && !_replacementRequired) {
      return;
    }
    _replacementRequired = true;
    await _disposeWire();
    if (_closed) {
      return;
    }
    // Never construct a second endpoint while the previous wire may still own
    // a socket or a library reconnect loop. Failed close remains retryable.
    _wire = _wireFactory(endpoint);
    _activeEndpoint = endpoint;
    _wireClosed = false;
    _replacementRequired = false;
  }

  Future<void> _disposeWire() async {
    if (_wireClosed) {
      return;
    }
    _wireGeneration++;
    _connected = false;
    _ready = false;
    _subscribed.clear();
    final messages = _messages;
    final reconnected = _reconnected;
    _messages = null;
    _reconnected = null;
    await messages?.cancel();
    await reconnected?.cancel();
    await _wire.close();
    _wireClosed = true;
  }

  void _notifyConnected() {
    if (_closed || _ready) {
      return;
    }
    _ready = true;
    // Parent reconciliation may reenter this serializer. Observe its completion
    // without awaiting it while holding the transport queue.
    unawaited(
      Future<void>.sync(() => onConnected?.call()).catchError((Object _) {
        _failure('connected-callback-failed');
      }),
    );
  }

  Future<void> _subscribe({bool force = false}) async {
    if (_closed) {
      return;
    }
    final desired = _scope.topics.toSet();
    for (final topic in _subscribed.difference(desired)) {
      try {
        await _wire.unsubscribe(topic);
        _subscribed.remove(topic);
      } catch (_) {
        _failure('unsubscribe-failed');
      }
    }
    for (final topic in desired) {
      if (force || !_subscribed.contains(topic)) {
        await _wire.subscribe(topic, MqttPolicy.subscriptionQos);
        _subscribed.add(topic);
      }
    }
  }

  Future<void> setScope(MqttScope scope) {
    if (_closed) {
      return Future.error(StateError('MQTT transport closed'));
    }
    // Reject stale envelopes immediately, even while unsubscribe is in flight.
    _scope = scope;
    return _serial.run(() async {
      if (_connected) {
        await _subscribe();
      }
    });
  }

  Future<void> _publish(Map<String, Object?> body) => _serial.run(() async {
    if (!_connected || _closed) {
      throw StateError('MQTT transport unavailable');
    }
    try {
      await _wire.publish(
        MqttTopics.pairing,
        utf8.encode(jsonEncode(body)),
        MqttPolicy.pairingPublishQos,
        MqttPolicy.publishRetain,
      );
    } catch (_) {
      throw StateError('MQTT publication failed');
    }
  });
  Future<void> publishPairingPresence(String pairToken) => _publish({
    MqttFields.type: MqttMessageType.valueTvPairingPresence.wireValue,
    MqttFields.deviceId: _scope.deviceId,
    MqttFields.pairToken: pairToken.trim().toUpperCase(),
  });
  Future<void> publishUnboundEvent(
    String venueId,
    int screenNumber,
    String pairToken,
  ) => _publish({
    MqttFields.type: MqttMessageType.valueTvUnbound.wireValue,
    MqttFields.deviceId: _scope.deviceId,
    MqttFields.venueId: MqttScope._namespace(venueId) ?? '',
    MqttFields.screenNumber: screenNumber < 0 ? 0 : screenNumber,
    MqttFields.pairToken: pairToken.trim().toUpperCase(),
  });
  Future<void> close() {
    _closed = true;
    return _closing ??= _serial.run(() async {
      try {
        await _disposeWire();
      } catch (_) {
        throw StateError('MQTT close failed');
      } finally {
        _closing = null;
      }
    });
  }
}

/// Thin mqtt_client binding. Injectable client enables offline adapter tests;
/// TLS trust defaults remain library-owned and are never bypassed.
class ScopedMqttClient extends MqttServerClient {
  ScopedMqttClient(String endpoint, String clientId)
    : super.withPort(endpoint, clientId, 443, maxConnectionAttempts: 1);

  void resetSessionSubscriptions() {
    subscriptionsManager?.subscriptions.clear();
    subscriptionsManager?.pendingSubscriptions.clear();
    subscriptionsManager?.pendingUnsubscriptions.clear();
  }
}

class MqttClientWire implements MqttWire {
  MqttClientWire({
    required Uri endpoint,
    required String clientId,
    required this.username,
    required this.password,
    ScopedMqttClient? client,
  }) : client = client ?? ScopedMqttClient(endpoint.toString(), clientId) {
    this.client.useWebSocket = true;
    this.client.websocketProtocols =
        mqtt.MqttClientConstants.protocolsSingleDefault;
    this.client.keepAlivePeriod = MqttPolicy.keepAliveSeconds;
    this.client.connectTimeoutPeriod =
        MqttPolicy.connectTimeoutSeconds * Duration.millisecondsPerSecond;
    this.client.autoReconnect = MqttPolicy.automaticReconnect;
    this.client.resubscribeOnAutoReconnect = false;
    this.client.logging(on: false);
    this.client.setProtocolV311();
    var message = mqtt.MqttConnectMessage().withClientIdentifier(clientId);
    if (MqttPolicy.cleanSession) {
      message = message.startClean();
    }
    this.client.connectionMessage = message;
    this.client.onAutoReconnected = () {
      if (_closed) {
        return;
      }
      // With a clean broker session and library auto-resubscribe disabled,
      // cached acknowledgements must not suppress our current-scope subscribe.
      this.client.resetSessionSubscriptions();
      if (!_reconnects.isClosed) {
        _reconnects.add(null);
      }
    };
  }
  final ScopedMqttClient client;
  final String username, password;
  final _incoming = StreamController<MqttPacket>.broadcast();
  final _reconnects = StreamController<void>.broadcast();
  StreamSubscription<dynamic>? _subscription;
  Future<mqtt.MqttClientConnectionStatus?>? _pendingConnection;
  bool _closed = false;
  @override
  Stream<MqttPacket> get messages => _incoming.stream;
  @override
  Stream<void> get reconnected => _reconnects.stream;
  @override
  Future<void> connect() async {
    if (_closed || _pendingConnection != null) {
      throw StateError('MQTT connection unavailable');
    }
    var expired = false;
    client.autoReconnect = MqttPolicy.automaticReconnect;
    final pending = Future<mqtt.MqttClientConnectionStatus?>.sync(
      () => client.connect(username, password),
    ).whenComplete(() {
      _pendingConnection = null;
      if (expired || _closed) {
        client.disconnect();
      }
    });
    _pendingConnection = pending;
    try {
      final status = await pending.timeout(
        const Duration(seconds: MqttPolicy.connectTimeoutSeconds),
      );
      if (_closed || status?.state != mqtt.MqttConnectionState.connected) {
        throw StateError('MQTT unavailable');
      }
      await _subscription?.cancel();
      if (_closed) {
        throw StateError('MQTT unavailable');
      }
      _subscription = client.updates?.listen((messages) {
        for (final received in messages) {
          final payload = received.payload;
          if (payload is mqtt.MqttPublishMessage) {
            _incoming.add(
              MqttPacket(
                received.topic,
                List<int>.from(payload.payload.message),
              ),
            );
          }
        }
      });
    } catch (_) {
      expired = true;
      client.autoReconnect = false;
      // Future.timeout cannot cancel mqtt_client's WebSocket handshake.
      // Disconnect only after settlement, while the library still owns its
      // connection handler; an early disconnect discards that handler.
      if (_pendingConnection == null) {
        client.disconnect();
      }
      throw StateError('MQTT connection failed');
    }
  }

  @override
  Future<void> subscribe(String topic, int qos) async {
    if (client.subscribe(topic, mqtt.MqttQos.values[qos]) == null) {
      throw StateError('MQTT subscription failed');
    }
  }

  @override
  Future<void> unsubscribe(String topic) async => client.unsubscribe(topic);
  @override
  Future<void> publish(
    String topic,
    List<int> payload,
    int qos,
    bool retain,
  ) async {
    final builder = mqtt.MqttClientPayloadBuilder();
    for (final byte in payload) {
      builder.addByte(byte);
    }
    client.publishMessage(
      topic,
      mqtt.MqttQos.values[qos],
      builder.payload!,
      retain: retain,
    );
  }

  @override
  Future<void> close() async {
    _closed = true;
    client.autoReconnect = false;
    try {
      await _pendingConnection
          ?.then<void>((_) {}, onError: (Object _, StackTrace _) {})
          .timeout(const Duration(seconds: MqttPolicy.connectTimeoutSeconds));
    } catch (_) {
      // Keep endpoint replacement blocked until a later close can confirm
      // settlement. The pending continuation still disconnects late success.
      throw StateError('MQTT close pending');
    }
    client.disconnect();
    await _subscription?.cancel();
    await _incoming.close();
    await _reconnects.close();
  }
}
