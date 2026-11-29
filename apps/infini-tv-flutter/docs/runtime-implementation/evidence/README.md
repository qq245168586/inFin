# Behavioral evidence

`red.jsonl`: compiling no-op API skeleton, 21 tests; business assertions fail.
`races-red.jsonl`: first implementation, 47 tests; five failed assertions.
Four are actual candidate defects: retained cross-scope restart bundle, premature
restart request, ignored offline terminal hint, stale course after unknown current.
The fifth (RACE-05) contained inconsistent input: changed schedule/checksum with
the same session version, contradicting RUNTIME-VERSION's frozen rejection rule.
Its server response input now uses version 2; expected latest verified playback
is unchanged. This fixture correction is not counted as candidate behavioral Red.

Logs are raw Dart test events, not reconstructed summaries. Device/network/native
integration is not executed by these tests. Later Green/refactor and real VM
line/branch evidence are recorded separately without deleting initial Red runs.

`leases-red.jsonl`: two further genuine failures, old named terminal notification
dismissed a different active session, and completed heartbeat/refresh contexts
retained publication validity. Fixed with session matching and request ownership;
offline persistence now has an independent scoped bundle lease.
