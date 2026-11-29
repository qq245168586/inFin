import 'dart:async';
import 'package:test/test.dart';
import 'package:tv_infrastructure/tv_infrastructure.dart';
import 'mqtt_boundary_test.dart' show FailingWire;

MqttTransport connectedTransport(
  FailingWire wire,
  FutureOr<void> Function() onConnected, {
  void Function(String)? onFailure,
}) => MqttTransport(
  endpoint: Uri.parse('wss://broker.example.test/mqtt'),
  clientId: 'test',
  username: 'u',
  password: 'p',
  scope: MqttScope(deviceId: 'device', namespace: 'venue'),
  maxPayloadBytes: 4096,
  wire: wire,
  onEvent: (_) {},
  onConnected: onConnected,
  onFailure: onFailure,
);

void main() {
  test(
    'INF-MQTT-CONNECTED initial and auto resubscribe notify once and only after subscriptions',
    () async {
      final wire = FailingWire();
      final snapshots = <Set<String>>[];
      final transport = connectedTransport(wire, () {
        snapshots.add(wire.subscriptions.toSet());
      });
      await Future.wait([transport.connect(), transport.connect()]);
      expect(snapshots, [
        {'infini/tv/control/venue', 'infini/tv/session/venue'},
      ]);
      await transport.connect();
      expect(snapshots.length, 1);
      await transport.setScope(
        MqttScope(deviceId: 'device', namespace: 'other'),
      );
      wire.reconnects.add(null);
      await transport.setScope(
        MqttScope(deviceId: 'device', namespace: 'other'),
      );
      expect(snapshots.length, 2);
      expect(snapshots.last, {
        'infini/tv/control/other',
        'infini/tv/session/other',
      });
      await transport.close();
    },
  );
  test(
    'INF-MQTT-CONNECTED-FAIL failures never notify and successful guarded retries do',
    () async {
      final wire = FailingWire()..failConnect = true;
      var connected = 0;
      final transport = connectedTransport(wire, () {
        connected++;
      });
      await expectLater(transport.connect(), throwsStateError);
      expect(connected, 0);
      wire.failConnect = false;
      wire.failSubscribe = true;
      await expectLater(transport.connect(), throwsStateError);
      expect(connected, 0);
      wire.failSubscribe = false;
      await transport.connect();
      expect(connected, 1);
      expect(wire.connects, 2);
      wire.failSubscribe = true;
      wire.reconnects.add(null);
      await Future<void>.delayed(Duration.zero);
      expect(connected, 1);
      wire.failSubscribe = false;
      wire.reconnects.add(null);
      await transport.setScope(
        MqttScope(deviceId: 'device', namespace: 'venue'),
      );
      expect(connected, 2);
      await transport.close();
    },
  );
  test(
    'INF-MQTT-CONNECTED-OBSERVER async parent work may reenter serializer and failures are isolated',
    () async {
      final wire = FailingWire();
      final completed = Completer<void>();
      final failures = <String>[];
      late MqttTransport transport;
      transport = connectedTransport(wire, () async {
        await transport.publishPairingPresence('pair');
        completed.complete();
        throw StateError('observer-secret');
      }, onFailure: failures.add);
      await transport.connect();
      await completed.future.timeout(Duration(seconds: 2));
      await Future<void>.delayed(Duration.zero);
      expect(wire.publications.length, 1);
      expect(failures, ['connected-callback-failed']);
      await transport.close();
    },
  );
  test(
    'INF-MQTT-CONNECTED-CLOSE no success notification when close wins in-flight connect',
    () async {
      final wire = FailingWire()..gate = Completer<void>();
      var connected = 0;
      final transport = connectedTransport(wire, () {
        connected++;
      });
      final connecting = transport.connect();
      await Future<void>.delayed(Duration.zero);
      final closing = transport.close();
      wire.gate!.complete();
      await connecting;
      await closing;
      expect(connected, 0);
    },
  );
}
