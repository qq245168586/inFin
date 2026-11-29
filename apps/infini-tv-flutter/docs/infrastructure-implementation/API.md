# Infrastructure composition API

Import `package:tv_infrastructure/tv_infrastructure.dart`. Application-scoped
instances are owned and disposed by the parent, never a Flutter page.

Optional composition hooks: `ApiGateway.fallbackBaseUri` is an
explicit trusted HTTPS API base; no environment lookup or inferred backup host.
The constructor validates this optional URI with the same HTTPS/credential/query
rules as the primary (numeric loopback HTTP only with the explicit test flag).
GETs stay primary-first, share `maxGetAttempts` across origins, and switch only
after `SecureFallback.failureThreshold` eligible primary network/TLS/timeout
failures. The bounded counter is shared by this gateway's primary GET and media
operations, not POST/diagnostic uploads. HTTP statuses, malformed JSON,
cancellation and POST never cause a fallback. Successful primary GET/complete
managed media resets the counter. Media only
maps paths beneath the configured primary prefix, never foreign URLs, and never
switches after yielding nonempty bytes; cache owns full-download retry/cleanup.
One `media()` invocation performs one primary request plus at most one eligible
fallback request; it adds no primary retry loop. Credentials may go only to the
configured primary or explicitly supplied fallback origin; redirects stay off.

`MqttTransport` accepts optional `FutureOr<void> Function()? onConnected` after
initial subscribe success and successful automatic resubscribe. Parent enqueues
authoritative-current reconciliation there. Observer work must not block the
transport serializer, so the transport catches async observer errors without
awaiting them inside that serializer. Initial-connect retry scheduling and
application connectivity state remain parent-owned. Repeated `connect()` calls
on an already ready transport do not generate duplicate notifications. Callback
errors are isolated and reported as `connected-callback-failed`. Closed or failed
connections/subscriptions do not emit `onConnected`. Subscription completion here
means the wire's subscribe calls succeeded; no real broker/SUBACK smoke is claimed.

MQTT fallback API: optional `Uri? fallbackEndpoint` and
`MqttWire Function(Uri endpoint)? wireFactory`. Production omits the factory;
offline fallback tests supply it. `wire` is retained only for single-endpoint
injection and must not be combined with a factory or fallback endpoint. Both
endpoints require WSS port 443. One caller `connect()` attempts primary once and,
only after `SecureFallback.failureThreshold` primary connect failures, the explicit
fallback once. The old wire is closed before constructing the next. Subscription
failures do not trigger endpoint switching. After both endpoints fail, a later
caller attempt starts with primary again; primary success resets failure state.
Library auto-reconnect stays on the active endpoint and restores the latest scope.
There is no new timer: parent owns guarded initial-connect retry scheduling.
The concrete adapter tracks an unresolved library handshake after timeout and
refuses another connect while it remains pending. Close allows the generated
connect timeout for settlement, then fails safely and blocks endpoint replacement
if still unresolved. A late completion disconnects the old client; a later caller
may retry cleanup. This intentionally sacrifices fallback availability when
cleanup cannot be confirmed, rather than allowing overlapping connections.

Exact optional constructor types (all existing required arguments unchanged):

```dart
// ApiGateway
Uri? fallbackBaseUri
FutureOr<void> Function(ApiFailure failure, String operationCode)? onFailure

// MqttTransport
Uri? fallbackEndpoint
MqttWire Function(Uri endpoint)? wireFactory
FutureOr<void> Function()? onConnected
void Function(String code)? onFailure
```

- `ApiGateway(baseUri, headers, policy, adapter?)`: Dio-backed `getJson(path,
  query)`, `postJson(path, body)`, `postNdjson(path, bytes, headers)` and
  `media(uri, checksum)` streaming. `headers` supplies a fresh `ApiIdentity` per
  request. `HttpPolicy` requires explicit timeouts, GET attempt count and delay.
  URI joining preserves the configured path prefix. HTTPS only; the explicitly
  named `testOnlyAllowLoopbackHttp` flag admits numeric loopback HTTP fixtures.
  Redirects are rejected, never followed with credentials. `ApiFailure` exposes
  a safe category/status, never response bodies, URLs or credentials. Auth errors
  are results for the runtime, never automatic logout. POST is never retried.
  Optional `FutureOr<void> Function(ApiFailure failure, String operationCode)?
  onFailure` is awaited safely once per terminal request failure. The second
  argument is strictly `GET`, `POST`, or `MEDIA`, never a URL or path. The failure
  exposes only `kind` and optional HTTP `status`; credentials, request/response
  bodies, query parameters and underlying exceptions are never passed. Reporting
  is suppressed for diagnostics uploads and reentrant failures. Callback errors
  cannot replace the request failure; the guard resets afterward. Failures arriving
  while an observer is active are suppressed, including concurrent requests.
  No callback is
  emitted for a recovered retry, success, or constructor/URI preflight rejection.
  `HttpPolicy.defaults()` uses generated policy. Parent owns observer integration.
- `MediaCache(root, download, maxPending)`: `ensure(MediaResource)` returns a
  verified local `File`, deduplicates identical requests, and serializes a bounded
  queue. `find` never downloads. `MediaResource` carries URI, optional SHA-256,
  optional positive size, and safe extension. `download` is a streaming callback
  compatible with `gateway.media`. Runtime must skip media for screens 2/4.
  No remote-playback fallback and no automatic eviction of playing files.
- `JsonStore(root)`: atomic `write(key, Map)`, `read(key)`, `delete(key)` for
  identity, preferences and schedule snapshots. Keys are parent-owned constants;
  filenames are hashed. One instance per directory; not a cross-process database.
- `MqttTransport(endpoint, clientId, username, password, scope, onEvent,
  maxPayloadBytes, wire?)`: WSS port 443, one connection; `connect`,
  `setScope(MqttScope)`, `publishPairingPresence(pairToken)`,
  `publishUnboundEvent(venueId, screenNumber, pairToken)`, `close`.
  `MqttEventDecoder.decode(topic, bytes, scope)` is independently testable.
  Events carry validated enum type and immutable JSON; the parent makes all
  session, binding, update and playback decisions. No command is executed here.
- `DiagnosticSpool(root, redactor, now?)`: `append(event)`, `cleanup`,
  `uploadPending(upload)`; one atomic NDJSON event per file, ten-day retention
  and generated byte/file caps. `upload` returns the acknowledged log id or null.
  Failed uploads retain files and never report themselves recursively.
  Appends during an active upload pump are suppressed to prevent reentrant error
  reporting. `DiagnosticRedactor` limits default to generated `DiagnosticPolicy`.
  `DiagnosticUploader(gateway, identity)` provides the real POST callback.

Update bytes can use a separate `MediaCache` root with mandatory checksum and
size via `downloadUpdate`; this does not authorize installation. Parent/native
must verify isolated application ID, signature and update-feed policy. No
production endpoints, credentials, installers or automatic update toggles exist.

Parent runtime adapters compose these APIs;
this package deliberately does not import `tv_runtime` or own its business DTOs.
