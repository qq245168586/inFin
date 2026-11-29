import 'dart:async';
import 'dart:convert';
import 'dart:io';
import 'package:test/test.dart';
import 'package:tv_infrastructure/tv_infrastructure.dart';
import 'infrastructure_test.dart' show FakeHttp, gateway, jsonReply;

void main() {
  late Directory dir;
  setUp(() async {
    dir = await Directory.systemTemp.createTemp('tv-diagnostics-test-');
  });
  tearDown(() async {
    await dir.delete(recursive: true);
  });
  DiagnosticSpool spool() => DiagnosticSpool(
    root: dir,
    redactor: DiagnosticRedactor(secrets: ['literal-secret']),
    now: () => DateTime.utc(2026, 1, 1),
  );
  test(
    'INF-DIAG-REDACT bounds collections depth strings and sensitive values',
    () {
      final redactor = DiagnosticRedactor(
        secrets: ['literal-secret', ''],
        maxStringLength: 30,
        maxCollectionEntries: 3,
        maxDepth: 3,
      );
      final value =
          redactor.redact({
                'message': 'literal-secret Bearer token',
                'context': {
                  'password': 'secret',
                  'nested': {
                    'deep': ['x'],
                  },
                },
                'list': [null, true, 1, 2],
              })
              as Map;
      expect((value['context'] as Map)['password'], '[redacted]');
      expect(
        ((value['context'] as Map)['nested'] as Map)['deep'],
        '[depth limited]',
      );
      expect(value['list'], [null, true, 1]);
      expect(value['message'], isNot(contains('literal-secret')));
      expect(redactor.redact('a' * 100), hasLength(30));
      expect(redactor.redact('password=hello'), '[redacted]');
      expect(redactor.redact(1.5), 1.5);
      expect(redactor.redact(double.infinity), 'Infinity');
      expect(
        (redactor.redact({'a': 1, 'b': 2, 'c': 3, 'd': 4}) as Map).length,
        3,
      );
      for (final limits in [
        [0, 1, 1],
        [1, 0, 1],
        [1, 1, 0],
      ]) {
        expect(
          () => DiagnosticRedactor(
            secrets: [],
            maxStringLength: limits[0],
            maxDepth: limits[1],
            maxCollectionEntries: limits[2],
          ),
          throwsArgumentError,
        );
      }
    },
  );
  test(
    'INF-DIAG-BOUNDS max file and bytes bounds retain only complete NDJSON',
    () async {
      final s = spool();
      await s.cleanup();
      expect(await s.uploadPending((_, __) async => null), 0);
      for (var i = 0; i < 130; i++) {
        await s.append({'message': 'event-$i'});
      }
      expect((await dir.list().toList()).length, 128);
      final big = DiagnosticSpool(
        root: dir,
        redactor: DiagnosticRedactor(secrets: [], maxStringLength: 3000000),
      );
      expect(await big.append({'message': 'x' * 2200000}), null);
      await big.append({'message': 'x' * 1200000});
      await big.append({'message': 'y' * 1200000});
      final files =
          await dir.list().where((e) => e is File).cast<File>().toList();
      expect(files.length, 1);
      expect(await files.single.length(), lessThanOrEqualTo(2097152));
      expect((await files.single.readAsString()).endsWith('\n'), true);
    },
  );
  test(
    'INF-DIAG-UPLOAD failure retains original and drops recursive appends',
    () async {
      final s = spool();
      await s.append({'message': 'initial'});
      final started = Completer<void>(), release = Completer<void>();
      final pumping = s.uploadPending((_, __) async {
        started.complete();
        await release.future;
        expect(await s.append({'message': 'upload failed'}), null);
        throw StateError('network');
      });
      await started.future;
      expect(await s.uploadPending((_, __) async => null), 0);
      release.complete();
      expect(await pumping, 0);
      expect((await dir.list().toList()).length, 1);
      expect(
        await s.uploadPending((_, event) async => event['id'] as String),
        1,
      );
    },
  );
  test(
    'INF-DIAG-CORRUPT malformed or mismatched envelope is never uploaded',
    () async {
      final s = spool();
      await s.append({'message': 'initial'});
      final file = (await dir.list().toList()).single as File;
      var calls = 0;
      for (final text in ['bad', '[]', '{"id":"different"}']) {
        await file.writeAsString(text);
        expect(
          await s.uploadPending((_, __) async {
            calls++;
            return null;
          }),
          0,
        );
      }
      expect(calls, 0);
      await File('${dir.path}/not-a-spool-file').writeAsString('untouched');
      await s.cleanup();
      expect(await File('${dir.path}/not-a-spool-file').exists(), true);
    },
  );
  test(
    'INF-DIAG-HTTP matching acknowledgement and centralized binding headers',
    () async {
      final file = File('${dir.path}/event.ndjson');
      await file.writeAsString('{"id":"stable-id"}\n');
      final http = FakeHttp(
        (_) => jsonReply('{"data":{"logId":"stable-id"}}', 200),
      );
      final uploader = DiagnosticUploader(
        gateway: gateway(http),
        identity:
            () => ApiIdentity(
              appVersion: 'test',
              deviceId: 'D',
              namespace: 'venue',
              screenNumber: 3,
              pairToken: 'PAIR',
            ),
      );
      expect(await uploader.upload(file, {'id': 'stable-id'}), 'stable-id');
      expect(http.requests.single.uri.path, '/prefix/tv/diagnostics');
      expect(http.requests.single.method, 'POST');
      expect(http.requests.single.contentType, 'application/x-ndjson');
      expect(http.requests.single.headers['X-Infini-Log-Id'], 'stable-id');
      expect(http.requests.single.headers['X-Infini-Pair-Token'], 'PAIR');
      expect(
        utf8.decode(http.requests.single.data as List<int>),
        '{"id":"stable-id"}\n',
      );
      for (final response in [
        '{}',
        '{"data":{}}',
        '{"data":{"logId":"other"}}',
      ]) {
        final wrong = DiagnosticUploader(
          gateway: gateway(FakeHttp((_) => jsonReply(response, 200))),
          identity: () => ApiIdentity(appVersion: 't'),
        );
        expect(await wrong.upload(file, {'id': 'stable-id'}), null);
      }
      expect(await uploader.upload(file, {}), null);
      expect(await uploader.upload(file, {'id': ''}), null);
      final failed = FakeHttp((_) => jsonReply('{}', 503));
      await expectLater(
        DiagnosticUploader(
          gateway: gateway(failed),
          identity: () => ApiIdentity(appVersion: 't'),
        ).upload(file, {'id': 'stable-id'}),
        throwsA(isA<ApiFailure>()),
      );
      expect(failed.requests.length, 1);
    },
  );
}
