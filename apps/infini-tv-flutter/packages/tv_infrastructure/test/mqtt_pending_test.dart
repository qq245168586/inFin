import 'dart:async';
import 'package:mqtt_client/mqtt_client.dart' as mqtt;
import 'package:test/test.dart';
import 'package:tv_infrastructure/tv_infrastructure.dart';
import 'mqtt_boundary_test.dart' show StubMqttClient;

class PendingMqttClient extends StubMqttClient {
  final pending = Completer<mqtt.MqttClientConnectionStatus?>();
  int attempts = 0;
  @override
  Future<mqtt.MqttClientConnectionStatus?> connect([
    String? username,
    String? password,
  ]) {
    attempts++;
    return pending.future;
  }

  void finish() => pending.complete(
    mqtt.MqttClientConnectionStatus()
      ..state = mqtt.MqttConnectionState.connected,
  );
}

MqttClientWire pendingWire(PendingMqttClient client) => MqttClientWire(
  endpoint: Uri.parse('wss://offline.example.test/mqtt'),
  clientId: 'c',
  username: 'u',
  password: 'p',
  client: client,
);

void main() {
  test(
    'INF-MQTT-PENDING close waits for handshake and rejects late success',
    () async {
      final client = PendingMqttClient();
      final wire = pendingWire(client);
      final connecting = expectLater(wire.connect(), throwsStateError);
      var closed = false;
      final closing = wire.close().then((_) {
        closed = true;
      });
      try {
        await Future<void>.delayed(Duration.zero);
        expect(closed, false);
        expect(client.disconnects, 0);
        expect(client.autoReconnect, false);
      } finally {
        client.finish();
        await connecting;
        await closing;
        await client.packets.close();
      }
      expect(client.packets.hasListener, false);
      expect(client.disconnects, greaterThan(0));
      await expectLater(wire.connect(), throwsStateError);
      await wire.close();
    },
  );

  test(
    'INF-MQTT-TIMEOUT unresolved handshake blocks retry and bounded close',
    () async {
      final client = PendingMqttClient();
      final wire = pendingWire(client);
      try {
        await expectLater(wire.connect(), throwsStateError);
        expect(client.disconnects, 0);
        await expectLater(wire.connect(), throwsStateError);
        expect(client.attempts, 1);
        await expectLater(wire.close(), throwsStateError);
        expect(client.disconnects, 0);
      } finally {
        client.finish();
        await wire.close();
        await client.packets.close();
      }
      expect(client.packets.hasListener, false);
    },
  );

  test(
    'INF-MQTT-PENDING-ERROR late handshake error is consumed during close',
    () async {
      final client = PendingMqttClient();
      final wire = pendingWire(client);
      final connecting = expectLater(wire.connect(), throwsStateError);
      final closing = wire.close();
      client.pending.completeError(StateError('secret handshake detail'));
      await connecting;
      await closing;
      expect(client.packets.hasListener, false);
      await client.packets.close();
    },
  );
}
