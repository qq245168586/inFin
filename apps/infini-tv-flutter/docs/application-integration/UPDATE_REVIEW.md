# Update coordinator review

Scope: tests and this review only. `lib/application/update_coordinator.dart` is
parent-owned and was inspected read-only. No controller/native/source changes.

## Test design

`test/application/update_coordinator_test.dart` uses an injected Dio
`HttpClientAdapter`, a real ApiGateway/MediaCache, isolated IO temporary
directories, and fake inspection/installer callbacks. The three bytes `abc` have
the fixed independent SHA-256 oracle
`ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad`.
They are not a real APK. Tests assert orchestration and byte integrity, not native
APK parsing, package identity, certificate comparison or installer permissions.
No network, production endpoint, credentials or actual installer is used.

Coverage includes hash/size verification, private local file handoff, confirmation
gating, identity rejection, reinspection, permission-required retry, canceled
downloads/inspections/installation results, malformed or absent metadata,
installer errors, and duplicate confirmation suppression.

## Confirmed regressions, now fixed

- P1, `confirmInstall()` inspection continuation (initial source lines 73-74):
  cancellation during confirmation inspection still invokes the installer.
  APP-UPDATE-012 failed: expected no installer call, observed one private path.
- P1, `confirmInstall()` installer continuation (initial source lines 74-86):
  cancellation during the install await still publishes late status.
  APP-UPDATE-013 failed: expected four existing UI states to remain unchanged,
  observed a fifth state after cancellation.
- P2, unconditional `finally { _busy = false; }` (initial source line 87)
  releases a newer operation's busy flag after cancel/new selection.
  APP-UPDATE-018 failed: expected three inspection calls while the newer selection
  held the lock, observed four after a third selection improperly entered.
  Capture the confirmation generation; guard the post-inspection installer call,
  post-install publication, error publication and finally cleanup against it.
  A canceled native installer that has already launched cannot be recalled, but
  its delayed completion must not reopen UI or unlock a newer operation.

## Evidence policy

Implementation already existed before these tests. Passing tests are existing
behavior/regression coverage, not fabricated test-first Red/Green. Only an
actually observed failed safety assertion will be recorded as regression Red.
First run on 2026-11-19: 22 tests executed, 20 passed, 2 failed
(APP-UPDATE-012/013). This is genuine regression Red against the existing source,
not a claim that implementation was written after these tests. APP-UPDATE-018/019
were added afterward to cover generation-owned cleanup and malformed checksum.
Expanded run: 24 tests executed, 21 passed, 3 failed
(APP-UPDATE-012/013/018). Missing/malformed integrity metadata, exact size/hash,
identity rejection, valid confirmation, reinspection, permission retry and the
selection-stage cancellation cases pass. All three failing regression assertions
remain enabled and unchanged; no source fix was made by this worker.

`flutter analyze test/application/update_coordinator_test.dart`: no issues.
Parent subsequently added generation checks before installation, after awaits,
in error publication and in finally cleanup. Follow-up on 2026-11-19:
`flutter test test/application/update_coordinator_test.dart --reporter expanded`
passed **24/24**, including the three unchanged regressions. This records actual
observed Red followed by parent-owned fixes and Green, not retroactive TDD.
This bounded suite is not the full root/device acceptance suite.
