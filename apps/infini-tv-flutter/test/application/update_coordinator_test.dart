import 'dart:async';
import 'dart:io';
import 'dart:typed_data';

import 'package:dio/dio.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:infini_tv_flutter/application/update_coordinator.dart';
import 'package:infini_tv_flutter/platform/generated/playback.g.dart' as native;
import 'package:infini_tv_flutter/presentation/ui_controller.dart';
import 'package:tv_infrastructure/tv_infrastructure.dart';

// Independent SHA-256 oracle for the three ASCII bytes "abc"; not an APK.
const _abc = [97, 98, 99];
const _abcSha256 =
    'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad';

Map<String, Object?> _package() => {
  'id': 'fixture-package',
  'version': '2.0.0-fixture',
  'downloadPath': 'updates/fixture.apk',
  'checksum': _abcSha256,
  'sizeBytes': 3,
};

class _StreamingHttp implements HttpClientAdapter {
  final requests = <RequestOptions>[];
  Stream<Uint8List> Function() body =
      () => Stream.fromIterable([
        Uint8List.fromList([97]),
        Uint8List.fromList([98, 99]),
      ]);

  @override
  Future<ResponseBody> fetch(
    RequestOptions options,
    Stream<Uint8List>? requestStream,
    Future<void>? cancelFuture,
  ) async {
    requests.add(options);
    return ResponseBody(
      body(),
      200,
      headers: {
        Headers.contentTypeHeader: ['application/octet-stream'],
      },
    );
  }

  @override
  void close({bool force = false}) {}
}

void main() {
  late Directory temporary;
  late Directory cacheRoot;
  late _StreamingHttp http;
  late ApiGateway gateway;
  late UpdateCoordinator coordinator;
  late List<UpdateUi> published;
  late List<String> inspected;
  late List<String> installed;
  late Future<bool> Function(String) inspect;
  late Future<native.InstallStatus> Function(String) install;

  setUp(() async {
    temporary = await Directory.systemTemp.createTemp('update-coordinator-');
    cacheRoot = Directory('${temporary.path}/updates');
    http = _StreamingHttp();
    gateway = ApiGateway(
      baseUri: Uri.parse('https://fixture.invalid/api'),
      headers: () => const ApiIdentity(appVersion: 'fixture'),
      policy: HttpPolicy(
        connectTimeout: const Duration(seconds: 1),
        sendTimeout: const Duration(seconds: 1),
        receiveTimeout: const Duration(seconds: 1),
        maxGetAttempts: 1,
        retryDelay: Duration.zero,
      ),
      adapter: http,
    );
    published = [];
    inspected = [];
    installed = [];
    inspect = (_) async => true;
    install = (_) async => native.InstallStatus.launched;
    coordinator = UpdateCoordinator(
      gateway: gateway,
      root: cacheRoot,
      inspect: (path) async {
        inspected.add(path);
        return inspect(path);
      },
      install: (path) async {
        installed.add(path);
        return install(path);
      },
      publish: published.add,
    );
  });

  tearDown(() async {
    coordinator.cancel();
    gateway.close();
    await temporary.delete(recursive: true);
  });

  test(
    'APP-UPDATE-001 verified download enables confirmation, never auto-installs',
    () async {
      inspect = (path) async {
        expect(await File(path).readAsBytes(), _abc);
        expect(File(path).parent.path, cacheRoot.path);
        expect(path, endsWith('.apk'));
        return true;
      };
      await coordinator.select(_package());
      expect(http.requests.single.method, 'GET');
      expect(
        http.requests.single.uri.toString(),
        'https://fixture.invalid/api/updates/fixture.apk',
      );
      expect(
        http.requests.single.headers['X-Infini-Media-Checksum'],
        _abcSha256,
      );
      expect(inspected, hasLength(1));
      expect(installed, isEmpty);
      expect(published.first.phase, UpdatePhase.downloading);
      expect(published.first.progress, 0);
      expect(published.last.phase, UpdatePhase.downloaded);
      expect(published.last.version, '2.0.0-fixture');
      expect(published.last.progress, 1);
      expect(published.last.canInstall, isTrue);
      expect(published.last.canDismiss, isTrue);
      final progress =
          published
              .where((s) => s.phase == UpdatePhase.downloading)
              .map((s) => s.progress!)
              .toList();
      expect(progress, orderedEquals([...progress]..sort()));
      expect(progress.every((value) => value >= 0 && value <= 1), isTrue);
      expect(
        published.take(published.length - 1).every((s) => !s.canInstall),
        isTrue,
      );
    },
  );

  test(
    'APP-UPDATE-002 wrong application or signer never enables install',
    () async {
      inspect = (_) async => false;
      await coordinator.select(_package());
      expect(inspected, hasLength(1));
      expect(published.last.phase, UpdatePhase.error);
      expect(published.every((state) => !state.canInstall), isTrue);
      await coordinator.confirmInstall();
      expect(installed, isEmpty);
      expect(inspected, hasLength(1));
    },
  );

  test(
    'APP-UPDATE-003 explicit confirm reinspects the same private file',
    () async {
      await coordinator.select(_package());
      await coordinator.confirmInstall();
      expect(inspected, [installed.single, installed.single]);
      expect(published.last.phase, UpdatePhase.systemInstaller);
      expect(published.last.canInstall, isFalse);
      expect(http.requests, hasLength(1));
    },
  );

  test(
    'APP-UPDATE-004 changed identity on confirmation blocks installer',
    () async {
      await coordinator.select(_package());
      inspect = (_) async => false;
      await coordinator.confirmInstall();
      expect(inspected, hasLength(2));
      expect(installed, isEmpty);
      expect(published.last.phase, UpdatePhase.error);
      expect(published.last.canInstall, isFalse);
    },
  );

  test(
    'APP-UPDATE-005 permission-required allows explicit retry and reinspection',
    () async {
      var attempts = 0;
      install =
          (_) async =>
              ++attempts == 1
                  ? native.InstallStatus.permissionRequired
                  : native.InstallStatus.launched;
      await coordinator.select(_package());
      await coordinator.confirmInstall();
      expect(published.last.phase, UpdatePhase.permissionRequired);
      expect(published.last.canOpenPermission, isTrue);
      expect(published.last.canInstall, isTrue);
      expect(published.last.canDismiss, isTrue);
      await coordinator.confirmInstall();
      expect(published.last.phase, UpdatePhase.systemInstaller);
      expect(installed, hasLength(2));
      expect(installed[0], installed[1]);
      expect(inspected, hasLength(3));
      expect(http.requests, hasLength(1));
    },
  );

  for (final field in ['checksum', 'sizeBytes', 'downloadPath']) {
    test(
      'APP-UPDATE-006 missing $field prevents fetch and installation',
      () async {
        final data = _package()..remove(field);
        await expectLater(coordinator.select(data), throwsFormatException);
        await coordinator.confirmInstall();
        expect(http.requests, isEmpty);
        expect(inspected, isEmpty);
        expect(installed, isEmpty);
        expect(published.where((s) => s.canInstall), isEmpty);
      },
    );
  }

  for (final size in [0, -1]) {
    test('APP-UPDATE-007 nonpositive size $size prevents fetch', () async {
      await expectLater(
        coordinator.select({..._package(), 'sizeBytes': size}),
        throwsFormatException,
      );
      expect(http.requests, isEmpty);
      expect(inspected, isEmpty);
      expect(installed, isEmpty);
    });
  }

  test(
    'APP-UPDATE-008 same-size corrupted bytes fail SHA-256 before inspection',
    () async {
      http.body = () => Stream.value(Uint8List.fromList([97, 98, 100]));
      await coordinator.select(_package());
      expect(published.last.phase, UpdatePhase.error);
      expect(published.every((s) => !s.canInstall), isTrue);
      expect(inspected, isEmpty);
      await coordinator.confirmInstall();
      expect(installed, isEmpty);
      expect(
        await cacheRoot.list().where((f) => f.path.endsWith('.apk')).toList(),
        isEmpty,
      );
    },
  );

  for (final bytes in <List<int>>[
    [97, 98],
    [97, 98, 99, 100],
  ]) {
    test(
      'APP-UPDATE-009 ${bytes.length}-byte payload fails declared size',
      () async {
        http.body = () => Stream.value(Uint8List.fromList(bytes));
        await coordinator.select(_package());
        expect(published.last.phase, UpdatePhase.error);
        expect(published.every((s) => !s.canInstall), isTrue);
        expect(inspected, isEmpty);
        expect(installed, isEmpty);
      },
    );
  }

  test(
    'APP-UPDATE-010 cancel during download suppresses all late publication',
    () async {
      final entered = Completer<void>();
      final release = Completer<void>();
      http.body = () async* {
        entered.complete();
        await release.future;
        yield Uint8List.fromList(_abc);
      };
      final operation = coordinator.select(_package());
      await entered.future;
      coordinator.cancel();
      final count = published.length;
      release.complete();
      await operation;
      expect(published, hasLength(count));
      expect(inspected, isEmpty);
      expect(installed, isEmpty);
      await coordinator.confirmInstall();
      expect(installed, isEmpty);
    },
  );

  test(
    'APP-UPDATE-011 cancel during initial inspection suppresses readiness',
    () async {
      final entered = Completer<void>();
      final release = Completer<bool>();
      inspect = (_) {
        entered.complete();
        return release.future;
      };
      final operation = coordinator.select(_package());
      await entered.future;
      coordinator.cancel();
      final count = published.length;
      release.complete(true);
      await operation;
      expect(published, hasLength(count));
      await coordinator.confirmInstall();
      expect(installed, isEmpty);
    },
  );

  test(
    'APP-UPDATE-012 cancel during confirmation inspection prevents installer',
    () async {
      await coordinator.select(_package());
      final entered = Completer<void>();
      final release = Completer<bool>();
      inspect = (_) {
        entered.complete();
        return release.future;
      };
      final operation = coordinator.confirmInstall();
      await entered.future;
      coordinator.cancel();
      final count = published.length;
      release.complete(true);
      await operation;
      expect(
        installed,
        isEmpty,
        reason: 'Cancelled confirmation must not launch an installer',
      );
      expect(published, hasLength(count));
    },
  );

  test(
    'APP-UPDATE-013 cancel during installer await suppresses late status',
    () async {
      await coordinator.select(_package());
      final entered = Completer<void>();
      final release = Completer<native.InstallStatus>();
      install = (_) {
        entered.complete();
        return release.future;
      };
      final operation = coordinator.confirmInstall();
      await entered.future;
      coordinator.cancel();
      final count = published.length;
      release.complete(native.InstallStatus.launched);
      await operation;
      expect(installed, hasLength(1));
      expect(
        published,
        hasLength(count),
        reason: 'Dismissed update must not reopen its status UI',
      );
    },
  );

  test('APP-UPDATE-014 inspection exception fails closed', () async {
    inspect = (_) async => throw StateError('fixture inspection failure');
    await coordinator.select(_package());
    expect(published.last.phase, UpdatePhase.error);
    expect(published.last.canInstall, isFalse);
    expect(installed, isEmpty);
  });

  for (final status in [
    native.InstallStatus.invalidPackage,
    native.InstallStatus.unavailable,
  ]) {
    test(
      'APP-UPDATE-015 installer $status has no success projection',
      () async {
        install = (_) async => status;
        await coordinator.select(_package());
        await coordinator.confirmInstall();
        expect(published.last.phase, UpdatePhase.error);
        expect(published.last.canInstall, isFalse);
      },
    );
  }

  test(
    'APP-UPDATE-016 confirmation without a selected package is inert',
    () async {
      await coordinator.confirmInstall();
      expect(http.requests, isEmpty);
      expect(inspected, isEmpty);
      expect(installed, isEmpty);
      expect(published, isEmpty);
    },
  );

  test(
    'APP-UPDATE-017 overlapping confirmations launch at most one installer',
    () async {
      await coordinator.select(_package());
      final entered = Completer<void>();
      final release = Completer<bool>();
      inspect = (_) {
        entered.complete();
        return release.future;
      };
      final first = coordinator.confirmInstall();
      await entered.future;
      await coordinator.confirmInstall();
      release.complete(true);
      await first;
      expect(inspected, hasLength(2));
      expect(installed, hasLength(1));
    },
  );

  test(
    'APP-UPDATE-018 stale confirmation cannot release a newer selection lock',
    () async {
      await coordinator.select(_package());
      final installerEntered = Completer<void>();
      final installerRelease = Completer<native.InstallStatus>();
      install = (_) {
        installerEntered.complete();
        return installerRelease.future;
      };
      final oldConfirmation = coordinator.confirmInstall();
      await installerEntered.future;
      coordinator.cancel();

      final inspectionEntered = Completer<void>();
      final inspectionRelease = Completer<bool>();
      inspect = (_) {
        if (!inspectionEntered.isCompleted) {
          inspectionEntered.complete();
          return inspectionRelease.future;
        }
        return Future.value(true);
      };
      final newerSelection = coordinator.select({
        ..._package(),
        'version': 'newer',
      });
      await inspectionEntered.future;
      final count = inspected.length;
      installerRelease.complete(native.InstallStatus.launched);
      await oldConfirmation;
      await coordinator.select({..._package(), 'version': 'unexpected-third'});
      final inspectionsAfterThird = inspected.length;
      inspectionRelease.complete(true);
      await newerSelection;
      expect(
        inspectionsAfterThird,
        count,
        reason:
            'Old completion must not unlock a still-running newer operation',
      );
      expect(published.last.version, 'newer');
    },
  );

  test(
    'APP-UPDATE-019 malformed SHA-256 metadata never fetches bytes',
    () async {
      await coordinator.select({..._package(), 'checksum': 'not-a-sha256'});
      expect(http.requests, isEmpty);
      expect(inspected, isEmpty);
      expect(installed, isEmpty);
      expect(published.last.phase, UpdatePhase.error);
      expect(published.last.canInstall, isFalse);
    },
  );
}
