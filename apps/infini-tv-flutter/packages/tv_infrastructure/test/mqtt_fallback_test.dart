import 'dart:async';
import 'dart:convert';
import 'package:test/test.dart';
import 'package:tv_infrastructure/tv_infrastructure.dart';
import 'mqtt_boundary_test.dart' show FailingWire;

final primaryBroker = Uri.parse('wss://primary.example.test/mqtt');
final backupBroker = Uri.parse('wss://backup.example.test/mqtt');

class TracedWire extends FailingWire {
  TracedWire(this.name, this.trace);
  final String name;
  final List<String> trace;
  bool closed = false, failClose = false;
  Completer<void>? closeGate;
  @override
  Future<void> connect() async {
    trace.add('connect:$name');
    if (closed) throw StateError('closed test wire');
    await super.connect();
  }

  @override
  Future<void> close() async {
    trace.add('close:$name');
    await closeGate?.future;
    if (failClose) throw StateError('private close failure');
    if (!closed) {
      closed = true;
      await super.close();
    }
  }
}

MqttTransport switchingTransport(
  MqttWire Function(Uri) factory, {
  Uri? fallback,
  FutureOr<void> Function()? onConnected,
  void Function(MqttEvent)? onEvent,
}) => MqttTransport(
  endpoint: primaryBroker,
  fallbackEndpoint: fallback ?? backupBroker,
  clientId: 'test',
  username: 'explicit-user',
  password: 'explicit-secret',
  scope: MqttScope(deviceId: 'device', namespace: 'venue'),
  maxPayloadBytes: 4096,
  wireFactory: factory,
  onEvent: onEvent ?? (_) {},
  onConnected: onConnected,
);

void main() {
  test(
    'INF-MQTT-FALLBACK threshold and old wire close precede explicit backup connect',
    () async {
      final trace = <String>[];
      final primary = TracedWire('primary', trace)..failConnect = true;
      final backup = TracedWire('backup', trace);
      var ready = 0;
      final transport = switchingTransport(
        (endpoint) {
          trace.add(
            'factory:${endpoint == primaryBroker ? 'primary' : 'backup'}',
          );
          if (endpoint == backupBroker) expect(primary.closed, true);
          return endpoint == primaryBroker ? primary : backup;
        },
        onConnected: () {
          ready++;
        },
      );
      await expectLater(transport.connect(), throwsStateError);
      expect(ready, 0);
      expect(trace, ['factory:primary', 'connect:primary']);
      await Future.wait([transport.connect(), transport.connect()]);
      expect(trace, [
        'factory:primary',
        'connect:primary',
        'connect:primary',
        'close:primary',
        'factory:backup',
        'connect:backup',
      ]);
      expect(ready, 1);
      expect(backup.subscriptions.toSet(), {
        'infini/tv/control/venue',
        'infini/tv/session/venue',
      });
      await transport.connect();
      expect(backup.connects, 1);
      expect(ready, 1);
      await transport.publishPairingPresence('pair');
      expect(backup.publications.length, 1);
      await transport.close();
      expect(backup.closed, true);
    },
  );
  test(
    'INF-MQTT-FALLBACK-BOUNDED each caller attempt is primary first after both endpoints fail',
    () async {
      final trace = <String>[], created = <TracedWire>[];
      final transport = switchingTransport((endpoint) {
        if (created.isNotEmpty) expect(created.last.closed, true);
        final wire = TracedWire(
          endpoint == primaryBroker ? 'primary' : 'backup',
          trace,
        )..failConnect = true;
        created.add(wire);
        return wire;
      });
      await expectLater(transport.connect(), throwsStateError);
      await expectLater(transport.connect(), throwsStateError);
      expect(trace.where((e) => e.startsWith('connect:')).toList(), [
        'connect:primary',
        'connect:primary',
        'connect:backup',
      ]);
      await expectLater(transport.connect(), throwsStateError);
      expect(trace.where((e) => e.startsWith('connect:')).toList(), [
        'connect:primary',
        'connect:primary',
        'connect:backup',
        'connect:primary',
        'connect:backup',
      ]);
      expect(created.length, 4);
      await transport.close();
      expect(created.every((w) => w.closed), true);
    },
  );
  test(
    'INF-MQTT-FALLBACK-SCOPE latest binding survives switch and active backup reconnect',
    () async {
      final trace = <String>[], events = <MqttEvent>[];
      final primary = TracedWire('primary', trace)..failConnect = true;
      final backup = TracedWire('backup', trace);
      var connected = 0;
      final transport = switchingTransport(
        (endpoint) => endpoint == primaryBroker ? primary : backup,
        onConnected: () {
          connected++;
        },
        onEvent: events.add,
      );
      await expectLater(transport.connect(), throwsStateError);
      primary.closeGate = Completer<void>();
      final connecting = transport.connect();
      await Future<void>.delayed(Duration.zero);
      final scopeChange = transport.setScope(
        MqttScope(deviceId: 'device', namespace: 'other'),
      );
      primary.incoming.add(
        MqttPacket(
          'infini/tv/control/venue',
          utf8.encode('{"type":"refresh_checksum"}'),
        ),
      );
      primary.closeGate!.complete();
      await connecting;
      await scopeChange;
      expect(events, isEmpty);
      expect(backup.subscriptions.toSet(), {
        'infini/tv/control/other',
        'infini/tv/session/other',
      });
      backup.reconnects.add(null);
      await transport.setScope(
        MqttScope(deviceId: 'device', namespace: 'other'),
      );
      expect(connected, 2);
      expect(backup.connects, 1);
      backup.incoming.add(
        MqttPacket(
          'infini/tv/control/other',
          utf8.encode('{"type":"refresh_checksum"}'),
        ),
      );
      expect(events.length, 1);
      await transport.close();
    },
  );
  test(
    'INF-MQTT-FALLBACK-SUBSCRIBE successful primary subscription failure never selects backup',
    () async {
      final trace = <String>[], endpoints = <Uri>[];
      final primary = TracedWire('primary', trace)..failSubscribe = true;
      var ready = 0;
      final transport = switchingTransport(
        (uri) {
          endpoints.add(uri);
          return primary;
        },
        onConnected: () {
          ready++;
        },
      );
      await expectLater(transport.connect(), throwsStateError);
      await expectLater(transport.connect(), throwsStateError);
      expect(endpoints, [primaryBroker]);
      expect(primary.connects, 1);
      expect(ready, 0);
      primary.failSubscribe = false;
      await transport.connect();
      expect(ready, 1);
      await transport.close();
    },
  );
  test(
    'INF-MQTT-FALLBACK-CLOSE close during failover prevents new connection',
    () async {
      final trace = <String>[], endpoints = <Uri>[];
      final primary = TracedWire('primary', trace)..failConnect = true;
      final transport = switchingTransport((uri) {
        endpoints.add(uri);
        return primary;
      });
      await expectLater(transport.connect(), throwsStateError);
      primary.closeGate = Completer<void>();
      final connecting = transport.connect();
      final outcome = connecting.then<void>((_) {}, onError: (Object _) {});
      await Future<void>.delayed(Duration.zero);
      final closing = transport.close();
      primary.closeGate!.complete();
      await outcome;
      await closing;
      expect(endpoints, [primaryBroker]);
      expect(primary.closed, true);
    },
  );
  test(
    'INF-MQTT-FALLBACK-CLOSE-ERROR cannot open a second wire when old close fails',
    () async {
      final trace = <String>[], endpoints = <Uri>[];
      final primary =
          TracedWire('primary', trace)
            ..failConnect = true
            ..failClose = true;
      final transport = switchingTransport((uri) {
        endpoints.add(uri);
        return primary;
      });
      await expectLater(transport.connect(), throwsStateError);
      await expectLater(transport.connect(), throwsStateError);
      expect(endpoints, [primaryBroker]);
      await expectLater(transport.connect(), throwsStateError);
      expect(endpoints, [primaryBroker]);
      expect(primary.connects, 2);
      primary.failClose = false;
      await transport.close();
    },
  );
  test(
    'INF-MQTT-FALLBACK-CONFIG rejects plaintext bad port and ambiguous injection before constructing',
    () async {
      var constructed = 0;
      MqttWire factory(Uri _) {
        constructed++;
        return FailingWire();
      }

      for (final endpoint in [
        'ws://backup.example.test/mqtt',
        'wss://backup.example.test:1883/mqtt',
        'wss://user:password@backup.example.test/mqtt',
        'wss://backup.example.test/mqtt?token=x',
        'wss://backup.example.test/mqtt#x',
      ]) {
        expect(
          () => switchingTransport(factory, fallback: Uri.parse(endpoint)),
          throwsArgumentError,
        );
      }
      expect(constructed, 0);
      expect(
        () => MqttTransport(
          endpoint: primaryBroker,
          fallbackEndpoint: backupBroker,
          clientId: 'c',
          username: 'u',
          password: 'p',
          scope: MqttScope(deviceId: 'd'),
          onEvent: (_) {},
          maxPayloadBytes: 4096,
          wire: FailingWire(),
        ),
        throwsArgumentError,
      );
      expect(
        () => MqttTransport(
          endpoint: primaryBroker,
          clientId: 'c',
          username: 'u',
          password: 'p',
          scope: MqttScope(deviceId: 'd'),
          onEvent: (_) {},
          maxPayloadBytes: 4096,
          wire: FailingWire(),
          wireFactory: factory,
        ),
        throwsArgumentError,
      );
    },
  );
  test(
    'INF-MQTT-FALLBACK-DUPLICATE same endpoint never creates redundant candidates',
    () async {
      final wire = FailingWire()..failConnect = true;
      var created = 0;
      final transport = switchingTransport((_) {
        created++;
        return wire;
      }, fallback: primaryBroker.replace(port: 443));
      for (var i = 0; i < 3; i++) {
        await expectLater(transport.connect(), throwsStateError);
      }
      expect(created, 1);
      expect(wire.connects, 3);
      await transport.close();
    },
  );
}
