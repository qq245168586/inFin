import 'dart:async';
import 'dart:convert';
import 'package:mqtt_client/mqtt_client.dart' as mqtt;
import 'package:test/test.dart';
import 'package:tv_infrastructure/tv_infrastructure.dart';
import 'infrastructure_test.dart' show FakeMqtt, abcHash;

class FailingWire extends FakeMqtt {
  bool failConnect = false,
      failSubscribe = false,
      failUnsubscribe = false,
      failPublish = false;
  Completer<void>? gate;
  @override
  Future<void> connect() async {
    await super.connect();
    await gate?.future;
    if (failConnect) throw StateError('secret');
  }

  @override
  Future<void> subscribe(String topic, int qos) async {
    if (failSubscribe) throw StateError('secret');
    await super.subscribe(topic, qos);
  }

  @override
  Future<void> unsubscribe(String topic) async {
    if (failUnsubscribe) throw StateError('secret');
    await super.unsubscribe(topic);
  }

  @override
  Future<void> publish(
    String topic,
    List<int> payload,
    int qos,
    bool retain,
  ) async {
    if (failPublish) throw StateError('secret');
    await super.publish(topic, payload, qos, retain);
  }
}

class StubMqttClient extends ScopedMqttClient {
  StubMqttClient() : super('wss://offline.example.test', 'offline');
  final packets =
      StreamController<
        List<mqtt.MqttReceivedMessage<mqtt.MqttMessage>>
      >.broadcast();
  bool failConnect = false, nullSubscribe = false;
  int disconnects = 0;
  final operations = <String>[];
  final connectProtocols = <List<Object?>>[];
  @override
  Future<mqtt.MqttClientConnectionStatus?> connect([
    String? username,
    String? password,
  ]) async {
    final header = connectionMessage?.variableHeader;
    connectProtocols.add([header?.protocolVersion, header?.protocolName]);
    return mqtt.MqttClientConnectionStatus()
      ..state =
          failConnect
              ? mqtt.MqttConnectionState.disconnected
              : mqtt.MqttConnectionState.connected;
  }

  @override
  Stream<List<mqtt.MqttReceivedMessage<mqtt.MqttMessage>>> get updates =>
      packets.stream;
  @override
  mqtt.Subscription? subscribe(String topic, mqtt.MqttQos qosLevel) {
    operations.add('subscribe:$topic');
    return nullSubscribe ? null : mqtt.Subscription();
  }

  @override
  void unsubscribe(String topic, {dynamic expectAcknowledge = false}) {
    operations.add('unsubscribe:$topic');
  }

  @override
  int publishMessage(
    String topic,
    mqtt.MqttQos qualityOfService,
    dynamic data, {
    bool retain = false,
  }) {
    operations.add(
      'publish:$topic:${utf8.decode(List<int>.from(data))}:${qualityOfService.index}:$retain',
    );
    return 1;
  }

  @override
  void disconnect() {
    disconnects++;
  }
}

MqttTransport transport(
  FakeMqtt wire, {
  void Function(MqttEvent)? onEvent,
  void Function(String)? onFailure,
}) => MqttTransport(
  endpoint: Uri.parse('wss://broker.example.test/mqtt'),
  clientId: 'test',
  username: 'u',
  password: 'p',
  scope: MqttScope(deviceId: 'device', namespace: 'venue'),
  maxPayloadBytes: 4096,
  wire: wire,
  onEvent: onEvent ?? (_) {},
  onFailure: onFailure,
);

void main() {
  test(
    'INF-MQTT-PROTOCOL real wire selects MQTT 3.1.1 before fake connect',
    () async {
      final client = StubMqttClient()..setProtocolV31();
      final wire = MqttClientWire(
        endpoint: Uri.parse('wss://offline.example.test/infini/mqtt'),
        clientId: 'offline-protocol-client',
        username: '',
        password: '',
        client: client,
      );
      addTearDown(() async {
        await wire.close();
        await client.packets.close();
        client.setProtocolV31();
      });
      await wire.connect();
      await wire.connect();
      expect(client.connectProtocols, [
        [4, 'MQTT'],
        [4, 'MQTT'],
      ]);
      expect(client.port, 443);
      expect(client.useWebSocket, true);
    },
  );
  test('INF-MQTT-PLAN-IDLE accepts a display-only plan before playback', () {
    final decoder = MqttEventDecoder(maxPayloadBytes: 1024);
    final scope = MqttScope(deviceId: 'device', namespace: 'venue');
    final body = {
      'type': 'show_course_plan',
      'scheduleId': '141',
      'courseId': 101,
      'accountNamespace': 'venue',
      'playbackSessionId': '',
      'coursePlan': {'sections': []},
    };
    MqttEvent? decode(Map<String, Object?> payload) => decoder.decode(
      scope.topics.first,
      utf8.encode(jsonEncode(payload)),
      scope,
    );
    expect(decode(body)?.type.wireValue, 'show_course_plan');
    expect(decode({...body, 'coursePlan': null}), isNull);
    expect(decode({...body, 'accountNamespace': 'elsewhere'}), isNull);
    expect(decode({...body, 'type': 'terminate_course'}), isNull);
  });
  test('INF-MQTT-13 all inbound commands require independent typed fields', () {
    final decoder = MqttEventDecoder(maxPayloadBytes: 4096),
        scope = MqttScope(deviceId: 'device', namespace: 'venue');
    final variants = <String, Map<String, Object?>>{
      'refresh_checksum': {},
      'assign_screen': {
        'deviceId': 'DEVICE',
        'venueId': 'new-venue',
        'screenNumber': 3,
      },
      'unbind_screen': {'deviceId': 'DEVICE'},
      'venue_deleted': {},
      'clear_cache': {'deviceId': 'DEVICE'},
      'install_app_update': {
        'deviceId': 'DEVICE',
        'screenNumber': 1,
        'packageId': 'package',
        'version': '1',
        'downloadUrl': 'https://cdn.example.test/a',
        'checksum': abcHash,
      },
      'session_updated': {
        'sessionId': 's',
        'version': 0,
        'state': 'RUNNING',
        'serverNowMs': 1,
      },
      'show_course_plan': {
        'scheduleId': 's',
        'courseId': 1,
        'playbackSessionId': 'p',
        'coursePlan': {
          'items': [1],
        },
      },
      'preview_course': {
        'scheduleId': 's',
        'courseId': 1,
        'playbackSessionId': 'p',
        'scheduledStartAtMs': 1,
        'bundleChecksum': 'b',
      },
      'start_course': {
        'scheduleId': 's',
        'courseId': 1,
        'playbackSessionId': 'p',
        'scheduledStartAtMs': 1,
        'bundleChecksum': 'b',
        'playbackStartAtMs': 2,
        'serverNowMs': 3,
      },
      'pause_course': {
        'scheduleId': 's',
        'courseId': 1,
        'playbackSessionId': 'p',
        'pausedAtMs': 1,
      },
      'resume_course': {
        'scheduleId': 's',
        'courseId': 1,
        'playbackSessionId': 'p',
        'resumedAtMs': 1,
      },
      'terminate_course': {
        'scheduleId': 's',
        'courseId': 1,
        'playbackSessionId': 'p',
      },
    };
    for (final entry in variants.entries) {
      final body = {'type': entry.key, ...entry.value};
      final event = decoder.decode(
        scope.topics.first,
        utf8.encode(jsonEncode(body)),
        scope,
      );
      expect(event?.type.wireValue, entry.key);
      expect(() => event!.payload['changed'] = true, throwsUnsupportedError);
      for (final key in entry.value.keys) {
        if (key == 'coursePlan') continue;
        final missing = Map<String, Object?>.from(body)..remove(key);
        expect(
          decoder.decode(
            scope.topics.first,
            utf8.encode(jsonEncode(missing)),
            scope,
          ),
          null,
          reason: '${entry.key} missing $key',
        );
      }
    }
  });
  test(
    'INF-MQTT-ENVELOPE wrong types namespace conflicts and unbound restrictions',
    () {
      final decoder = MqttEventDecoder(maxPayloadBytes: 1024),
          scope = MqttScope(deviceId: 'device', namespace: 'venue');
      MqttEvent? decode(Object? value, {String? topic, MqttScope? target}) =>
          decoder.decode(
            topic ?? scope.topics.first,
            utf8.encode(jsonEncode(value)),
            target ?? scope,
          );
      for (final value in [
        null,
        [],
        42,
        {},
        {'type': 2},
        {'type': 'unknown'},
        {'type': 'tv_pairing_presence'},
        {'type': 'tv_unbound'},
        {'type': 'refresh_checksum', 'venueId': 2},
        {'type': 'refresh_checksum', 'venueId': ''},
        {'type': 'refresh_checksum', 'venueId': '+'},
        {'type': 'refresh_checksum', 'venueId': 'other'},
        {'type': 'refresh_checksum', 'deviceId': 2},
        {'type': 'clear_cache', 'deviceId': 2},
        {
          'type': 'assign_screen',
          'deviceId': 'DEVICE',
          'venueId': 'new',
          'screenNumber': 999,
        },
        {
          'type': 'session_updated',
          'sessionId': 's',
          'version': '1',
          'state': 'RUNNING',
          'serverNowMs': 1,
        },
      ]) {
        expect(decode(value), null, reason: value.toString());
      }
      expect(
        decode({
          'type': 'clear_cache',
          'deviceId': 'device',
        }, topic: scope.topics.last),
        null,
      );
      expect(
        decode({'type': 'refresh_checksum'}, topic: 'infini/tv/pairing'),
        null,
      );
      expect(decoder.decode(scope.topics.first, [], scope), null);
      expect(
        decoder.decode(scope.topics.first, List.filled(1025, 65), scope),
        null,
      );
      final unbound = MqttScope(deviceId: 'device');
      expect(
        decode(
          {'type': 'refresh_checksum'},
          topic: unbound.topics.first,
          target: unbound,
        ),
        null,
      );
      expect(
        decode(
          {
            'type': 'assign_screen',
            'deviceId': 'device',
            'venueId': 'venue',
            'screenNumber': 2,
          },
          topic: unbound.topics.first,
          target: unbound,
        ),
        isNotNull,
      );
      expect(
        decode({
          'type': 'refresh_checksum',
          'accountNamespace': ' VENUE ',
          'namespace': 'venue',
        }),
        isNotNull,
      );
      for (final ns in ['__unbound__', 'a/b', '#', 'a b']) {
        expect(
          () => MqttScope(deviceId: 'd', namespace: ns),
          throwsArgumentError,
        );
      }
      expect(MqttScope(deviceId: 'd', namespace: ' ').namespace, null);
      expect(() => MqttScope(deviceId: ''), throwsArgumentError);
      expect(() => MqttScope(deviceId: 'a b'), throwsArgumentError);
      expect(() => MqttEventDecoder(maxPayloadBytes: 0), throwsArgumentError);
    },
  );
  test(
    'INF-MQTT-LIFECYCLE reconnect restores scope even after failed unsubscribe',
    () async {
      final wire = FailingWire(), codes = <String>[], events = <MqttEvent>[];
      final t = transport(wire, onEvent: events.add, onFailure: codes.add);
      await t.connect();
      await t.connect();
      expect(wire.connects, 1);
      wire.failUnsubscribe = true;
      await t.setScope(MqttScope(deviceId: 'device', namespace: 'other'));
      wire.incoming.add(
        MqttPacket(
          'infini/tv/control/venue',
          utf8.encode('{"type":"refresh_checksum"}'),
        ),
      );
      wire.incoming.add(
        MqttPacket(
          'infini/tv/control/other',
          utf8.encode('{"type":"refresh_checksum"}'),
        ),
      );
      expect(events.length, 1);
      expect(codes, contains('unsubscribe-failed'));
      wire.failUnsubscribe = false;
      wire.reconnects.add(null);
      await t.setScope(MqttScope(deviceId: 'device', namespace: 'other'));
      expect(wire.subscriptions.toSet(), {
        'infini/tv/control/other',
        'infini/tv/session/other',
      });
      await t.publishUnboundEvent(' VENUE ', -1, ' pair ');
      expect((wire.publications.single['payload'] as Map)['screenNumber'], 0);
      wire.incoming.addError(StateError('secret'));
      wire.reconnects.addError(StateError('secret'));
      expect(codes, containsAll(['receive-failed', 'reconnect-failed']));
      await t.close();
      await t.close();
      await expectLater(t.connect(), throwsStateError);
      await expectLater(t.setScope(MqttScope(deviceId: 'd')), throwsStateError);
      await expectLater(t.publishPairingPresence('p'), throwsStateError);
    },
  );
  test(
    'INF-MQTT-SUBFAIL subscription failure must not create a second connection',
    () async {
      final wire = FailingWire()..failSubscribe = true;
      final t = transport(wire);
      await expectLater(t.connect(), throwsStateError);
      wire.failSubscribe = false;
      await t.connect();
      expect(wire.connects, 1);
      expect(wire.subscriptions.length, 2);
      await t.close();
    },
  );
  test(
    'INF-MQTT-FAIL closed pending connection and failures are safe',
    () async {
      final wire = FailingWire()..gate = Completer<void>();
      final t = transport(wire);
      final connecting = t.connect();
      await Future<void>.delayed(Duration.zero);
      final closing = t.close();
      wire.gate!.complete();
      await connecting;
      await closing;
      expect(wire.subscriptions, isEmpty);
      final failed = FailingWire()..failConnect = true;
      final t2 = transport(failed);
      await expectLater(t2.connect(), throwsStateError);
      failed.failConnect = false;
      await t2.connect();
      failed.failPublish = true;
      await expectLater(t2.publishPairingPresence('p'), throwsStateError);
      await t2.close();
      final callback = FakeMqtt();
      final t3 = transport(
        callback,
        onEvent: (_) => throw StateError('bad'),
        onFailure: (_) => throw StateError('bad'),
      );
      await t3.connect();
      callback.incoming.add(
        MqttPacket(
          'infini/tv/control/venue',
          utf8.encode('{"type":"refresh_checksum"}'),
        ),
      );
      await t3.close();
      for (final endpoint in [
        'ws://example.test/',
        'wss://example.test:1883',
        'wss://u:p@example.test',
        'wss://example.test/?token=p',
        'wss://example.test/#a',
      ]) {
        expect(
          () => MqttTransport(
            endpoint: Uri.parse(endpoint),
            clientId: 'c',
            username: 'u',
            password: 'p',
            scope: MqttScope(deviceId: 'd'),
            onEvent: (_) {},
            maxPayloadBytes: 1024,
          ),
          throwsArgumentError,
        );
      }
    },
  );
  test(
    'INF-MQTT-LIBRARY real binding configured and driven by fake mqtt_client',
    () async {
      final client = StubMqttClient();
      final wire = MqttClientWire(
        endpoint: Uri.parse('wss://offline.example.test/mqtt'),
        clientId: 'c',
        username: 'u',
        password: 'p',
        client: client,
      );
      expect(client.useWebSocket, true);
      expect(client.secure, false);
      expect(client.autoReconnect, true);
      expect(client.resubscribeOnAutoReconnect, false);
      expect(client.keepAlivePeriod, 60);
      expect(client.connectTimeoutPeriod, 8000);
      final events = <MqttPacket>[];
      final subscription = wire.messages.listen(events.add);
      var reconnects = 0;
      final recon = wire.reconnected.listen((_) {
        reconnects++;
      });
      await wire.connect();
      await wire.connect();
      await wire.subscribe('topic', 1);
      await wire.unsubscribe('topic');
      await wire.publish('topic', utf8.encode('hello'), 0, false);
      final builder = mqtt.MqttClientPayloadBuilder()..addString('hello');
      client.packets.add([
        mqtt.MqttReceivedMessage(
          'topic',
          mqtt.MqttPublishMessage()
              .toTopic('topic')
              .publishData(builder.payload!),
        ),
        mqtt.MqttReceivedMessage('topic', mqtt.MqttPingResponseMessage()),
      ]);
      client.onAutoReconnected!();
      await Future<void>.delayed(Duration.zero);
      expect(events.single.topic, 'topic');
      expect(utf8.decode(events.single.payload), 'hello');
      expect(reconnects, 1);
      client.nullSubscribe = true;
      await expectLater(wire.subscribe('topic', 1), throwsStateError);
      expect(client.operations, contains('publish:topic:hello:0:false'));
      await subscription.cancel();
      await recon.cancel();
      await wire.close();
      client.onAutoReconnected!();
      await client.packets.close();
      final unavailable = StubMqttClient()..failConnect = true;
      final failed = MqttClientWire(
        endpoint: Uri.parse('wss://offline.example.test/'),
        clientId: 'c',
        username: 'u',
        password: 'p',
        client: unavailable,
      );
      await expectLater(failed.connect(), throwsStateError);
      expect(unavailable.disconnects, 1);
      await failed.close();
      await unavailable.packets.close();
      final unused = MqttClientWire(
        endpoint: Uri.parse('wss://offline.example.test/'),
        clientId: 'c',
        username: 'u',
        password: 'p',
      );
      await unused.close();
    },
  );
}
