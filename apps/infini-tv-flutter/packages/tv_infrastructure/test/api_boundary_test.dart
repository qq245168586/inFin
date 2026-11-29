import 'dart:io';
import 'dart:convert';
import 'dart:typed_data';
import 'package:dio/dio.dart';
import 'package:test/test.dart';
import 'package:tv_contracts/tv_contracts.dart';
import 'package:tv_infrastructure/tv_infrastructure.dart';
import 'infrastructure_test.dart'
    show FakeHttp, policy, gateway, jsonReply, abcHash;

void main() {
  test(
    'INF-HTTP-POST-IO sends a JSON object through the real adapter',
    () async {
      final server = await HttpServer.bind(InternetAddress.loopbackIPv4, 0);
      Object? received;
      bool browserSessionHeader = false;
      server.listen((request) async {
        browserSessionHeader = request.headers.value(ApiHeaders.client) != null;
        received = jsonDecode(await utf8.decoder.bind(request).join());
        request.response.headers.contentType = ContentType.json;
        request.response.write('{"ok":true}');
        await request.response.close();
      });
      final api = ApiGateway(
        baseUri: Uri.parse('http://127.0.0.1:${server.port}/base'),
        headers: () => const ApiIdentity(appVersion: 'test'),
        policy: policy,
        testOnlyAllowLoopbackHttp: true,
      );
      try {
        final body = {'deviceId': 'TEST-DEVICE', 'screenNumber': 1};
        await api.postJson('/heartbeat', body);
        expect(received, body);
        expect(
          browserSessionHeader,
          isFalse,
          reason: 'TV must not enter browser-cookie authentication',
        );
      } finally {
        api.close();
        await server.close(force: true);
      }
    },
  );
  test(
    'INF-HTTP-REDIRECT-IO redirect never reaches a second local origin',
    () async {
      final origin = await HttpServer.bind(InternetAddress.loopbackIPv4, 0);
      final destination = await HttpServer.bind(
        InternetAddress.loopbackIPv4,
        0,
      );
      var destinationRequests = 0;
      destination.listen((request) async {
        destinationRequests++;
        await request.response.close();
      });
      origin.listen((request) async {
        expect(
          request.headers.value('authorization'),
          'Bearer local-test-only',
        );
        request.response.statusCode = HttpStatus.found;
        request.response.headers.set(
          'location',
          'http://127.0.0.1:${destination.port}/target',
        );
        await request.response.close();
      });
      final api = ApiGateway(
        baseUri: Uri.parse('http://127.0.0.1:${origin.port}/base'),
        headers:
            () => ApiIdentity(
              appVersion: 'test',
              authorization: 'Bearer local-test-only',
            ),
        policy: policy,
        testOnlyAllowLoopbackHttp: true,
      );
      try {
        await expectLater(
          api.getJson('/redirect'),
          throwsA(
            isA<ApiFailure>().having(
              (e) => e.kind,
              'kind',
              ApiFailureKind.redirect,
            ),
          ),
        );
        expect(destinationRequests, 0);
      } finally {
        api.close();
        await origin.close(force: true);
        await destination.close(force: true);
      }
    },
  );
  test('INF-HTTP-VALIDATION secure URI and prefix traversal matrix', () async {
    for (final url in [
      'http://api.example.test/',
      'https://u:p@api.example.test/',
      'https://api.example.test/#a',
      'https://api.example.test/?x=1',
      'file:///a',
    ]) {
      expect(
        () => ApiGateway(
          baseUri: Uri.parse(url),
          headers: () => ApiIdentity(appVersion: 't'),
          policy: policy,
        ),
        throwsA(isA<ApiFailure>()),
      );
    }
    final api = gateway(FakeHttp((_) => jsonReply('{}', 200)));
    for (final path in [
      '//other.test/a',
      'https://other.test/a',
      '/../a',
      '/%2e%2e/a',
      '/%252e/a',
      '/a%2fb',
      '/a\\b',
      '/a?x=1',
      '/a#x',
      '/%ff',
    ]) {
      expect(() => api.resolve(path), throwsA(isA<ApiFailure>()), reason: path);
    }
    expect(api.resolve('a%20b').path, '/prefix/a%20b');
    expect(HttpPolicy.defaults().maxGetAttempts, 3);
    for (final timeout in [Duration.zero, Duration(milliseconds: -1)]) {
      expect(
        () => HttpPolicy(
          connectTimeout: timeout,
          sendTimeout: Duration(seconds: 1),
          receiveTimeout: Duration(seconds: 1),
          maxGetAttempts: 1,
          retryDelay: Duration.zero,
        ),
        throwsArgumentError,
      );
    }
    expect(
      () => HttpPolicy(
        connectTimeout: Duration(seconds: 1),
        sendTimeout: Duration.zero,
        receiveTimeout: Duration(seconds: 1),
        maxGetAttempts: 1,
        retryDelay: Duration.zero,
      ),
      throwsArgumentError,
    );
    expect(
      () => HttpPolicy(
        connectTimeout: Duration(seconds: 1),
        sendTimeout: Duration(seconds: 1),
        receiveTimeout: Duration.zero,
        maxGetAttempts: 1,
        retryDelay: Duration.zero,
      ),
      throwsArgumentError,
    );
    expect(
      () => HttpPolicy(
        connectTimeout: Duration(seconds: 1),
        sendTimeout: Duration(seconds: 1),
        receiveTimeout: Duration(seconds: 1),
        maxGetAttempts: 0,
        retryDelay: Duration.zero,
      ),
      throwsArgumentError,
    );
    expect(
      () => HttpPolicy(
        connectTimeout: Duration(seconds: 1),
        sendTimeout: Duration(seconds: 1),
        receiveTimeout: Duration(seconds: 1),
        maxGetAttempts: 1,
        retryDelay: Duration(milliseconds: -1),
      ),
      throwsArgumentError,
    );
  });
  test(
    'INF-HTTP-FAILURE all Dio categories have safe terminal outcomes',
    () async {
      for (final entry
          in {
            DioExceptionType.connectionTimeout: ApiFailureKind.timeout,
            DioExceptionType.sendTimeout: ApiFailureKind.timeout,
            DioExceptionType.receiveTimeout: ApiFailureKind.timeout,
            DioExceptionType.cancel: ApiFailureKind.cancelled,
            DioExceptionType.badCertificate: ApiFailureKind.insecureUri,
            DioExceptionType.connectionError: ApiFailureKind.network,
            DioExceptionType.unknown: ApiFailureKind.network,
          }.entries) {
        final http = FakeHttp(
          (o) =>
              throw DioException(
                requestOptions: o,
                type: entry.key,
                message: 'credential-secret',
              ),
        );
        final api = gateway(http);
        await expectLater(
          api.getJson('/a'),
          throwsA(
            isA<ApiFailure>()
                .having((e) => e.kind, 'kind', entry.value)
                .having(
                  (e) => e.toString(),
                  'safe',
                  isNot(contains('credential-secret')),
                ),
          ),
        );
        expect(
          http.requests.length,
          [ApiFailureKind.timeout, ApiFailureKind.network].contains(entry.value)
              ? 3
              : 1,
        );
        api.close();
      }
      for (final data in ['[]', 'bad', 'null', 'true']) {
        await expectLater(
          gateway(FakeHttp((_) => jsonReply(data, 200))).getJson('/a'),
          throwsA(
            isA<ApiFailure>().having(
              (e) => e.kind,
              'kind',
              ApiFailureKind.invalidResponse,
            ),
          ),
        );
      }
      for (final status in [403, 404, 429, 500, 200]) {
        final http = FakeHttp((_) => jsonReply('{}', status));
        final api = gateway(http);
        if (status == 200) {
          expect(await api.postJson('/a', {'a': 1}), {});
          expect(http.requests.single.data, '{"a":1}');
        } else {
          await expectLater(api.getJson('/a'), throwsA(isA<ApiFailure>()));
        }
      }
      final recover = FakeHttp((o) => jsonReply('{}', 200));
      expect(await gateway(recover).getJson('/a'), {});
    },
  );
  test(
    'INF-HTTP-HOOK terminal failure reporting excludes diagnostics and recursion',
    () async {
      var reports = 0;
      final operationCodes = <String>[];
      late ApiGateway api;
      final http = FakeHttp((_) => jsonReply('{}', 503));
      api = ApiGateway(
        baseUri: Uri.parse('https://example.test/base'),
        headers: () => ApiIdentity(appVersion: 'test'),
        policy: policy,
        adapter: http,
        onFailure: (failure, operationCode) async {
          reports++;
          operationCodes.add(operationCode);
          await expectLater(api.getJson('/a'), throwsA(isA<ApiFailure>()));
          throw StateError('observer failure');
        },
      );
      await expectLater(
        api.getJson('/a', query: {'secret': 'value'}),
        throwsA(isA<ApiFailure>()),
      );
      expect(reports, 1);
      expect(operationCodes, ['GET']);
      expect(http.requests.length, 6);
      await expectLater(
        api.postNdjson('/tv/diagnostics', Uint8List(0)),
        throwsA(isA<ApiFailure>()),
      );
      expect(reports, 1);
      expect(http.requests.length, 7);
      await expectLater(
        api.getJson('/a'),
        throwsA(
          isA<ApiFailure>().having((e) => e.status, 'original status', 503),
        ),
      );
      expect(reports, 2);
      expect(operationCodes, ['GET', 'GET']);
    },
  );
  test(
    'INF-HTTP-HOOK-PRIVACY failure observer exposes only category status and operation',
    () async {
      final observed = <(ApiFailureKind, int?, String, String)>[];
      final http = FakeHttp((options) {
        if (options.responseType == ResponseType.stream) {
          return ResponseBody(
            Stream<Uint8List>.error(StateError('stream-body-secret')),
            200,
          );
        }
        if (options.method == 'POST') {
          return jsonReply('{"error":"response-body-secret"}', 401);
        }
        throw DioException(
          requestOptions: options,
          type: DioExceptionType.connectionError,
          message: 'transport-secret ${options.uri} ${options.headers}',
        );
      });
      final api = ApiGateway(
        baseUri: Uri.parse('https://private-host.example.test/private-prefix'),
        headers:
            () => ApiIdentity(
              appVersion: 'test',
              authorization: 'Bearer credential-secret',
              pairToken: 'pair-secret',
            ),
        policy: policy,
        adapter: http,
        onFailure: (failure, code) {
          observed.add((
            failure.kind,
            failure.status,
            code,
            failure.toString(),
          ));
        },
      );
      await expectLater(
        api.getJson('/path-secret', query: {'token': 'query-secret'}),
        throwsA(isA<ApiFailure>()),
      );
      await expectLater(
        api.postJson('/path-secret', {'password': 'request-body-secret'}),
        throwsA(isA<ApiFailure>()),
      );
      await expectLater(
        api
            .media(
              Uri.parse(
                'https://private-host.example.test/media-secret?token=query-secret',
              ),
              null,
            )
            .toList(),
        throwsA(isA<ApiFailure>()),
      );
      expect(observed.map((entry) => (entry.$1, entry.$2, entry.$3)).toList(), [
        (ApiFailureKind.network, null, 'GET'),
        (ApiFailureKind.authentication, 401, 'POST'),
        (ApiFailureKind.network, null, 'MEDIA'),
      ]);
      for (final sensitive in [
        'private-host',
        'private-prefix',
        'path-secret',
        'query-secret',
        'credential-secret',
        'pair-secret',
        'request-body-secret',
        'response-body-secret',
        'stream-body-secret',
        'transport-secret',
        'media-secret',
      ]) {
        expect(observed.toString(), isNot(contains(sensitive)));
      }
      api.close();
    },
  );
  test(
    'INF-HTTP-HOOK-DIAGNOSTICS invalid diagnostic acknowledgements never recurse',
    () async {
      final reports = <String>[];
      final api = ApiGateway(
        baseUri: Uri.parse('https://example.test/base'),
        headers: () => ApiIdentity(appVersion: 'test'),
        policy: policy,
        adapter: FakeHttp((_) => jsonReply('invalid-body-secret', 200)),
        onFailure: (failure, code) => reports.add(code),
      );
      await expectLater(
        api.postNdjson('/tv/diagnostics', Uint8List(0)),
        throwsA(
          isA<ApiFailure>().having(
            (e) => e.kind,
            'kind',
            ApiFailureKind.invalidResponse,
          ),
        ),
      );
      expect(reports, isEmpty);
      api.close();
    },
  );
  test(
    'INF-HTTP-HOOK-JSON invalid JSON also reports a safe terminal failure',
    () async {
      final failures = <ApiFailure>[];
      final api = ApiGateway(
        baseUri: Uri.parse('https://example.test/'),
        headers: () => ApiIdentity(appVersion: 't'),
        policy: policy,
        adapter: FakeHttp((_) => jsonReply('bad', 200)),
        onFailure: (e, _) => failures.add(e),
      );
      await expectLater(api.getJson('/a'), throwsA(isA<ApiFailure>()));
      expect(failures.single.kind, ApiFailureKind.invalidResponse);
    },
  );
  test(
    'INF-HTTP-LOCAL real Dio IO adapter loopback allowance is test-only',
    () async {
      final server = await HttpServer.bind(InternetAddress.loopbackIPv4, 0);
      final requests = <String>[];
      server.listen((request) async {
        requests.add(request.uri.path);
        request.response.headers.contentType = ContentType.json;
        request.response.write('{"local":true}');
        await request.response.close();
      });
      final uri = Uri.parse('http://127.0.0.1:${server.port}/base/');
      expect(
        () => ApiGateway(
          baseUri: uri,
          headers: () => ApiIdentity(appVersion: 't'),
          policy: policy,
        ),
        throwsA(isA<ApiFailure>()),
      );
      final api = ApiGateway(
        baseUri: uri,
        headers: () => ApiIdentity(appVersion: 't'),
        policy: policy,
        testOnlyAllowLoopbackHttp: true,
      );
      try {
        expect(await api.getJson('/a'), {'local': true});
        expect(requests, ['/base/a']);
      } finally {
        api.close();
        await server.close(force: true);
      }
    },
  );
  test(
    'INF-HTTP-MEDIA trusted headers, redirect disposal and stream failure',
    () async {
      final http = FakeHttp((_) => ResponseBody.fromString('abc', 200));
      final api = gateway(http);
      await api
          .media(Uri.parse('https://api.example.test/a'), abcHash)
          .drain<void>();
      expect(http.requests.single.headers['Authorization'], 'Bearer secret');
      expect(http.requests.single.headers['X-Infini-Media-Checksum'], abcHash);
      for (final status in [301, 401, 404]) {
        await expectLater(
          gateway(
            FakeHttp((_) => ResponseBody.fromString('', status)),
          ).media(Uri.parse('https://cdn.example.test/a'), null).toList(),
          throwsA(isA<ApiFailure>()),
        );
      }
      await expectLater(
        api.media(Uri.parse('http://example.test/a'), null).toList(),
        throwsA(isA<ApiFailure>()),
      );
      final failed = gateway(
        FakeHttp(
          (_) =>
              ResponseBody(Stream<Uint8List>.error(StateError('secret')), 200),
        ),
      );
      await expectLater(
        failed.media(Uri.parse('https://cdn.example.test/a'), null).toList(),
        throwsA(isA<ApiFailure>()),
      );
      final identity = ApiIdentity(
        appVersion: 'v',
        deviceId: 'd',
        namespace: 'n',
        screenNumber: 2,
        pairToken: 'p',
      );
      expect(
        identity.toHeaders().values,
        containsAll(['v', 'd', 'n', '2', 'p']),
      );
    },
  );
}
