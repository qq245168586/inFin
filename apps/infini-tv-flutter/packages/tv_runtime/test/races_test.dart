import 'dart:async';
import 'package:test/test.dart';
import 'package:tv_contracts/tv_contracts.dart';
import 'package:tv_runtime/tv_runtime.dart';
import 'fakes.dart';

void main() {
  test(
    'RACE-13 old named terminal hint cannot dismiss a different active session',
    () async {
      final h = Harness();
      await h.start();
      await h.respond(session(id: 'new-session'));
      h.runtime.sessionHint(sessionId: 'old-session', terminal: true);
      expect(h.runtime.snapshot.playback, LocalPlaybackStatus.valueRunning);
      expect(h.runtime.snapshot.course, isNotNull);
    },
  );
  test(
    'RACE-14 completed heartbeat and refresh contexts retire publication leases',
    () async {
      final h = Harness();
      await h.start();
      final heartbeat = h.fake.heartbeats.single;
      final checksum = h.fake.checksums.single;
      expect(heartbeat.context.isCurrent, isTrue);
      expect(checksum.context.isCurrent, isTrue);
      heartbeat.result.complete(const HeartbeatResult());
      checksum.result.complete('bundle-a');
      await settle();
      expect(heartbeat.context.isCurrent, isFalse);
      expect(checksum.context.isCurrent, isFalse);
    },
  );
  test(
    'RACE-01 restart with changed persisted identity cannot reuse old bundle',
    () async {
      final h = Harness();
      await h.start();
      await h.runtime.stop();
      h.fake.identity = h.fake.identity.withBinding(
        DeviceBinding(namespace: 'venue-b', screenNumber: 3),
      );
      await h.start();
      expect(h.runtime.snapshot.bundle, isNull);
      expect(h.runtime.snapshot.binding!.namespace, 'venue-b');
    },
  );
  test(
    'RACE-02 no request can escape while restart identity is loading',
    () async {
      final h = Harness();
      await h.start();
      await h.runtime.stop();
      h.fake.identityLoad = Completer<DeviceIdentity>();
      final started = h.runtime.start();
      h.runtime.current();
      h.runtime.refresh();
      h.runtime.heartbeat();
      expect(h.fake.currents, hasLength(1));
      h.fake.identityLoad!.complete(h.fake.identity);
      await started;
    },
  );
  test(
    'RACE-03 terminal hint during offline course load prevents late start',
    () async {
      final h = Harness();
      await h.start();
      await h.respond(session(scheduleId: 'missing'));
      h.runtime.setOnline(false);
      h.runtime.sessionHint(sessionId: 'session', terminal: true);
      h.fake.courses.single.result.complete(course(id: 'missing'));
      await settle();
      expect(h.runtime.snapshot.course, isNull);
      expect(h.runtime.snapshot.playback, LocalPlaybackStatus.valueIdle);
    },
  );
  test(
    'RACE-04 unknown current invalidates a prior pending course load',
    () async {
      final h = Harness();
      await h.start();
      await h.respond(session(scheduleId: 'missing'));
      await h.next(session(state: null));
      h.fake.courses.single.result.complete(course(id: 'missing'));
      await settle();
      expect(h.runtime.snapshot.course, isNull);
    },
  );
  test(
    'RACE-05 sync supersedes current response and late course result',
    () async {
      final h = Harness();
      await h.start();
      await h.respond(session(scheduleId: 'missing'));
      final courseCall = h.fake.courses.single;
      h.runtime.current();
      h.time.advance(800);
      await settle();
      h.fake.checksums.single.result.complete('bundle-b');
      await settle();
      expect(h.runtime.snapshot.syncInProgress, isTrue);
      courseCall.result.complete(course(id: 'missing'));
      await settle();
      await h.respond(session());
      expect(h.runtime.snapshot.course, isNull);
      h.fake.syncs.single.result.complete(
        bundle(
          checksum: 'bundle-b',
          records: [course(contentChecksum: 'bundle-b')],
        ),
      );
      await settle();
      h.time.advance(800);
      await settle();
      await h.respond(session(version: 2, checksum: 'bundle-b'));
      expect(h.runtime.snapshot.course, isNotNull);
    },
  );
  test(
    'RACE-06 terminal during download remains terminal after sync and old current',
    () async {
      final h = Harness(cached: false);
      await h.start();
      h.fake.checksums.single.result.complete('bundle-a');
      await settle();
      await h.respond(session());
      h.runtime.sessionHint(sessionId: 'session', terminal: true);
      h.time.advance(800);
      await settle();
      await h.respond(
        session(state: ServerSessionState.valueTerminated, version: 2),
      );
      h.fake.syncs.single.result.complete(bundle());
      await settle();
      h.time.advance(800);
      await settle();
      await h.respond(session(version: 3));
      expect(h.runtime.snapshot.playback, LocalPlaybackStatus.valueIdle);
      expect(h.runtime.snapshot.session!.terminal, isTrue);
    },
  );
  test(
    'RACE-07 current null invalidates late course with no cache write',
    () async {
      final h = Harness();
      await h.start();
      await h.respond(session(scheduleId: 'missing'));
      await h.next(null);
      h.fake.courses.single.result.complete(course(id: 'missing'));
      await settle();
      expect(h.runtime.snapshot.session, isNull);
      expect(h.fake.written, isEmpty);
    },
  );
  test(
    'RACE-08 new session invalidates old course and applies only latest',
    () async {
      final h = Harness();
      await h.start();
      await h.respond(session(scheduleId: 'missing'));
      await h.next(session(id: 'new', scheduleId: 'new-schedule'));
      h.fake.courses.first.result.complete(course(id: 'missing'));
      await settle();
      expect(h.runtime.snapshot.course, isNull);
      h.fake.courses.last.result.complete(course(id: 'new-schedule'));
      await settle();
      expect(h.runtime.snapshot.course!.scheduleId, 'new-schedule');
      expect(h.fake.written, hasLength(1));
    },
  );
  test(
    'RACE-09 rebind writes serialized and old restore cannot start new requests',
    () async {
      final h = Harness();
      await h.start();
      h.fake.saveGate = Completer<void>();
      final b = DeviceBinding(namespace: 'venue-b', screenNumber: 2);
      final c = DeviceBinding(namespace: 'venue-c', screenNumber: 4);
      final first = h.runtime.rebind(b);
      await settle();
      final second = h.runtime.rebind(c);
      await settle();
      expect(h.fake.saved, hasLength(1));
      h.fake.saveGate!.complete();
      await first;
      await second;
      await settle();
      expect(h.fake.saved.map((v) => v.binding), [b, c]);
      expect(h.fake.identity.binding, c);
      expect(h.fake.currents, hasLength(2));
      expect(h.fake.currents.last.context.binding, c);
    },
  );
  test(
    'RACE-10 stop ignores late failures and stale heartbeat binding change',
    () async {
      final h = Harness();
      await h.start();
      await h.runtime.stop();
      h.fake.currents.single.result.completeError(StateError('late current'));
      h.fake.checksums.single.result.completeError(StateError('late checksum'));
      h.fake.heartbeats.single.result.complete(
        HeartbeatResult(
          bindingChanged: true,
          binding: DeviceBinding(namespace: 'venue-b', screenNumber: 2),
        ),
      );
      await settle();
      expect(h.runtime.snapshot.failure, isNull);
      expect(h.fake.saved, isEmpty);
      expect(h.time.activeTasks, 0);
    },
  );
  test(
    'RACE-11 repeated refresh merges force into exactly one follow-up',
    () async {
      final h = Harness();
      await h.start();
      for (var i = 0; i < 20; i++) {
        h.runtime.refresh(force: i == 3);
      }
      h.fake.checksums.single.result.complete('bundle-a');
      await settle();
      expect(h.fake.checksums, hasLength(2));
      h.fake.checksums.last.result.complete('bundle-a');
      await settle();
      expect(h.fake.syncs, hasLength(1));
      h.fake.syncs.single.result.complete(bundle());
      await settle();
      expect(h.fake.checksums, hasLength(2));
    },
  );
  test('RACE-12 stale offline read after rebind cannot cross scopes', () async {
    final h = Harness();
    h.fake.readGate = Completer<OfflineSnapshot?>();
    final starting = h.runtime.start();
    await settle();
    await h.runtime.stop();
    h.fake.readGate!.complete(
      OfflineSnapshot(binding: h.fake.identity.binding!, bundle: bundle()),
    );
    await starting;
    expect(h.runtime.snapshot.started, isFalse);
    expect(h.runtime.snapshot.bundle, isNull);
  });
}
