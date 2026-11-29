import 'package:test/test.dart';
import 'package:tv_contracts/tv_contracts.dart';
import 'package:tv_runtime/tv_runtime.dart';
import 'fakes.dart';

Harness cachedCourse(CourseRecord record, {int screen = 1}) {
  final h = Harness(screen: screen);
  h.fake.offline[h.fake.identity.binding!] = OfflineSnapshot(
    binding: h.fake.identity.binding!,
    bundle: bundle(checksum: 'daily-hash', records: [record]),
  );
  return h;
}

Future<void> readyDaily(Harness h) async {
  await h.start();
  h.fake.checksums.single.result.complete('daily-hash');
  await settle();
}

void main() {
  test('CHECKSUM-01 legacy records default to unknown content hash', () {
    final record = CourseRecord(
      scheduleId: 'schedule',
      courseId: 'course',
      payload: {},
      mediaReady: true,
    );
    expect(record.contentChecksum, '');
  });

  test(
    'CHECKSUM-02 preview uses content hash independently of daily hash on every screen',
    () async {
      for (final screen in [1, 2, 3, 4, 5]) {
        final h = cachedCourse(
          course(
            contentChecksum: 'content-hash',
            ready: screen != 2 && screen != 4,
          ),
          screen: screen,
        );
        await readyDaily(h);
        await h.respond(
          session(
            checksum: 'content-hash',
            state: ServerSessionState.valuePreview,
          ),
        );
        expect(h.runtime.snapshot.playback, LocalPlaybackStatus.valuePreview);
        expect(h.runtime.snapshot.course!.contentChecksum, 'content-hash');
        expect(h.fake.courses, isEmpty);
        expect(h.fake.syncs, isEmpty);
        expect(h.fake.checksums, hasLength(1));
        await h.runtime.dispose();
      }
    },
  );

  test(
    'CHECKSUM-03 missing or stale cached content loads only the selected course',
    () async {
      for (final hash in ['', 'stale-content']) {
        final h = cachedCourse(course(contentChecksum: hash));
        await readyDaily(h);
        await h.respond(
          session(
            checksum: 'content-hash',
            state: ServerSessionState.valuePreview,
          ),
        );
        expect(h.runtime.snapshot.course, isNull);
        expect(h.fake.courses, hasLength(1));
        h.fake.courses.single.result.complete(
          course(contentChecksum: 'content-hash'),
        );
        await settle();
        expect(h.runtime.snapshot.playback, LocalPlaybackStatus.valuePreview);
        expect(h.runtime.snapshot.bundle!.checksum, 'daily-hash');
        expect(
          h.runtime.snapshot.bundle!.courses.single.contentChecksum,
          'content-hash',
        );
        expect(h.fake.written.single.bundle.checksum, 'daily-hash');
        await h.next(
          session(
            checksum: 'content-hash',
            state: ServerSessionState.valuePreview,
          ),
        );
        expect(h.fake.courses, hasLength(1));
        expect(h.fake.checksums, hasLength(1));
        expect(h.fake.syncs, isEmpty);
        await h.runtime.dispose();
      }
    },
  );

  test(
    'CHECKSUM-04 daily equality cannot authorize cached or loaded stale content',
    () async {
      for (final hash in ['', 'stale-content']) {
        final h = cachedCourse(course(contentChecksum: hash));
        await readyDaily(h);
        await h.respond(session(checksum: 'daily-hash'));
        expect(h.runtime.snapshot.course, isNull);
        expect(h.fake.courses, hasLength(1));
        h.fake.courses.single.result.complete(course(contentChecksum: hash));
        await settle();
        expect(h.runtime.snapshot.failure, RuntimeFailure.course);
        expect(h.runtime.snapshot.course, isNull);
        expect(h.runtime.snapshot.playback, LocalPlaybackStatus.valueIdle);
        expect(h.fake.written, isEmpty);
        expect(h.fake.checksums, hasLength(1));
        expect(h.fake.syncs, isEmpty);
        await h.runtime.dispose();
      }
    },
  );

  test('CHECKSUM-05 two unknown hashes never authorize playback', () async {
    final h = cachedCourse(course(contentChecksum: ''));
    await readyDaily(h);
    await h.respond(session(checksum: ''));
    expect(h.fake.courses, hasLength(1));
    h.fake.courses.single.result.complete(course(contentChecksum: ''));
    await settle();
    expect(h.runtime.snapshot.failure, RuntimeFailure.course);
    expect(h.runtime.snapshot.course, isNull);
    expect(h.fake.written, isEmpty);
    await h.runtime.dispose();
  });

  test(
    'CHECKSUM-06 content reload remains fenced by terminal rebind sync and newer session',
    () async {
      for (final fence in ['terminal', 'rebind', 'sync', 'new-session']) {
        final h = cachedCourse(course(contentChecksum: 'stale-content'));
        await readyDaily(h);
        await h.respond(session(checksum: 'content-hash'));
        final load = h.fake.courses.single;
        switch (fence) {
          case 'terminal':
            h.runtime.sessionHint(sessionId: 'session', terminal: true);
          case 'rebind':
            await h.runtime.rebind(
              DeviceBinding(namespace: 'other', screenNumber: 1),
            );
          case 'sync':
            h.runtime.refresh(force: true);
            h.fake.checksums.last.result.complete('daily-hash');
            await settle();
          case 'new-session':
            await h.next(session(id: 'new', checksum: 'new-content'));
        }
        expect(load.context.isCurrent, isFalse);
        load.result.complete(course(contentChecksum: 'content-hash'));
        await settle();
        expect(h.runtime.snapshot.course, isNull);
        expect(h.runtime.snapshot.playback, LocalPlaybackStatus.valueIdle);
        expect(h.fake.written, isEmpty);
        await h.runtime.dispose();
      }
    },
  );
}
