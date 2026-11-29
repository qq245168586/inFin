# Infrastructure implementation evidence

Scope: `packages/tv_infrastructure/**` and this directory only. Native Android
reference is read-only. Root gate/build integration belongs to the parent.

Dependency verification: official pub version tables show Dio 5.11.1 minimum
Dart 2.18, mqtt_client 10.8.0 minimum Dart 3.3 (10.8.1 and later require 3.8),
crypto 3.0.8 minimum Dart 3.4. Exact versions are pinned; Dart 3.7.2 retained.

- https://pub.dev/packages/dio/versions
- https://pub.dev/packages/mqtt_client/versions
- https://pub.dev/packages/crypto/versions

Read-only provenance: native `TvScriptRepositoryHttpTransport.java`,
`TvScriptRepositoryMediaCache.java`, `TvScriptRepositoryAppPackages.java`,
`TvMqttMessageManager.java`, and `DiagnosticUploadClient.java`. Native parsing
accepts permissive JSON coercions and some device commands before scope checks;
this adapter intentionally rejects malformed/conflicting envelopes. Parent owns
business parsing and session authority. Cached bytes are verified before rename.

Boundary mapping: HTTP-01/03/04/05; CACHE-01/02/03/04/05; MQTT-01/02/03/04/05/06/08;
diagnostic upload acknowledgement and outbox retention. These are new isolated
adapter boundaries, not claims that legacy paired catalog cases or device smoke
are complete. CACHE-06 leases, runtime current reconciliation, native installer,
real broker/TLS reconnect, device playback, Windows atomic replacement and root
gate are explicitly not verified here.

See API.md for early composition surface and DEFINE_REQUEST.md for parent-owned
contract requests. Evidence logs will distinguish setup failures from behavioral
Red and Green runs. No real broker connection is asserted.

## Implementation and evidence

- `lib/src/api_gateway.dart`: Dio HTTP/streaming transport, TLS-only URI policy,
  centralized identity, bounded GET retries, one-shot POST, safe failure observer.
- `lib/src/media_cache.dart`: sequential bounded/deduplicated queue, streaming
  staged writes, SHA-256 names, byte verification, atomic publication and verified
  hits. No eviction/lease ownership and no player or remote fallback.
- `lib/src/json_store.dart`, `atomic_io.dart`: hashed-key JSON snapshots and
  serialized flushed same-volume renames. These are not cross-process locks or a
  guarantee of power-loss durability; directory fsync is not implemented.
- `lib/src/mqtt_transport.dart`: exact scoped subscriptions, all 13 inbound
  message types, normalized pairing publications, single-connection lifecycle,
  mqtt_client WSS binding. Subscription tests use an offline fake, not a broker.
- `lib/src/diagnostic_spool.dart`: recursive bounded redaction, atomic NDJSON
  outbox, generated ten-day/file/byte limits, acknowledgement-gated deletion and
  no recursive diagnostic uploads. Parent must supply its secrets to redactor.

Reproduce with `node docs/infrastructure-implementation/verify.mjs`. Outputs:
`packages/tv_infrastructure/coverage/index.html`, `summary.json`, raw VM counters,
LCOV, and `run.json` here. Every `lib/src` file is inventoried; no source exclusions.
Per-file floor is 85% lines / 75% branches. Root gate/build remains parent-owned.

Recorded sequence:
1. `red.jsonl`: nine executable tests fail against behavior stubs, not loader errors.
2. `green-initial.jsonl`: same nine tests pass.
3. `boundary-red.jsonl`: broader tests expose invalid-JSON reporting and raw
   stream-error escape. Both corrected without changing their expected outcomes.
4. `mqtt-setup-failure.jsonl`: fake override signature compile error, explicitly
   **not** behavioral Red. `mqtt-red.jsonl` then reproduces the second connection
   after subscription failure. Implementation fixed to reuse the live connection.
5. `green-expanded.jsonl`: all 30 tests pass before the final loopback redirect
   regression and definition-only refactor. `green.jsonl`/`run.json` are current.
6. `failure-hook-red.jsonl`: the stricter observer privacy test demonstrates that
   arbitrary URI paths were previously passed to the callback. The callback now
   receives safe operation codes only; its arity and optional constructor argument
   are unchanged. Existing recorder assertions were moved outside the deliberately
   error-isolated callback so swallowed observer exceptions cannot hide a failure.
7. `fallback-connected-red.jsonl` records behavioral failures for missing explicit
   fallback and MQTT success notifications. `fallback-connected-green.jsonl`
   records the focused Green run. Final `green.jsonl` includes cache-composition,
   accumulated-threshold and fallback redirect boundaries.
8. `mqtt-fallback-red.jsonl` and `mqtt-fallback-green.jsonl` record primary-first
   WSS switching, bounded attempts, close-before-factory ordering, scope changes,
   automatic resubscribe and configuration rejection with fake wires.
9. `mqtt-pending-red.jsonl` exposes a late successful connection after close and
   premature disconnect during an unresolved handshake. `mqtt-pending-green.jsonl`
   verifies settlement-gated cleanup, blocked concurrent connection, bounded close
   failure and consumed late errors with an injected mqtt_client. Tests use the
   real generated timeout, not a production timing override. mqtt_client 10.8.0's
   local WebSocket implementation was inspected read-only: its connect future is
   not cancellable via Future.timeout. Unconfirmed cleanup blocks fallback.

No native sources, root contracts/configuration, runtime ports or other workers'
files are modified. Parent handles binding/session decisions, screens 2/4 skip,
update application ID/signature/feed checks, and final integration acceptance.

Latest local snapshot: current test totals, line/branch counts and source hashes
are in `run.json`. Every source file passes its floor. Root Flutter analyzer has
no infrastructure findings. The parent-owned `DiagnosticPolicy.byteValueCount`
addition is consumed; no random-byte bound is borrowed from pairing policy.
The optional observer is the existing `onFailure` argument, not a duplicate API.
