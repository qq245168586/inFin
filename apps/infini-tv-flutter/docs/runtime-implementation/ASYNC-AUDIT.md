# Async Ownership Audit

All runtime state is mutated synchronously on one Dart isolate. Awaited port
operations return data; they cannot apply player/session/cache-index side effects.

| Completion | Required validity before mutation | Cleanup ownership |
| --- | --- | --- |
| Identity load | started + binding generation | start generation; stop cannot be undone |
| Offline read | started + binding generation + exact returned binding | no global in-flight lock |
| Identity save | writes serialized in intent order; error projection only for current generation | older rebind cannot kick network after supersession |
| Current fetch | binding + bundle + session generations + request sequence | finally compares `_currentToken` with captured sequence |
| Heartbeat | binding generation + request sequence | finally compares `_heartbeatToken`; old response cannot rebind |
| Checksum/sync | binding generation + request sequence | finally compares `_refreshToken`; only current owner clears syncing |
| Course fallback | binding + bundle + session generations | result cannot upsert/apply after hint/null/terminal/rebind/sync |
| Offline write | separate binding/bundle lease; writes serialized | error only projected while lease remains valid |

Server clock sampling occurs only inside accepted current application. Stale
current responses never reach sampling; lower nonterminal versions and tombstoned
sessions are rejected before sampling. Rebind/stop clear the clock, and restart
loads no clock anchor. Request start/receive timestamps come from the injected
monotonic clock, including an origin of zero. RTT midpoint uses generated divisor
and cap; backward/future monotonic samples and nonpositive server samples are
ignored. Wall time is not an input anywhere in the runtime package.

Terminal hints invalidate pending course callbacks even offline. Named hints
only dismiss matching local playback. Authoritative terminal states fence later
nonterminal responses for that session within the current binding generation.
Null current clears pending work; unknown state clears local application and
invalidates pending course results. Sync completion always rechecks current.

The runtime cannot cancel arbitrary user-supplied Futures. Previous-generation
transport calls may physically overlap a new binding request, but they cannot
publish into the new state. Transport adapters must provide finite IO timeouts,
honor request leases, and avoid external side effects before returned data is
accepted. Runtime stop does not await indefinitely hung network operations.

Evidence: SESSION-03/04/08/09, TIME-01..04, RACE-01..14, and failure-boundary tests.
This audit covers Dart ownership only, not platform host/player callbacks or
device/network correctness. Native host tokens and media validity stay with
their respective owners and require assembled-app/device tests.
