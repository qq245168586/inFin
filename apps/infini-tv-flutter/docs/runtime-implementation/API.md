# Runtime API (integration contract)

Owner: `packages/tv_runtime/**`. Import `package:tv_runtime/tv_runtime.dart`.
No Flutter, concrete HTTP/MQTT, filesystem, evaluator or native dependency.

## Composition

Create ONE `TvRuntime` per application isolate with `instanceId`, `RuntimePorts`,
`RuntimeClock`, `RuntimeScheduler`, and `RuntimePolicy`. UI reconstruction only
subscribes to `watch()`; it does not create/stop the runtime. All mutations occur
synchronously on the owning Dart isolate, including validated async continuations.
Do not call it from independent isolates.

Ports: identity load/save; current fetch; heartbeat; checksum/sync/course load;
offline bundle read/write. All network/storage operations are asynchronous.
`RequestContext` captures binding, device ID, binding generation, bundle generation,
session generation and sequence. Ports stage data and return it; they MUST NOT
publish shared cache indices, start players, change UI or apply sessions.
`context.isCurrent` is the cancellation/publication check for adapters.
Current/heartbeat/checksum-sync contexts also retire when their owning request
completes. Offline persistence uses a separate binding/bundle lease, so finishing
a network request does not accidentally cancel an already accepted cache save.

`DeviceIdentity` contains deviceId, pairToken and optional `DeviceBinding`.
Identity generation, namespace wire normalization and isolated persistence belong
to injected adapters; secrets never appear in runtime snapshots or diagnostics.
`DeviceBinding` is a nonempty canonical namespace and a contract-supported screen.
`ScheduleBundle` carries checksum and immutable `CourseRecord`s; each record has
scheduleId/courseId and deep immutable `Map<String, Object?> payload`.
`mediaReady` means the adapter verified all required local media. Screens 2/4 use
contract metadata-only policy and never request video through this runtime.

## Entrypoints

- `Future<void> start()`: idempotent identity/offline load then start periodic work;
  starts current/checksum/heartbeat without waiting for remote network completion.
- `Future<void> stop()`: invalidate callbacks and cancel timers; preserve identity,
  clear playable session/clock, retain cached bundle. May restart; `dispose()` also
  closes subscriptions permanently.
- `Future<void> rebind(DeviceBinding? binding)`: invalidate old scope immediately,
  serialize identity writes, restore only new scope's offline bundle then reconcile.
- `void current()`: coalesced authoritative fetch with contract min interval and
  error backoff. While in flight, multiple calls queue exactly one follow-up.
- `void refresh({bool force = false})`: single checksum/sync pipeline; forced
  refresh validates resources even if checksum matches. Sync completion rechecks
  current, never invokes a captured start/preview command.
- `void heartbeat()`: one request at a time. Outdated hints route to `current()`;
  optional authoritative binding result routes to `rebind()`.
- `void sessionHint({String? sessionId, bool terminal = false})`: invalidates
  pending course applications and requests current. Terminal hint immediately
  stops matching local playback, fencing the named session until authoritative
  terminal. A named old-session hint does not dismiss a different active session.
- `void dismissPlayback()`: UI departure clears local projection only; same-version
  current can repair it. `watch()` cancellation is NOT dismissal.
- `void setOnline(bool online)`: offline stops network scheduling, keeps current
  clock progressing; reconnect refreshes/reconciles once.
- `RuntimeSnapshot get snapshot`, `Stream<RuntimeSnapshot> watch()`: replay latest
  immutable snapshot then revisions. Progress is derived on snapshot read; no
  per-frame timer. Revision identifies state transitions, not clock reads.

`CurrentSessionResult(serverNowMs, session)` contains typed `RuntimeSession` whose
state is nullable `ServerSessionState` (unknown states are rejected). Transport
owns JSON aliases/codec. Requests are timed with the runtime monotonic clock.
`HeartbeatResult` has sessionOutdated and optional binding with explicit
bindingChanged, distinguishing absent binding from authoritative unbind.

Failures become enum `RuntimeFailure` projections (no exception text or secrets).
Offline bundles are scoped by binding and never contain session commands or clock
anchors. Store operations must be atomic and scoped; stale writes cannot replace
another binding's cache. Identity saves are serialized to preserve rebind order.

## Constants request to parent

Missing contract declarations at initial inspection:
- Maximum half-RTT correction: legacy `updateSessionClock` caps it at 750 ms.
- Application heartbeat interval, checksum polling interval.
- Midpoint RTT divisor: now generated as `RuntimeDefaults.roundTripDivisor`.

Resolved: parent supplied generated `RuntimeDefaults`. Use
`RuntimePolicy.defaults()` to reference these constants, or inject all three
values explicitly for tests. This package defines no duplicate numeric defaults.
`CurrentSessionPolicy.minIntervalMs/errorBackoffMs` and `ScreenMapping` are already
available and used directly. Parent should source injected values from contracts.

## Deliberate corrections to legacy

Null current clears active playback; unknown state never starts. Same-version
same-state responses repair a dismissed local projection without reloading ready
media. Lower versions cannot regress state; terminal state dominates any later
nonterminal response for the same session in the binding scope. No persisted
monotonic anchor is reused. Terminal hints only stop; they cannot invent a start.

Device smoke, HTTP/MQTT codecs and Flutter/native wiring are integration-owned;
pure runtime tests do not certify those boundaries.
