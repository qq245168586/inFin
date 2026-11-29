import 'dart:async';
import 'package:test/test.dart';
import 'package:tv_contracts/tv_contracts.dart';
import 'package:tv_runtime/tv_runtime.dart';
import 'fakes.dart';

void main() {
  test(
    'BOUNDARY-01 identity load failure is redacted and can retry start',
    () async {
      final h = Harness();
      h.fake.identityLoad = Completer<DeviceIdentity>();
      final start = h.runtime.start();
      await settle();
      h.fake.identityLoad!.completeError(StateError('secret'));
      await start;
      expect(h.runtime.snapshot.failure, RuntimeFailure.identity);
      expect(h.runtime.snapshot.started, isFalse);
      h.fake.identityLoad = null;
      await h.start();
      expect(h.fake.currents, hasLength(1));
    },
  );
  test(
    'BOUNDARY-02 offline read errors and mismatched scope never become playback',
    () async {
      final h = Harness();
      h.fake.failRead = true;
      await h.start();
      expect(h.runtime.snapshot.failure, RuntimeFailure.persistence);
      expect(h.runtime.snapshot.bundle, isNull);
      await h.runtime.stop();
      h.fake.failRead = false;
      h.fake.offline[h.fake.identity.binding!] = OfflineSnapshot(
        binding: DeviceBinding(namespace: 'other', screenNumber: 1),
        bundle: bundle(),
      );
      await h.start();
      expect(h.runtime.snapshot.bundle, isNull);
    },
  );
  test(
    'BOUNDARY-03 failed identity save visible, repeated binding is no-op, unbind stops jobs',
    () async {
      final h = Harness();
      await h.start();
      await h.runtime.rebind(h.fake.identity.binding);
      expect(h.fake.saved, isEmpty);
      h.fake.failSave = true;
      await h.runtime.rebind(
        DeviceBinding(namespace: 'other', screenNumber: 5),
      );
      expect(h.runtime.snapshot.failure, RuntimeFailure.persistence);
      await h.runtime.rebind(null);
      expect(h.runtime.snapshot.binding, isNull);
      expect(h.time.activeTasks, 0);
      h.runtime.current();
      h.runtime.heartbeat();
      h.runtime.refresh();
      await h.runtime.stop();
      await h.runtime.stop();
      expect(() => h.runtime.rebind(null), throwsStateError);
    },
  );
  test(
    'BOUNDARY-04 heartbeat errors recover and authoritative unbind uses rebind',
    () async {
      final h = Harness();
      await h.start();
      h.fake.heartbeats.single.result.completeError(
        StateError('secret heartbeat'),
      );
      await settle();
      expect(h.runtime.snapshot.failure, RuntimeFailure.heartbeat);
      h.runtime.heartbeat();
      h.fake.heartbeats.last.result.complete(
        const HeartbeatResult(bindingChanged: true),
      );
      await settle();
      expect(h.runtime.snapshot.binding, isNull);
      expect(h.fake.saved, hasLength(1));
    },
  );
  test(
    'BOUNDARY-05 checksum error empty checksum and sync error preserve valid offline bundle',
    () async {
      final h = Harness();
      await h.start();
      h.fake.checksums.single.result.completeError(StateError('checksum'));
      await settle();
      expect(h.runtime.snapshot.failure, RuntimeFailure.checksum);
      h.runtime.refresh();
      h.fake.checksums.last.result.complete('');
      await settle();
      expect(h.runtime.snapshot.failure, RuntimeFailure.invalidBundle);
      h.runtime.refresh();
      h.fake.checksums.last.result.complete('new');
      await settle();
      h.fake.syncs.single.result.completeError(StateError('sync'));
      await settle();
      expect(h.runtime.snapshot.failure, RuntimeFailure.sync);
      expect(h.runtime.snapshot.bundle!.checksum, 'bundle-a');
    },
  );
  test(
    'BOUNDARY-06 unverified media and wrong checksum cannot publish sync bundle',
    () async {
      for (final invalid in [
        bundle(checksum: 'wrong'),
        bundle(records: [course(ready: false)]),
      ]) {
        final h = Harness(cached: false);
        await h.start();
        h.fake.checksums.single.result.complete('bundle-a');
        await settle();
        h.fake.syncs.single.result.complete(invalid);
        await settle();
        expect(h.runtime.snapshot.failure, RuntimeFailure.invalidBundle);
        expect(h.runtime.snapshot.bundle, isNull);
        expect(h.fake.written, isEmpty);
      }
    },
  );
  test(
    'BOUNDARY-07 course null mismatched unavailable and thrown results never start',
    () async {
      for (final record in <CourseRecord?>[
        null,
        course(),
        course(id: 'missing', ready: false),
        CourseRecord(
          scheduleId: 'missing',
          courseId: 'other',
          payload: {},
          mediaReady: true,
        ),
      ]) {
        final h = Harness();
        await h.start();
        await h.respond(session(scheduleId: 'missing'));
        h.fake.courses.single.result.complete(record);
        await settle();
        expect(h.runtime.snapshot.failure, RuntimeFailure.course);
        expect(h.runtime.snapshot.course, isNull);
      }
      final h = Harness();
      await h.start();
      await h.respond(session(scheduleId: 'missing'));
      h.fake.courses.single.result.completeError(StateError('course'));
      await settle();
      expect(h.runtime.snapshot.failure, RuntimeFailure.course);
    },
  );
  test(
    'BOUNDARY-08 cached course without validated media resolves through port',
    () async {
      final h = Harness();
      h.fake.offline[h.fake.identity.binding!] = OfflineSnapshot(
        binding: h.fake.identity.binding!,
        bundle: bundle(records: [course(ready: false)]),
      );
      await h.start();
      await h.respond(session());
      expect(h.fake.courses, hasLength(1));
      h.fake.courses.single.result.complete(course());
      await settle();
      expect(h.runtime.snapshot.course!.mediaReady, isTrue);
      expect(h.runtime.snapshot.bundle!.courses, hasLength(1));
    },
  );
  test(
    'BOUNDARY-09 offline write failure is visible but does not erase live verified bundle',
    () async {
      final h = Harness(cached: false);
      h.fake.failWrite = true;
      await h.start();
      h.fake.checksums.single.result.complete('bundle-a');
      await settle();
      h.fake.syncs.single.result.complete(bundle());
      await settle();
      expect(h.runtime.snapshot.failure, RuntimeFailure.persistence);
      expect(h.runtime.snapshot.bundle, isNotNull);
    },
  );
  test(
    'BOUNDARY-10 paused and resumed state derives elapsed without wall clock',
    () async {
      final h = Harness();
      await h.start();
      await h.respond(
        session(state: ServerSessionState.valuePaused, pausedAt: 90000),
      );
      expect(h.runtime.snapshot.playback, LocalPlaybackStatus.valuePaused);
      h.time.advance(3000);
      expect(h.runtime.snapshot.elapsedMs, 20000);
      await h.next(session(version: 2, pause: 5000), now: 110000);
      expect(h.runtime.snapshot.playback, LocalPlaybackStatus.valueRunning);
      expect(h.runtime.snapshot.elapsedMs, 35400);
      h.runtime.setOnline(false);
      h.time.advance(1234);
      expect(h.runtime.snapshot.elapsedMs, 36634);
    },
  );
  test(
    'BOUNDARY-11 timers invoke one heartbeat/checksum each and dispose closes subscribers',
    () async {
      final h = Harness();
      await h.start();
      await h.respond(null);
      h.fake.checksums.single.result.complete('bundle-a');
      h.fake.heartbeats.single.result.complete(const HeartbeatResult());
      await settle();
      h.time.advance(15000);
      await settle();
      expect(h.fake.heartbeats, hasLength(2));
      h.time.advance(285000);
      await settle();
      expect(h.fake.checksums, hasLength(2));
      final done = Completer<void>();
      final sub = h.runtime.watch().listen((_) {}, onDone: done.complete);
      await h.runtime.dispose();
      await done.future;
      await sub.cancel();
      await h.runtime.dispose();
      expect(h.time.activeTasks, 0);
      expect(() => h.runtime.start(), throwsStateError);
      h.runtime.setOnline(false);
      h.runtime.dismissPlayback();
      h.runtime.sessionHint();
    },
  );
  test(
    'BOUNDARY-12 terminal wildcard fence and a different fresh session',
    () async {
      final h = Harness();
      await h.start();
      await h.respond(session());
      h.runtime.sessionHint(terminal: true);
      h.time.advance(800);
      await settle();
      await h.respond(session(version: 2));
      expect(h.runtime.snapshot.course, isNull);
      await h.next(null);
      await h.next(session(id: 'fresh'));
      expect(h.runtime.snapshot.course, isNotNull);
      h.runtime.sessionHint(sessionId: 'fresh', terminal: true);
      h.time.advance(800);
      await settle();
      await h.respond(session(id: 'newer'));
      expect(h.runtime.snapshot.course, isNotNull);
    },
  );
  test(
    'BOUNDARY-13 invalid identity/session fields rejected without loading courses',
    () async {
      for (final value in [
        session(id: ''),
        session(version: -1),
        session(scheduleId: ''),
        session(start: 0),
      ]) {
        final h = Harness();
        await h.start();
        await h.respond(value);
        expect(h.runtime.snapshot.failure, RuntimeFailure.invalidSession);
        expect(h.fake.courses, isEmpty);
      }
      final h = Harness();
      await h.start();
      await h.respond(session(), now: 0);
      expect(h.runtime.snapshot.failure, RuntimeFailure.invalidSession);
    },
  );
  test(
    'BOUNDARY-14 same-version field conflicts and newer PREVIEW cannot regress RUNNING',
    () async {
      final h = Harness();
      await h.start();
      await h.respond(session());
      await h.next(session(scheduleId: 'changed'));
      expect(h.fake.courses, isEmpty);
      await h.next(session(checksum: 'changed'));
      expect(h.runtime.snapshot.bundle!.checksum, 'bundle-a');
      await h.next(session(version: 2, state: ServerSessionState.valuePreview));
      expect(h.runtime.snapshot.playback, LocalPlaybackStatus.valueRunning);
    },
  );
}
