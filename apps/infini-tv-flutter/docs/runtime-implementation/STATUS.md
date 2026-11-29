# Runtime Implementation Status

Implemented pure Dart application authority, with no Flutter, concrete network,
native or evaluator dependency. Course payload remains `Map<String, Object?>` at
the port boundary, recursively immutable in published DTOs. Uses `tv_contracts`
for session/local states, media-screen rules, current throttling/backoff and the
new `RuntimeDefaults` configuration factory.

## Verified Scope

- Single runtime identity/binding owner; idempotent start/stop; concurrent rebind
  persistence ordering; binding generation invalidates prior results and finally.
- One current fetch per generation, coalesced follow-up, monotonic min interval
  and error retry delay. Old generation requests can remain in the transport but
  lose their publication lease; adapters may cancel them using `isCurrent`.
- Terminal fencing, terminal tombstones per binding, unknown/null fail-closed,
  duplicate version handling and same-state repair after local dismissal.
- Heartbeat single flight and session-outdated reconciliation, authoritative
  binding updates, scope-matched terminal hints, no captured start command.
- Checksum/sync single flight, verified media gate, metadata-only screens 2/4,
  course fallback with binding/bundle/session guards, re-fetch after synchronization.
- Server midpoint RTT correction with generated cap, millisecond precision,
  pause/terminal boundaries; no wall-clock dependence or persisted monotonic anchor.
- Scoped offline bundle restore/write, live immutable snapshots with replay and
  independent subscription cancellation, network-loss/recovery behavior.

## Verification

Final owned gate: **53/53 tests**, analysis clean, **100.00% line coverage** and
**97.28% branch coverage**. Every business file passes its per-file floor.
Final source/test hashes match the report after the generated RTT-divisor change.

Run from repository root:

```sh
node docs/runtime-implementation/verify.mjs
```

Evidence: `evidence/red.jsonl`, `races-red.jsonl`, `leases-red.jsonl` contain real
failing assertions against runnable candidate stages. `evidence/README.md`
documents the sole input-fixture correction. `refactor.jsonl` and `analyze.log`
record the final suite and analysis. `evidence/html/index.html` shows every
business file's actual hit/miss and VM branch counts, cross-checked with raw VM
data; `summary.json` records source/test hashes, exact SDK and file coverage floors.
No business exclusions; critical clock/runtime use 90% line / 85% branch floors.
The package is tested with the existing Dart 3.7.2 SDK; no SDK upgrade occurred.

Catalog relations: SESSION-01..09, TIME-01..04, CACHE-01, LIFE-01/02. These are
candidate-only boundary tests, not new paired legacy passes or device acceptance.
LIFE-01 tests subscription/owner behavior, not Activity/focus/memory acceptance.

## Integration Handoff

Use `TvRuntime(... policy: RuntimePolicy.defaults())`; install one owner in the
composition root and keep transport listeners attached to that owner. UI uses
`snapshot/watch()` and intent methods. A subscription cancelling does not stop
the runtime. Native execution must additionally fence its own host/media tokens.
Adapters must return staged data, honor exact binding context and verify local
resources; they cannot publish shared cache indices or invoke player effects.

Root dependency wiring, build scripts, global manifest/status/code map updates,
transport codecs, pairing presence transport, evaluator and UI/native integration
remain with their existing owners. No runtime path owns install/update or server
commands. Heartbeat/current/checksum ports require transport-level timeouts; this
package intentionally does not add a second timeout/retry network stack.
`ASYNC-AUDIT.md` records every await's generation/request ownership and clock guard.

Device tests are **not-run** here: a pure Dart package is not an installable app.
Parent composition/device owner must run the assembled app on isolated hardware.
No concrete endpoint, production credentials, install, release, push or commit
was used. No claim of full app completion, performance parity or physical playback.
