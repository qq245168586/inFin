import 'dart:async';
import 'package:test/test.dart';
import 'package:tv_contracts/tv_contracts.dart';
import 'package:tv_runtime/tv_runtime.dart';
import 'fakes.dart';

void main() {
  test(
    'SESSION-01 cached RUNNING catches up and duplicate avoids course load',
    () async {
      final h = Harness();
      await h.start();
      expect(h.fake.currents, hasLength(1));
      await h.respond(session());
      expect(h.runtime.snapshot.playback, LocalPlaybackStatus.valueRunning);
      expect(h.runtime.snapshot.elapsedMs, 30000);
      await h.next(session());
      expect(h.fake.courses, isEmpty);
      expect(h.fake.syncs, isEmpty);
    },
  );
  test(
    'SESSION-02 missing bundle sync rechecks current, never replays old PREVIEW',
    () async {
      final h = Harness(cached: false);
      await h.start();
      expect(h.fake.currents, hasLength(1));
      await h.respond(session(state: ServerSessionState.valuePreview));
      expect(h.runtime.snapshot.course, isNull);
      h.fake.checksums.single.result.complete('bundle-a');
      await settle();
      expect(h.fake.syncs, hasLength(1));
      h.fake.syncs.single.result.complete(bundle());
      await settle();
      expect(h.runtime.snapshot.course, isNull);
      h.time.advance(800);
      await settle();
      await h.respond(session(state: ServerSessionState.valuePreview));
      expect(h.runtime.snapshot.playback, LocalPlaybackStatus.valuePreview);
    },
  );
  test('SESSION-03 terminal hint fences a late course load and sync', () async {
    final h = Harness();
    await h.start();
    expect(h.fake.currents, hasLength(1));
    await h.respond(session(scheduleId: 'missing'));
    expect(h.fake.courses, hasLength(1));
    h.runtime.sessionHint(sessionId: 'session', terminal: true);
    h.fake.courses.single.result.complete(course(id: 'missing'));
    await settle();
    expect(h.runtime.snapshot.course, isNull);
    expect(h.runtime.snapshot.playback, LocalPlaybackStatus.valueIdle);
    h.time.advance(800);
    await settle();
    await h.respond(
      session(version: 2, state: ServerSessionState.valueTerminated),
    );
    await h.next(session(version: 3));
    expect(h.runtime.snapshot.playback, LocalPlaybackStatus.valueIdle);
  });
  test(
    'SESSION-04 terminal hint invalidates in-flight RUNNING response',
    () async {
      final h = Harness();
      await h.start();
      expect(h.fake.currents, hasLength(1));
      h.runtime.sessionHint(sessionId: 'session', terminal: true);
      await h.respond(session());
      expect(h.runtime.snapshot.course, isNull);
      h.time.advance(800);
      await settle();
      expect(h.fake.currents, hasLength(2));
    },
  );
  test(
    'SESSION-05 heartbeat outdated routes through single current pipeline',
    () async {
      final h = Harness();
      await h.start();
      expect(h.fake.heartbeats, hasLength(1));
      h.runtime.heartbeat();
      expect(h.fake.heartbeats, hasLength(1));
      h.fake.heartbeats.single.result.complete(
        const HeartbeatResult(sessionOutdated: true),
      );
      await settle();
      await h.respond(session());
      h.time.advance(800);
      await settle();
      expect(h.fake.currents, hasLength(2));
    },
  );
  test('SESSION-06 same-version PREVIEW repairs local dismissal', () async {
    final h = Harness();
    await h.start();
    expect(h.fake.currents, hasLength(1));
    await h.respond(session(state: ServerSessionState.valuePreview));
    h.runtime.dismissPlayback();
    expect(h.runtime.snapshot.playback, LocalPlaybackStatus.valueIdle);
    await h.next(session(state: ServerSessionState.valuePreview));
    expect(h.runtime.snapshot.playback, LocalPlaybackStatus.valuePreview);
    expect(h.fake.courses, isEmpty);
  });
  test('SESSION-07 coalescing and monotonic error backoff', () async {
    final h = Harness();
    await h.start();
    expect(h.fake.currents, hasLength(1));
    for (var i = 0; i < 30; i++) {
      h.runtime.current();
    }
    h.fake.currents.single.result.completeError(
      StateError('secret request failed'),
    );
    await settle();
    expect(h.runtime.snapshot.failure, RuntimeFailure.current);
    h.time.advance(1999);
    await settle();
    expect(h.fake.currents, hasLength(1));
    h.time.advance(1);
    await settle();
    expect(h.fake.currents, hasLength(2));
    await h.respond(null);
    h.time.advance(800);
    await settle();
    expect(h.fake.currents, hasLength(2));
  });
  test(
    'SESSION-08 rebind discards stale current and old finally cannot clear new lock',
    () async {
      final h = Harness();
      await h.start();
      expect(h.fake.currents, hasLength(1));
      final old = h.fake.currents.single;
      await h.runtime.rebind(
        DeviceBinding(namespace: 'venue-b', screenNumber: 3),
      );
      await settle();
      expect(h.fake.currents, hasLength(2));
      expect(old.context.isCurrent, isFalse);
      old.result.complete(
        CurrentSessionResult(serverNowMs: 100000, session: session()),
      );
      await settle();
      expect(h.runtime.snapshot.currentInFlight, isTrue);
      expect(h.runtime.snapshot.course, isNull);
      await h.respond(null);
      expect(h.runtime.snapshot.currentInFlight, isFalse);
    },
  );
  test(
    'SESSION-09 null ENDED and TERMINATED have separate projections',
    () async {
      final h = Harness();
      await h.start();
      expect(h.fake.currents, hasLength(1));
      await h.respond(session());
      await h.next(
        session(
          version: 2,
          state: ServerSessionState.valueEnded,
          endedAt: 105000,
        ),
      );
      expect(h.runtime.snapshot.playback, LocalPlaybackStatus.valueFinished);
      expect(h.runtime.snapshot.elapsedMs, 35000);
      await h.next(null);
      expect(h.runtime.snapshot.session, isNull);
      expect(h.runtime.snapshot.playback, LocalPlaybackStatus.valueIdle);
      await h.next(
        session(id: 'another', state: ServerSessionState.valueTerminated),
      );
      expect(h.runtime.snapshot.playback, LocalPlaybackStatus.valueIdle);
    },
  );
  test('RUNTIME-UNKNOWN unknown session state fails closed', () async {
    final h = Harness();
    await h.start();
    expect(h.fake.currents, hasLength(1));
    await h.respond(session(state: null));
    expect(h.runtime.snapshot.failure, RuntimeFailure.invalidSession);
    expect(h.runtime.snapshot.course, isNull);
  });
  test(
    'RUNTIME-VERSION lower versions and same-version state conflict cannot regress',
    () async {
      final h = Harness();
      await h.start();
      expect(h.fake.currents, hasLength(1));
      await h.respond(session(version: 5));
      await h.next(session(version: 4, state: ServerSessionState.valuePreview));
      expect(h.runtime.snapshot.session!.version, 5);
      await h.next(session(version: 5, state: ServerSessionState.valuePaused));
      expect(h.runtime.snapshot.playback, LocalPlaybackStatus.valueRunning);
    },
  );
  test('CACHE-01 checksum unchanged reuses ready bundle', () async {
    final h = Harness();
    await h.start();
    expect(h.fake.checksums, hasLength(1));
    h.fake.checksums.single.result.complete('bundle-a');
    await settle();
    expect(h.fake.syncs, isEmpty);
    expect(h.runtime.snapshot.bundle!.checksum, 'bundle-a');
  });
  test('RUNTIME-SYNC stale checksum cannot commit across rebind', () async {
    final h = Harness();
    await h.start();
    expect(h.fake.checksums, hasLength(1));
    h.fake.checksums.single.result.complete('bundle-b');
    await settle();
    expect(h.fake.syncs, hasLength(1));
    final old = h.fake.syncs.single;
    await h.runtime.rebind(
      DeviceBinding(namespace: 'venue-b', screenNumber: 2),
    );
    old.result.complete(bundle(checksum: 'bundle-b'));
    await settle();
    expect(h.runtime.snapshot.bundle, isNull);
    expect(h.fake.written, isEmpty);
  });
  test('RUNTIME-MEDIA screens 2 and 4 request metadata-only', () async {
    for (final screen in [2, 4]) {
      final h = Harness(cached: false, screen: screen);
      await h.start();
      expect(h.fake.checksums, hasLength(1));
      h.fake.checksums.single.result.complete('bundle-a');
      await settle();
      expect(h.fake.mediaPolicies, [MediaPolicy.valueMetadataOnly]);
      h.fake.syncs.single.result.complete(
        bundle(records: [course(ready: false)]),
      );
      await settle();
      await h.respond(null);
      h.time.advance(800);
      await settle();
      await h.respond(session());
      expect(h.runtime.snapshot.playback, LocalPlaybackStatus.valueRunning);
      await h.runtime.stop();
    }
  });
  test(
    'LIFE-01 subscriptions and repeated start share runtime and schedules',
    () async {
      final h = Harness();
      await h.start();
      await h.runtime.start();
      expect(h.fake.loads, 1);
      expect(h.fake.currents, hasLength(1));
      final first = <RuntimeSnapshot>[];
      final second = <RuntimeSnapshot>[];
      final a = h.runtime.watch().listen(first.add);
      final b = h.runtime.watch().listen(second.add);
      await settle();
      await a.cancel();
      await h.respond(session());
      expect(second.last.playback, LocalPlaybackStatus.valueRunning);
      expect(first.last.playback, LocalPlaybackStatus.valueIdle);
      expect(h.time.activeTasks, 2);
      await b.cancel();
      await h.runtime.stop();
      expect(h.time.activeTasks, 0);
    },
  );
  test(
    'LIFE-02 offline restart restores bundle without old session or clock',
    () async {
      final h = Harness();
      h.runtime.setOnline(false);
      await h.start();
      expect(h.runtime.snapshot.bundle, isNotNull);
      expect(h.fake.currents, isEmpty);
      expect(h.runtime.snapshot.session, isNull);
      h.runtime.setOnline(true);
      await settle();
      expect(h.fake.currents, hasLength(1));
      await h.respond(session());
      await h.runtime.stop();
      h.runtime.setOnline(false);
      await h.runtime.start();
      expect(h.runtime.snapshot.elapsedMs, 0);
      expect(h.runtime.snapshot.session, isNull);
    },
  );
  test('RUNTIME-STOP stop during identity load cannot restart work', () async {
    final h = Harness();
    h.fake.identityLoad = Completer<DeviceIdentity>();
    final starting = h.runtime.start();
    await h.runtime.stop();
    h.fake.identityLoad!.complete(h.fake.identity);
    await starting;
    await settle();
    expect(h.runtime.snapshot.started, isFalse);
    expect(h.fake.currents, isEmpty);
    expect(h.time.activeTasks, 0);
  });
}
