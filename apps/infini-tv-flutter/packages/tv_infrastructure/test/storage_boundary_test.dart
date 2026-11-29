import 'dart:convert';
import 'dart:io';
import 'package:test/test.dart';
import 'package:tv_infrastructure/tv_infrastructure.dart';
import 'infrastructure_test.dart' show abcHash;

void main() {
  late Directory dir;
  setUp(() async {
    dir = await Directory.systemTemp.createTemp('tv-storage-test-');
  });
  tearDown(() async {
    await dir.delete(recursive: true);
  });
  test(
    'INF-STORE-ERROR corrupt snapshots and failed writes preserve prior state',
    () async {
      final store = JsonStore(dir);
      final value = <String, Object?>{'value': 1};
      final pending = store.write('key', value);
      value['value'] = 2;
      await pending;
      expect(await store.read('key'), {'value': 1});
      final file = (await dir.list().toList()).single as File;
      for (final invalid in ['bad', '[]']) {
        await file.writeAsString(invalid);
        await expectLater(store.read('key'), throwsA(isA<StoreFailure>()));
      }
      await store.write('key', {'restored': true});
      expect(await store.read('key'), {'restored': true});
      expect(() => store.write('', {}), throwsArgumentError);
      expect(
        () => store.write('key', {'bad': Object()}),
        throwsA(isA<JsonUnsupportedObjectError>()),
      );
      await store.delete('missing');
      final blocking = File('${dir.path}/block');
      await blocking.writeAsString('file');
      await expectLater(
        JsonStore(Directory('${blocking.path}/sub')).write('key', {}),
        throwsA(isA<StoreFailure>()),
      );
      expect(StoreFailure().toString(), 'StoreFailure');
    },
  );
  test(
    'INF-CACHE-VALIDATE descriptor validation and successful update bytes',
    () async {
      final uri = Uri.parse('https://media.example.test/a');
      expect(() => MediaResource(uri: uri, checksum: 'x'), throwsArgumentError);
      expect(() => MediaResource(uri: uri, sizeBytes: 0), throwsArgumentError);
      expect(
        () => MediaResource(uri: uri, extension: '../../bad'),
        throwsArgumentError,
      );
      expect(
        () => MediaCache(
          root: dir,
          maxPending: 0,
          download: (_, __) => Stream.empty(),
        ),
        throwsArgumentError,
      );
      final cache = MediaCache(
        root: dir,
        maxPending: 2,
        download: (_, __) => Stream.value(utf8.encode('abc')),
      );
      final resource = MediaResource(
        uri: uri,
        checksum: abcHash.toUpperCase(),
        sizeBytes: 3,
        extension: '.apk',
      );
      expect(
        await (await cache.downloadUpdate(resource)).readAsString(),
        'abc',
      );
      expect(CacheFailure('x').toString(), 'CacheFailure(x)');
    },
  );
  test(
    'INF-CACHE-REPAIR corruption, missing metadata and changed content repair',
    () async {
      var count = 0;
      final cache = MediaCache(
        root: dir,
        maxPending: 2,
        download: (_, __) async* {
          count++;
          yield utf8.encode('abc');
        },
      );
      final resource = MediaResource(
        uri: Uri.parse('https://media.example.test/a'),
      );
      final file = await cache.ensure(resource);
      await file.writeAsString('bad');
      expect(await cache.find(resource), null);
      await cache.ensure(resource);
      expect(count, 2);
      await file.writeAsString('');
      expect(await cache.find(resource), null);
      await cache.ensure(resource);
      expect(count, 3);
      final metadata =
          (await Directory('${dir.path}/.metadata').list().toList()).single
              as File;
      await metadata.writeAsString('invalid');
      expect(await cache.find(resource), null);
      await metadata.delete();
      expect(await cache.find(resource), null);
      await cache.ensure(resource);
      expect(count, 4);
      await file.writeAsString('longer');
      expect(await cache.find(resource), null);
    },
  );
  test(
    'INF-CACHE-STREAM bounded retry cleans partials; disk and integrity errors do not retry',
    () async {
      var attempts = 0;
      final delays = <Duration>[];
      final cache = MediaCache(
        root: dir,
        maxPending: 2,
        delay: (d) async {
          delays.add(d);
        },
        download: (_, __) async* {
          attempts++;
          yield [97];
          if (attempts < 3) throw ApiFailure(ApiFailureKind.network);
          yield [98, 99];
        },
      );
      final resource = MediaResource(
        uri: Uri.parse('https://media.example.test/a'),
        checksum: abcHash,
        sizeBytes: 3,
      );
      expect(await (await cache.ensure(resource)).readAsString(), 'abc');
      expect(attempts, 3);
      expect(delays, [Duration(seconds: 1), Duration(seconds: 2)]);
      for (final chunks in [
        <int>[],
        [97],
        [97, 98, 99, 100],
      ]) {
        var count = 0;
        final failing = MediaCache(
          root: Directory('${dir.path}/failure${chunks.length}'),
          maxPending: 1,
          download: (_, __) async* {
            count++;
            yield chunks;
          },
        );
        await expectLater(
          failing.ensure(resource),
          throwsA(isA<CacheFailure>()),
        );
        expect(count, 1);
      }
      for (final error in [
        ApiFailure(ApiFailureKind.timeout),
        ApiFailure(ApiFailureKind.http, status: 503),
        ApiFailure(ApiFailureKind.authentication),
        FileSystemException('disk-full'),
        StateError('bad'),
      ]) {
        var count = 0;
        final failed = MediaCache(
          root: Directory(
            '${dir.path}/error${error.runtimeType}${error.hashCode}',
          ),
          maxPending: 1,
          delay: (_) async {},
          download: (_, __) async* {
            count++;
            throw error;
          },
        );
        await expectLater(
          failed.ensure(resource),
          throwsA(anyOf(isA<ApiFailure>(), isA<CacheFailure>())),
        );
        expect(
          count,
          error is ApiFailure && error.kind != ApiFailureKind.authentication
              ? 3
              : 1,
        );
      }
      expect(
        await dir
            .list(recursive: true)
            .where((e) => e.path.endsWith('.download'))
            .toList(),
        isEmpty,
      );
    },
  );
}
