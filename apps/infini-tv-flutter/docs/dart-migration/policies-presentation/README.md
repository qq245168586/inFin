# Dart Policies and Presentation Migration

Status: ready for coordinator integration. The approved shared Dart runtime
direction supersedes the earlier native-authority rule for this migration.
This worker changed only the assigned playback, sync, HTTP, presentation source
and test directories, plus this evidence directory. Package configuration,
generated contracts, public exports and course/timeline models remain owned by
their respective workers. No native Java source was deleted by this worker.

## Files

The following paths are relative to `packages/tv_core/lib/src/`:

| File | Responsibility |
| --- | --- |
| `playback/format/time_display_formatter.dart` | Compact and padded seconds formatting |
| `playback/layout/training_layout_calculator.dart` | Legacy row normalization and pixel sizing |
| `sync/policy/local_video_playback_policy.dart` | Typed local-file observation eligibility |
| `sync/policy/media_download_retry_policy.dart` | Retry status and millisecond-delay decisions |
| `sync/policy/screen_media_resource_policy.dart` | Physical screen media responsibilities |
| `sync/http/media_download_request_headers.dart` | Ordered optional identity headers |
| `http/policy/connection_fallback_policy.dart` | Primary/backup URL and broker candidates |
| `presentation/tv_intent.dart` | Typed display intents, including unknown-intent compatibility |
| `presentation/tv_view_state.dart` | Immutable view-state copies |
| `presentation/tv_reducer.dart` | Side-effect-free display-state projection |

Ten test files live under the corresponding owned test areas. The exact
per-test source paths, original Java signatures, stable IDs, feature IDs and
ungrouped Dart titles are in [test-map.json](test-map.json). All 23 mapped legacy
test methods and all 10 existing G1 boundaries in these feature areas are
preserved. Ten additional Dart boundaries cover URI adapter semantics, invalid
URI rejection, retry numeric limits, runtime-constructed immutable intents and
Java-compatible boundary whitespace in local paths, headers and Retry-After.
New boundaries have no invented Java baseline signature. They do not increase
the number of migrated original cases.

## Initial Migration Evidence

| Phase | Passed | Failed | Skipped | Evidence |
| --- | ---: | ---: | ---: | --- |
| Runnable stubs | 3 | 30 | 0 | `red.json`, `red.jsonl`, `red-stubs.txt` |
| First implementation | 33 | 0 | 0 | `green.json`, `green.jsonl` |
| Added URI boundaries | 35 | 2 | 0 | `boundary-red.json`, `boundary-red.jsonl` |
| Final formatted implementation | 37 | 0 | 0 | `refactor.json`, `refactor.jsonl` |

Red failures were executed assertions against compiling stubs, not missing
symbols. The three initial passes were valid unchanged behavior, not forced
failures. The second Red caught Dart URI normalization and empty `file://`
repair differing from legacy behavior. Expected values were not changed to
obtain Green. Source and test SHA-256 snapshots accompany each phase.

The existing Java baseline report and signatures are inherited from
`docs/native-implementation/legacy-test-map.json`; this worker did not rerun the
original Java suite. An unavailable JShell command was a tooling event, not
baseline evidence. The first offline Pub resolution failed because the requested
test constraint was not cached; normal resolution succeeded with the existing
Dart 3.7.2 SDK. Neither setup event is counted as behavioral Red.

The initial 37-test verification recorded:

- `dart analyze --fatal-infos` for all owned source and test directories: pass.
- Root `flutter analyze --no-pub`: pass, no issues.
- `coverage:test_with_coverage --branch-coverage`: 37 tests pass.
- All ten owned production files present in coverage; no business exclusions.
- Reported executable lines 216/216 and VM branch entries 82/82, with every
  file meeting its configured floor (sync policy 90/85, other files 85/75).
- No `dart:io`, Flutter or Java dependencies in the owned runtime sources.

The latest [verification.json](verification.json) is refreshed after follow-up
changes; initial test-phase snapshots above remain unchanged. Coverage is the
installed Dart coverage tool's metric, not proof of all input
combinations, platform parity, performance, or device playback. Raw coverage is
in `coverage/coverage.json` and `coverage/lcov.info`; full command output is in
`analyze.log`, `root-flutter-analyze.log` and `coverage.log`.

Reproduce from repository root:

```sh
node docs/dart-migration/policies-presentation/run-evidence.mjs trim-green
node docs/dart-migration/policies-presentation/verify-evidence.mjs
```

The evidence runners support `DART` and `FLUTTER_BIN` overrides. They write only
within this evidence directory, aside from normal SDK/package tool caches.

## Adapter and Compatibility Boundaries

`LocalVideoPlaybackPolicy.resolvePlayablePath` requires a `LocalFileObserver`.
It never opens a file. The observer receives the raw local path, or a decoded
file-URI path with dot segments retained. The platform adapter owns relative
and absolute path resolution, Windows/POSIX syntax, file facts and the returned
absolute path. Remote URLs and malformed or non-local file URIs are rejected
before observation. Tests supply typed in-memory observations only. Readability,
regular-file status and positive length are eligibility checks, not checksum
verification or a guarantee that the file remains readable until playback.

Generated contract names are used through `package:tv_contracts/tv_contracts.dart`.
Padded fields use `TimeDisplayPolicy.clockFieldMinDigits`; no unrelated numeric
constant or literal-lint waiver is used. URI schemes here are parser syntax,
not duplicated service endpoints. Java nested intent classes become top-level
Dart classes; their Java top-level owners retain the original names.

Layout arithmetic explicitly reproduces Java single-precision rounding, odd-card
fallbacks and minimum-height overflow. Retry-After is decimal seconds converted
to milliseconds; fallback delays use a one-based failure number. The preserved
signed Java long multiplication and int subtraction overflow are characterization
for migration parity, not a recommended retry policy. Changing them requires a
separately approved rule and tests. URL candidates retain legacy path-prefix and
null-string interpolation semantics; this policy does not validate destination
security or execute transport requests.

`TvReducer` remains display-only, not session authority. No MQTT, HTTP transport,
clock owner, native cache adapter, real playback host, or full app behavior is
claimed here. No course/timeline fixture or model path was edited. Device smoke,
production I/O, performance, installation, release and commit remain not-run.

## Whitespace Compatibility Follow-up

The three policy call sites that previously called Dart `trim()` now use
`trimLegacyWhitespace` from `package:tv_core/src/common/text_normalization.dart`.
The course worker owns this shared helper; generated
`TextCompatibilityPolicy.maxTrimmedCodeUnit` declares the boundary value.
Existing null behavior is unchanged. No time-arithmetic behavior was changed
and no new int32 timing-overflow emulation was added.

Independent literal NBSP (`\u00a0`) and NUL (`\u0000`) expectations cover:

| IDs | Behavior | Feature |
| --- | --- | --- |
| `G1_CACHE_005`, `G1_CACHE_006` | Retain NBSP paths; remove boundary controls before empty/remote/file-URI checks | FEAT-TV-PLAYER |
| `G1_HEADERS_002`, `G1_HEADERS_003` | Retain NBSP identity; trim boundary NUL and omit empty fields; preserve interior NUL | FEAT-TV-CACHE |
| `G1_RETRY_003`, `G1_RETRY_004` | NBSP-wrapped digits are invalid; NUL-wrapped digits parse after trimming; interior NUL remains invalid | FEAT-TV-CACHE |

`trim-red.json` / `trim-red.jsonl` record 43 tests executed, 37 passing and
exactly these six tests failing before helper implementation. No missing-import
or compilation failure is counted as Red. Header tests only characterize
construction: they do not authorize transmitting control characters or perform
production I/O. Exact titles and source paths remain in `test-map.json`.
All eight pre-existing test files retain their final migration SHA-256 hashes;
only two new whitespace test files were added for this follow-up.

Final `trim-green.json` / `trim-green.jsonl`: 43 passed, zero failed/skipped,
including the semantic integer-width contract update. `verification.json`
confirms strict define lint, fatal-info scoped Dart analysis, root Flutter
analysis and owned per-file line/branch coverage all pass, with ten source
files measured, no missing files and no business exclusions. Source and shared
dependency hashes identify this stable handoff snapshot. No further source
work is pending in this worker's scope.

The new evidence phases are `trim-red` and `trim-green`; rerun only Green once
the helper implementation is present. Green snapshots also hash the shared
helper and generated contract dependency, without claiming ownership of them.

Retry conversion bit widths use `IntegerCompatibilityPolicy.signedIntBits`
and `signedLongBits`; the signed-long limit derives its sign-bit position from
`signedLongBits - 1`. They do not borrow the unrelated text-trimming threshold.
All existing retry oracles are unchanged. The final verification runner also
executes strict `tools/define/lint.mjs` and captures `define-lint.log`.
