import 'dart:convert';
import 'dart:io';
import 'dart:typed_data';
import 'package:dio/dio.dart';
import 'package:test/test.dart';
import 'package:tv_infrastructure/tv_infrastructure.dart';
import 'infrastructure_test.dart' show FakeHttp, policy, jsonReply, abcHash;

final primary = Uri.parse('https://primary.example.test/api/v1');
final backup = Uri.parse('https://backup.example.test/backup/v2');
ApiGateway fallbackGateway(
  FakeHttp http, {
  Uri? fallback,
  HttpPolicy? httpPolicy,
  void Function(ApiFailure, String)? onFailure,
}) => ApiGateway(
  baseUri: primary,
  fallbackBaseUri: fallback ?? backup,
  headers:
      () => ApiIdentity(
        appVersion: 'test',
        authorization: 'Bearer explicit-only',
        pairToken: 'pair-only',
      ),
  policy: httpPolicy ?? policy,
  adapter: http,
  onFailure: onFailure,
);
DioException network(
  RequestOptions options, [
  DioExceptionType type = DioExceptionType.connectionError,
]) => DioException(
  requestOptions: options,
  type: type,
  message: 'private-transport-detail',
);

void main() {
  test(
    'INF-FALLBACK-CACHE staged partial primary is discarded before verified backup retry',
    () async {
      final directory = await Directory.systemTemp.createTemp(
        'tv-fallback-cache-',
      );
      var primaryAttempts = 0;
      final http = FakeHttp((options) {
        if (options.uri.host == primary.host) {
          primaryAttempts++;
          if (primaryAttempts == 1) {
            return ResponseBody(() async* {
              yield Uint8List.fromList([120]);
              throw network(options);
            }(), 200);
          }
          throw network(options);
        }
        return ResponseBody.fromString('abc', 200);
      });
      final api = fallbackGateway(http);
      final cache = MediaCache(
        root: directory,
        download: api.media,
        maxPending: 1,
        delay: (_) async {},
      );
      final resource = MediaResource(
        uri: Uri.parse('https://primary.example.test/api/v1/media/a'),
        checksum: abcHash,
        sizeBytes: 3,
      );
      try {
        final file = await cache.ensure(resource);
        expect(await file.readAsString(), 'abc');
        expect(primaryAttempts, 2);
        expect(http.requests.map((r) => r.uri.host).toList(), [
          primary.host,
          primary.host,
          backup.host,
        ]);
        await cache.ensure(resource);
        expect(http.requests.length, 3);
        expect(
          await directory
              .list(recursive: true)
              .where((f) => f.path.endsWith('.download'))
              .toList(),
          isEmpty,
        );
      } finally {
        api.close();
        await directory.delete(recursive: true);
      }
    },
  );
  test(
    'INF-FALLBACK-ACCUMULATED threshold crosses calls and status never falls through after arming',
    () async {
      var responseStatus = 0;
      final http = FakeHttp((options) {
        if (options.uri.host == backup.host) return jsonReply('{}', 200);
        if (responseStatus != 0) return jsonReply('{}', responseStatus);
        throw network(options);
      });
      final api = fallbackGateway(
        http,
        httpPolicy: HttpPolicy(
          connectTimeout: policy.connectTimeout,
          sendTimeout: policy.sendTimeout,
          receiveTimeout: policy.receiveTimeout,
          maxGetAttempts: 2,
          retryDelay: Duration.zero,
        ),
      );
      await expectLater(api.getJson('/a'), throwsA(isA<ApiFailure>()));
      expect(http.requests.length, 2);
      expect(await api.getJson('/a'), {});
      expect(http.requests.skip(2).map((r) => r.uri.host).toList(), [
        primary.host,
        backup.host,
      ]);
      for (final status in [401, 404, 503]) {
        responseStatus = status;
        final before = http.requests.length;
        await expectLater(api.getJson('/a'), throwsA(isA<ApiFailure>()));
        expect(
          http.requests.skip(before).every((r) => r.uri.host == primary.host),
          true,
        );
        final mediaBefore = http.requests.length;
        await expectLater(
          api
              .media(
                Uri.parse('https://primary.example.test/api/v1/media/a'),
                null,
              )
              .toList(),
          throwsA(isA<ApiFailure>()),
        );
        expect(http.requests.length, mediaBefore + 1);
      }
      responseStatus = 0;
      final before = http.requests.length;
      await expectLater(api.postJson('/bind', {}), throwsA(isA<ApiFailure>()));
      expect(http.requests.length, before + 1);
      expect(http.requests.last.uri.host, primary.host);
      api.close();
    },
  );
  test(
    'INF-FALLBACK-BACKUP redirect is rejected and backup attempts remain bounded',
    () async {
      var backupAttempts = 0;
      var redirect = false;
      final http = FakeHttp((options) {
        if (options.uri.host == primary.host) throw network(options);
        backupAttempts++;
        if (redirect) {
          return ResponseBody.fromString(
            '',
            302,
            headers: {
              'location': ['https://untrusted.example.test/'],
            },
          );
        }
        return jsonReply('{}', backupAttempts == 1 ? 503 : 200);
      });
      final api = fallbackGateway(
        http,
        httpPolicy: HttpPolicy(
          connectTimeout: policy.connectTimeout,
          sendTimeout: policy.sendTimeout,
          receiveTimeout: policy.receiveTimeout,
          maxGetAttempts: 4,
          retryDelay: Duration.zero,
        ),
      );
      expect(await api.getJson('/a%20b'), {});
      expect(http.requests.map((r) => r.uri.host).toList(), [
        primary.host,
        primary.host,
        backup.host,
        backup.host,
      ]);
      expect(http.requests.last.uri.path, '/backup/v2/a%20b');
      redirect = true;
      await expectLater(
        api.getJson('/a'),
        throwsA(
          isA<ApiFailure>().having(
            (e) => e.kind,
            'kind',
            ApiFailureKind.redirect,
          ),
        ),
      );
      expect(
        http.requests.every(
          (r) => [primary.host, backup.host].contains(r.uri.host),
        ),
        true,
      );
      api.close();
    },
  );
  test(
    'INF-FALLBACK-GET threshold prefix query explicit credentials and primary recovery',
    () async {
      var primaryWorks = false;
      final observed = <String>[];
      final http = FakeHttp((o) {
        if (o.uri.host == primary.host && !primaryWorks) throw network(o);
        return jsonReply('{"ok":true}', 200);
      });
      final api = fallbackGateway(
        http,
        onFailure: (e, code) => observed.add(code),
      );
      expect(await api.getJson('/tv/current', query: {'value': 'a & b'}), {
        'ok': true,
      });
      expect(http.requests.map((r) => r.uri.host).toList(), [
        primary.host,
        primary.host,
        backup.host,
      ]);
      expect(http.requests.last.uri.path, '/backup/v2/tv/current');
      expect(http.requests.last.uri.queryParameters, {'value': 'a & b'});
      expect(
        http.requests.last.headers['Authorization'],
        'Bearer explicit-only',
      );
      expect(http.requests.last.headers['X-Infini-Pair-Token'], 'pair-only');
      expect(observed, isEmpty);
      primaryWorks = true;
      expect(await api.getJson('/tv/current'), {'ok': true});
      expect(http.requests.last.uri.host, primary.host);
      primaryWorks = false;
      final start = http.requests.length;
      await api.getJson('/tv/current');
      expect(http.requests.skip(start).map((r) => r.uri.host).toList(), [
        primary.host,
        primary.host,
        backup.host,
      ]);
      api.close();
    },
  );
  test(
    'INF-FALLBACK-TLS only secure failures cross origin within one bounded budget',
    () async {
      for (final type in [
        DioExceptionType.badCertificate,
        DioExceptionType.connectionTimeout,
        DioExceptionType.sendTimeout,
        DioExceptionType.receiveTimeout,
      ]) {
        final http = FakeHttp((o) {
          if (o.uri.host == primary.host) throw network(o, type);
          return jsonReply('{}', 200);
        });
        final api = fallbackGateway(http);
        expect(await api.getJson('/a'), {});
        expect(http.requests.map((r) => r.uri.host).toList(), [
          primary.host,
          primary.host,
          backup.host,
        ]);
        api.close();
      }
      final failed = FakeHttp((o) => throw network(o));
      final failures = <ApiFailure>[];
      final api = fallbackGateway(failed, onFailure: (e, _) => failures.add(e));
      await expectLater(api.getJson('/a'), throwsA(isA<ApiFailure>()));
      expect(failed.requests.length, 3);
      expect(failures.length, 1);
      api.close();
    },
  );
  test(
    'INF-FALLBACK-NO-REPLAY POST and diagnostics never retry or alter GET threshold',
    () async {
      final http = FakeHttp((o) {
        if (o.uri.host == primary.host) throw network(o);
        return jsonReply('{}', 200);
      });
      final api = fallbackGateway(http);
      await expectLater(
        api.postJson('/tv/bind', {'secret': 'body'}),
        throwsA(isA<ApiFailure>()),
      );
      await expectLater(
        api.postNdjson('/tv/diagnostics', Uint8List(0)),
        throwsA(isA<ApiFailure>()),
      );
      expect(http.requests.map((r) => r.uri.host).toList(), [
        primary.host,
        primary.host,
      ]);
      await api.getJson('/a');
      expect(http.requests.skip(2).map((r) => r.uri.host).toList(), [
        primary.host,
        primary.host,
        backup.host,
      ]);
      api.close();
    },
  );
  test(
    'INF-FALLBACK-STATUS auth 404 transient statuses redirects malformed data cancellation stay primary',
    () async {
      for (final status in [401, 403, 404, 429, 503, 302, 200]) {
        final http = FakeHttp((_) => jsonReply('invalid-secret', status));
        final api = fallbackGateway(http);
        await expectLater(api.getJson('/a'), throwsA(isA<ApiFailure>()));
        expect(http.requests.every((r) => r.uri.host == primary.host), true);
        expect(http.requests.length, [429, 503].contains(status) ? 3 : 1);
        api.close();
      }
      final http = FakeHttp((o) => throw network(o, DioExceptionType.cancel));
      final api = fallbackGateway(http);
      await expectLater(api.getJson('/a'), throwsA(isA<ApiFailure>()));
      expect(http.requests.length, 1);
      api.close();
    },
  );
  test(
    'INF-FALLBACK-CONFIG requires explicit secure base and deduplicates identical base',
    () async {
      for (final uri in [
        'http://backup.example.test/api',
        'https://u:p@backup.example.test/api',
        'https://backup.example.test/api?secret=x',
        'https://backup.example.test/api#fragment',
      ]) {
        expect(
          () => fallbackGateway(
            FakeHttp((_) => jsonReply('{}', 200)),
            fallback: Uri.parse(uri),
          ),
          throwsA(isA<ApiFailure>()),
        );
      }
      final http = FakeHttp((o) => throw network(o));
      final api = fallbackGateway(http, fallback: primary);
      await expectLater(api.getJson('/a'), throwsA(isA<ApiFailure>()));
      expect(http.requests.length, 3);
      expect(http.requests.map((r) => r.uri.toString()).toSet().length, 1);
      api.close();
    },
  );
  test(
    'INF-FALLBACK-MEDIA before bytes only with bounded primary-first candidates',
    () async {
      final observed = <String>[];
      final http = FakeHttp((o) {
        if (o.uri.host == primary.host) throw network(o);
        return ResponseBody.fromString('abc', 200);
      });
      final api = fallbackGateway(
        http,
        onFailure: (_, code) => observed.add(code),
      );
      final uri = Uri.parse(
        'https://primary.example.test/api/v1/media/a.mp4?signature=test',
      );
      await expectLater(
        api.media(uri, null).toList(),
        throwsA(isA<ApiFailure>()),
      );
      expect(http.requests.length, 1);
      expect(
        await api.media(uri, null).expand((v) => v).toList(),
        utf8.encode('abc'),
      );
      expect(http.requests.map((r) => r.uri.host).toList(), [
        primary.host,
        primary.host,
        backup.host,
      ]);
      expect(http.requests.last.uri.path, '/backup/v2/media/a.mp4');
      expect(http.requests.last.uri.query, 'signature=test');
      expect(observed, ['MEDIA']);
      api.close();
    },
  );
  test(
    'INF-FALLBACK-MEDIA-PARTIAL emitted primary bytes are never concatenated with backup',
    () async {
      var partial = false;
      final http = FakeHttp((o) {
        if (o.uri.host == primary.host) {
          if (!partial) throw network(o);
          return ResponseBody(() async* {
            yield Uint8List.fromList([97]);
            throw StateError('broken-stream');
          }(), 200);
        }
        return ResponseBody.fromString('backup', 200);
      });
      final api = fallbackGateway(http);
      final uri = Uri.parse('https://primary.example.test/api/v1/media/a');
      await expectLater(
        api.media(uri, null).toList(),
        throwsA(isA<ApiFailure>()),
      );
      partial = true;
      final bytes = <int>[];
      await expectLater(
        api.media(uri, null).forEach(bytes.addAll),
        throwsA(isA<ApiFailure>()),
      );
      expect(bytes, [97]);
      expect(http.requests.length, 2);
      expect(http.requests.every((r) => r.uri.host == primary.host), true);
      api.close();
    },
  );
  test(
    'INF-FALLBACK-MEDIA-EMPTY early stream error can switch but foreign and prefix-collision URLs cannot',
    () async {
      final http = FakeHttp((o) {
        if (o.uri.host == backup.host) {
          return ResponseBody.fromString('abc', 200);
        }
        return ResponseBody(Stream<Uint8List>.error(network(o)), 200);
      });
      final api = fallbackGateway(http);
      final uri = Uri.parse('https://primary.example.test/api/v1/media/a');
      await expectLater(
        api.media(uri, null).toList(),
        throwsA(isA<ApiFailure>()),
      );
      expect(
        await api.media(uri, null).expand((v) => v).toList(),
        utf8.encode('abc'),
      );
      for (final url in [
        'https://foreign.example.test/api/v1/media/a',
        'https://primary.example.test/api/v10/media/a',
      ]) {
        final start = http.requests.length;
        await expectLater(
          api.media(Uri.parse(url), null).toList(),
          throwsA(isA<ApiFailure>()),
        );
        expect(http.requests.length, start + 1);
      }
      expect(
        http.requests[http.requests.length - 2].headers.containsKey(
          'Authorization',
        ),
        false,
      );
      api.close();
    },
  );
}
