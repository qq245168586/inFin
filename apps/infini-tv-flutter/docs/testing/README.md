# Gate0 Acceptance Inventory

This directory preserves the Gate0 inventory snapshot. Later native migration results are
recorded under `docs/native-implementation/`; `scripts/verify.mjs` joins the stable method
map to baseline evidence and the current run's actual Gradle results in `cases.html` and
`case-progress.json`. The historical `not-run` fields below are not the latest run report.
No paired smoke is promoted from a unit-test pass.

Status: documentation gate only. No baseline/candidate adapter, application behavior test,
device smoke, UI implementation, production request or commit was executed by this work.

Run from the new repository root, using built-in Node only:

```sh
node --test tests/acceptance/manifest.test.mjs
```

## Registered Inventory

- `manifest.json`: 27 features (including `FEAT-TV-I18N`), 131 unchanged case IDs:
  41 main requirement cases + 18 protocol cases + 72 legacy methods from 17 classes.
- Every case has exactly one existing primary feature, baseline/candidate records,
  a unique `SMOKE-<caseId>`, shared fixture references/hashes, pending evidence and TDD fields.
- All 262 case execution records and all 262 paired smoke records are `not-run`.
  No feature is complete. Nine cases are `specified-not-run`; 122 remain `inventory`.
- `test_support/catalog-lock.json` preserves the source catalog IDs. Import is explicit;
  normal gate execution does not read or build the old repository.

## Source Evidence

Source HEAD: `503ce5ae47802228cb4c6a4d2170ccb3d0b927fc`. Evidence captures actual
working-tree bytes with SHA256, not a claim that an APK was frozen or tests passed.

Each `test_support/fixtures/cases/LEG-*/baseline.json` contains the complete Java
method input/setup, line numbers, method/file hashes, assertion expressions and arguments,
expected/actual expression roles, helper snapshot references, and execution status.
There are 235 assertion call sites (including helper calls) and one implicit no-throw method.
Loops and callback assertions remain in their original context; call-site count is not a
runtime assertion count. Shared course constructors and in-class helpers are captured.

Source expressions referencing production constants are evidence, **not an independent
oracle**. Such cases explicitly require literal-oracle review. No production modules or
generated definitions are imported to generate fixture expected values.

`credential-audit.json` records credential-like lines in the 20 imported test/helper/doc
snapshots. Test strings such as `credential`, `pairSecret`, `token`, `secret` and
`user:pw` are deliberately fictitious normalization/redaction inputs, not real credentials.
`dummysecret` was not found. Production `ServerConfig.java` is never snapshotted.
Only selected methods from reviewed protocol/cache/session production files are embedded
as provenance excerpts in critical fixtures. The heuristic scan is not a universal secret audit.

## Critical Fixtures

Nine cases, 40 variants, under `test_support/fixtures/cases/<ID>/fixture.json`:

| Case | Specified boundary |
| --- | --- |
| MQTT-01 | Bound/unbound exact subscription topics and QoS |
| MQTT-04 | All 13 inbound types, valid and missing-field variants; recording listener only |
| HTTP-02 | Raw current GET/response; top-level id and wrapped sessionId aliases |
| SESSION-01 | Cached RUNNING reconcile, calibrated elapsed time, ordered playback/heartbeat port calls |
| SESSION-03 | Terminal current during sync and authoritative recheck after sync |
| TIME-01 | Physical screens 1/3/5, identical monotonic samples, different wall clocks |
| TIME-02 | Wall-clock jump with unchanged monotonic progress |
| CACHE-01 | Valid local size/SHA256 reuse twice, zero media HTTP requests |
| CACHE-05 | 429/503/success, permanent 404, exhausted 503; raw HTTP, delays, file effects |

HTTP samples use `fixture.invalid`, literal request/response bodies and explicit header
expectations. They are transport-neutral mock inputs, not a running server or adapter.
The `abc` cache bytes test integrity, not video decoding. Effects are ordered at the named
boundary; UI internals and heartbeat transport are explicitly outside recording-port tests.
Reviewers have not signed off these authored literal specifications (`reviewer: null`).

## Pending Evidence And Differences

- Every baseline/candidate adapter, same-input comparison, behavior Red/Green and real SDK
  smoke is pending. Manifest validation does not prove MQTT/HTTP/native execution.
- SESSION-01 still needs duplicate-apply/prepare and full state-flow tests; SESSION-03 still
  needs late prepared/download callbacks and generation guards. These fixtures cover stated
  sub-boundaries, not the entirety of their parent requirements.
- Old MQTT parser forwards missing-field defaults to listeners and trusts payload scope over
  conflicting topic scope. Parser characterization is not permission to execute unsafe actions.
  Business validation and any intentional behavior change need separate review.
- Old cache renames before checksum verification and can retain `.download` after final I/O
  failure. Pre-publication validation, disk-full/cancel cleanup and concurrent-use safety need
  independent tests and approved deviations; no compatibility pass is claimed.
- Real bridge, paired test-box APKs, visual/focus navigation, background permissions,
  multi-screen timing, decoder operation, 6/8/10 streams and endurance remain device-not-run.
- Remaining inventory needs full literal inputs/mocks/expected and entry-point review before
  implementation. Do not promote an entire feature from these counts alone.

## Documentation TDD

`evidence/red.json` records the first five manifest tests failing because the required
manifest/fixtures were absent, before generation. This is documentation Red, not business Red.
The test suite subsequently gained I18N, raw-wire, provenance and credential checks; a valid
zero-argument JUnit `fail()` assertion and an implicit no-throw test are retained without loss.
`evidence/green.json` records the final eight checks. Each record includes command, Node
version, test-file SHA256, timestamp, exit status and complete output. Behavior-level Red,
Green and Refactor fields stay null for every case.

The importer `test_support/build-manifest.mjs <explicit-read-only-legacy-root>` is an
authoring tool, not part of gate0. Reimport changes evidence and must be reviewed; do not use
it to refresh expected results after candidate failures. The recording helper refuses to
overwrite existing Red/Green evidence.
