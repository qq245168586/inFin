# Clock Field Formatting Policy

2026-11-19. User-requested follow-up to the Dart package migration.

`TimeDisplayPolicy.clockFieldMinDigits = 2` is declared only in
`contracts/tv_define.yaml` and exported through `tv_contracts`. It represents
the minimum decimal width in legacy `TimeDisplayFormatter` `%02d` formatting,
not pair, layout, screen or retry counts. Compact sub-minute countdowns remain
unpadded, and longer minute fields must never be truncated.

The independent `tests/define/fixtures/time-display-policy.json` locks the
value/unit/provenance and padding examples `0 -> 00`, `7 -> 07`, `61 -> 61`,
`100 -> 100`. It maps to `FEAT-TV-PROGRESS` and `LEG-FORMAT-002/003`.
Existing wire/native-policy fixture files are unchanged.

## Red and Green

- `red-time-display.log`: 0/2 passed before declaration changes. Behavioral
  failures: missing semantic formatting declaration and obsolete
  `NativeProtocolAdapters` consumer ownership.
- `green-time-display.log`: all 14 contract tests and generated drift check
  pass, including an independent consumer that analyzes, compiles and executes
  as a native binary and JavaScript with the new field. Final strict repository
  lint also passes after the policy agent adopted the generated constant.
- Strict lint regression rejects `.padLeft(2, '0')` in the real formatter path
  and accepts the generated field reference. No scanner/exclusion changes.

Policy agent `01a1f2f8-7883-7e02-af09-8bdbe5b69e96` was notified after the package
tests passed to use `.padLeft(TimeDisplayPolicy.clockFieldMinDigits, '0')` in
both locations. The human-requested name takes precedence over the peer's
suggested `minimumDigits`. Core source remains that worker's ownership.

## Ownership Wording and Compatibility

Default consumers now name `SharedDartProtocolAdapters`. All nine header
descriptions and eight API descriptions assign request/header construction to
shared Dart adapters, without prescribing Retrofit/HttpUrl. Playback projection
and timeline-stage descriptions now name shared Dart. Transition-cue observation
retains explicit legacy Android provenance. Original Java source paths are
unchanged historical references, not executable owners.

Because approved comments and one additive declaration change the whole-file
hashes, compatibility checks now use pre-change normalized-code SHA-256 values,
excluding comments/blank lines and only the separately tested new definition.
Every pre-existing Dart declaration name and value still participates:

- `tv_define.dart`: `8a922c153de0b71860687121763edc560bb2b9eccffb30afe4d25191ae6d000e`
- `api_declarations.dart`: `e9b7fc1589361bb5951544dfc48648b39ffef084478c96b78a875a64685bba92`

These hashes were captured before the follow-up edits, not changed to match a
failing implementation. The original full-file hashes remain in the initial
migration record. No wire protocol values changed; no Java generation returned.

Reproduce the complete follow-up gate with
`node tests/define/record-migration-evidence.mjs green-time-display`.
The historical Red log must not be overwritten with a post-implementation run.
