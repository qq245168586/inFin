import 'dart:async';
import 'dart:convert';
import 'dart:io';
import 'dart:typed_data';
import 'package:dio/dio.dart';
import 'package:test/test.dart';
import 'package:tv_contracts/tv_contracts.dart';
import 'package:tv_infrastructure/tv_infrastructure.dart';

const abcHash =
    'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad';
final policy = HttpPolicy(
  connectTimeout: Duration(seconds: 1),
  sendTimeout: Duration(seconds: 1),
  receiveTimeout: Duration(seconds: 1),
  maxGetAttempts: 3,
  retryDelay: Duration.zero,
);

class FakeHttp implements HttpClientAdapter {
  FakeHttp(this.reply);
  final ResponseBody Function(RequestOptions) reply;
  final requests = <RequestOptions>[];
  @override
  Future<ResponseBody> fetch(
    RequestOptions options,
    Stream<Uint8List>? requestStream,
    Future<void>? cancelFuture,
  ) async {
    requests.add(options);
    return reply(options);
  }

  @override
  void close({bool force = false}) {}
}

ApiGateway gateway(FakeHttp http) => ApiGateway(
  baseUri: Uri.parse('https://api.example.test/prefix'),
  headers:
      () => ApiIdentity(
        appVersion: 'test',
        deviceId: 'DEVICE-A',
        authorization: 'Bearer secret',
      ),
  policy: policy,
  adapter: http,
);
ResponseBody jsonReply(String json, int status) => ResponseBody.fromString(
  json,
  status,
  headers: {
    'content-type': ['application/json'],
  },
);

class FakeMqtt implements MqttWire {
  final incoming = StreamController<MqttPacket>.broadcast(sync: true);
  final reconnects = StreamController<void>.broadcast(sync: true);
  final subscriptions = <String>[];
  final publications = <Map<String, Object?>>[];
  int connects = 0;
  @override
  Stream<MqttPacket> get messages => incoming.stream;
  @override
  Stream<void> get reconnected => reconnects.stream;
  @override
  Future<void> connect() async {
    connects++;
  }

  @override
  Future<void> subscribe(String topic, int qos) async {
    expect(qos, 1);
    subscriptions.add(topic);
  }

  @override
  Future<void> unsubscribe(String topic) async {
    subscriptions.remove(topic);
  }

  @override
  Future<void> publish(
    String topic,
    List<int> payload,
    int qos,
    bool retain,
  ) async {
    publications.add({
      'topic': topic,
      'payload': jsonDecode(utf8.decode(payload)),
      'qos': qos,
      'retain': retain,
    });
  }

  @override
  Future<void> close() async {
    await incoming.close();
    await reconnects.close();
  }
}

void main() {
  late Directory dir;
  setUp(() async {
    dir = await Directory.systemTemp.createTemp('tv-infra-test-');
  });
  tearDown(() async {
    if (await dir.exists()) await dir.delete(recursive: true);
  });

  test('INF-HTTP-01 prefix-safe joining and centralized headers', () async {
    final http = FakeHttp((_) => jsonReply('{"ok":true}', 200));
    final api = gateway(http);
    expect(await api.getJson('/tv/daily-bundle', query: {'date': 'a & b'}), {
      'ok': true,
    });
    expect(http.requests.single.uri.path, '/prefix/tv/daily-bundle');
    expect(http.requests.single.uri.queryParameters, {'date': 'a & b'});
    expect(http.requests.single.headers['X-Infini-Device-Id'], 'DEVICE-A');
    expect(http.requests.single.followRedirects, false);
    api.close();
  });
  test('INF-HTTP-03 GET bounded retry, POST one, auth explicit', () async {
    final http = FakeHttp((_) => jsonReply('{}', 503));
    final api = gateway(http);
    await expectLater(api.getJson('/tv/current'), throwsA(isA<ApiFailure>()));
    expect(http.requests.length, 3);
    await expectLater(api.postJson('/tv/bind', {}), throwsA(isA<ApiFailure>()));
    expect(http.requests.length, 4);
    final auth = gateway(
      FakeHttp((_) => jsonReply('{"secret":"hidden"}', 401)),
    );
    await expectLater(
      auth.getJson('/tv/current'),
      throwsA(
        isA<ApiFailure>().having(
          (e) => e.kind,
          'kind',
          ApiFailureKind.authentication,
        ),
      ),
    );
  });
  test(
    'INF-HTTP-SEC rejects redirects and cross-origin media credentials',
    () async {
      final http = FakeHttp((_) => ResponseBody.fromString('abc', 200));
      final api = gateway(http);
      expect(
        await api
            .media(Uri.parse('https://cdn.example.test/video'), abcHash)
            .expand((v) => v)
            .toList(),
        utf8.encode('abc'),
      );
      expect(http.requests.single.headers.containsKey('Authorization'), false);
      expect(
        http.requests.single.headers.containsKey('X-Infini-Device-Id'),
        false,
      );
      final redirect = gateway(
        FakeHttp(
          (_) => ResponseBody.fromString(
            '',
            302,
            headers: {
              'location': ['https://other.example.test/'],
            },
          ),
        ),
      );
      await expectLater(
        redirect.getJson('/tv/current'),
        throwsA(
          isA<ApiFailure>().having(
            (e) => e.kind,
            'kind',
            ApiFailureKind.redirect,
          ),
        ),
      );
    },
  );
  test(
    'INF-STORE-01 atomic serialized JSON snapshots and hashed keys',
    () async {
      final store = JsonStore(dir);
      await Future.wait([
        store.write('../identity', {'value': 1}),
        store.write('../identity', {'value': 2}),
      ]);
      expect(await store.read('../identity'), {'value': 2});
      expect((await dir.list().toList()).length, 1);
      await store.delete('../identity');
      expect(await store.read('../identity'), null);
    },
  );
  test(
    'INF-CACHE-01 dedupe verified existing files and bounded queue',
    () async {
      var downloads = 0;
      final release = Completer<void>();
      final cache = MediaCache(
        root: dir,
        maxPending: 1,
        download: (uri, hash) async* {
          downloads++;
          await release.future;
          yield utf8.encode('abc');
        },
      );
      final resource = MediaResource(
        uri: Uri.parse('https://media.example.test/a'),
        checksum: abcHash,
        sizeBytes: 3,
      );
      final a = cache.ensure(resource), b = cache.ensure(resource);
      await expectLater(
        cache.ensure(
          MediaResource(uri: Uri.parse('https://media.example.test/b')),
        ),
        throwsA(isA<CacheFailure>()),
      );
      release.complete();
      final files = await Future.wait([a, b]);
      expect(downloads, 1);
      expect(files[0].path, files[1].path);
      expect(await files[0].readAsString(), 'abc');
      expect((await cache.ensure(resource)).path, files[0].path);
      expect(downloads, 1);
      expect(resource.cacheKey, matches(RegExp(r'^[0-9a-f]{64}$')));
    },
  );
  test(
    'INF-CACHE-04 corrupt data never becomes a local playable file',
    () async {
      final cache = MediaCache(
        root: dir,
        maxPending: 2,
        download: (_, __) => Stream.value(utf8.encode('bad')),
      );
      final resource = MediaResource(
        uri: Uri.parse('https://media.example.test/a'),
        checksum: abcHash,
        sizeBytes: 3,
      );
      await expectLater(cache.ensure(resource), throwsA(isA<CacheFailure>()));
      expect(await cache.find(resource), null);
      expect(
        await dir
            .list(recursive: true)
            .where((e) => e.path.endsWith('.download'))
            .toList(),
        isEmpty,
      );
      await expectLater(
        cache.downloadUpdate(MediaResource(uri: resource.uri)),
        throwsA(isA<CacheFailure>()),
      );
    },
  );
  test(
    'INF-MQTT-03 decoder rejects conflicting/device/unknown/malformed envelopes',
    () {
      final scope = MqttScope(deviceId: ' device-a ', namespace: ' Venue-A ');
      expect(scope.topics, [
        'infini/tv/control/venue-a',
        'infini/tv/session/venue-a',
      ]);
      final decoder = MqttEventDecoder(maxPayloadBytes: 4096);
      MqttEvent? decode(Map<String, Object?> body) => decoder.decode(
        scope.topics.first,
        utf8.encode(jsonEncode(body)),
        scope,
      );
      expect(
        decode({'type': 'refresh_checksum'})?.type,
        MqttMessageType.valueRefreshChecksum,
      );
      expect(decode({'type': 'clear_cache', 'deviceId': 'OTHER'}), null);
      expect(
        decode({'type': 'clear_cache', 'deviceId': 'DEVICE-A'})?.type,
        MqttMessageType.valueClearCache,
      );
      expect(
        decode({
          'type': 'refresh_checksum',
          'venueId': 'venue-a',
          'namespace': 'venue-b',
        }),
        null,
      );
      expect(
        decode({
          'type': 'session_updated',
          'sessionId': 's',
          'version': 1,
          'state': 'UNKNOWN',
          'serverNowMs': 1,
        }),
        null,
      );
      expect(decoder.decode(scope.topics.first, [255], scope), null);
      expect(
        () => MqttScope(deviceId: 'a', namespace: '+'),
        throwsArgumentError,
      );
    },
  );
  test(
    'INF-MQTT-01/02/06 one connection, rescope, pairing publication',
    () async {
      final wire = FakeMqtt();
      final events = <MqttEvent>[];
      final transport = MqttTransport(
        endpoint: Uri.parse('wss://broker.example.test/mqtt'),
        clientId: 'test',
        username: 'u',
        password: 'p',
        scope: MqttScope(deviceId: 'device-a'),
        onEvent: events.add,
        maxPayloadBytes: 4096,
        wire: wire,
      );
      await Future.wait([transport.connect(), transport.connect()]);
      expect(wire.connects, 1);
      expect(wire.subscriptions, [
        'infini/tv/control/__unbound__',
        'infini/tv/session/__unbound__',
      ]);
      await transport.setScope(
        MqttScope(deviceId: 'device-a', namespace: 'venue-a'),
      );
      wire.incoming.add(
        MqttPacket(
          'infini/tv/control/__unbound__',
          utf8.encode('{"type":"clear_cache","deviceId":"DEVICE-A"}'),
        ),
      );
      expect(events, isEmpty);
      await transport.publishPairingPresence(' pair ');
      expect(wire.publications.single, {
        'topic': 'infini/tv/pairing',
        'payload': {
          'type': 'tv_pairing_presence',
          'deviceId': 'DEVICE-A',
          'pairToken': 'PAIR',
        },
        'qos': 0,
        'retain': false,
      });
      await transport.close();
    },
  );
  test(
    'INF-DIAG-01 redaction, acknowledgement, retention, no recursion',
    () async {
      var now = DateTime.utc(2026, 1, 1);
      final spool = DiagnosticSpool(
        root: dir,
        now: () => now,
        redactor: DiagnosticRedactor(
          secrets: ['actual-secret'],
          maxStringLength: 1000,
          maxDepth: 6,
          maxCollectionEntries: 20,
        ),
      );
      final id = await spool.append({
        'type': 'NETWORK_ERROR',
        'message': 'actual-secret https://example.test/?token=abc',
        'context': {'Authorization': 'Bearer something', 'pairToken': 'PAIR'},
      });
      expect(id, isNotNull);
      final file =
          (await dir.list().where((e) => e is File).toList()).single as File;
      final contents = await file.readAsString();
      expect(contents, isNot(contains('actual-secret')));
      expect(contents, isNot(contains('Bearer something')));
      expect(contents, isNot(contains('token=abc')));
      expect(await spool.uploadPending((_, __) async => 'wrong'), 0);
      expect(await file.exists(), true);
      expect(
        await spool.uploadPending((_, event) async => event['id'] as String),
        1,
      );
      await spool.append({'message': 'old'});
      now = now.add(Duration(days: 11));
      await spool.cleanup();
      expect(await dir.list().toList(), isEmpty);
    },
  );
}
