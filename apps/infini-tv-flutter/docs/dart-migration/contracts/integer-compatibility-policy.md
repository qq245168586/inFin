# Retry Integer Compatibility Policy

2026-11-19. User-approved final additive declarations:

- `IntegerCompatibilityPolicy.signedIntBits = 32`
- `IntegerCompatibilityPolicy.signedLongBits = 64`

Both are owned only by `contracts/tv_define.yaml`, generated into
`contracts/lib/src/tv_define.dart`, and exported by `tv_contracts`. Unit: bits.
Their only declared consumer is `MediaDownloadRetryPolicy`.

## Meaning and Limits

The legacy Java retry implementation uses an `int` failed-attempt subtraction
before exponent clamping, `Long.parseLong` for Retry-After seconds, and signed
`long` multiplication for milliseconds. These widths represent those explicit
retry compatibility conversions only. The long sign-magnitude bound is derived
with `signedLongBits - 1`, not another manually maintained constant for 63.

They are not text-trimming thresholds, network policy defaults, or global
arithmetic limits. Normal course time accumulation remains wider, as approved
and documented in `docs/dart-migration/course-timeline/README.md` and its
`DART_TIMELINE_008` migration-difference test. No course arithmetic was edited.
Characterizing retry overflow is not approval to copy it into new behavior.

## Independent Tests and Handoff

`tests/define/fixtures/integer-compatibility-policy.json` independently locks
both widths, int boundary wrapping, long boundary wrapping using decimal
strings, and the derived magnitude limit `9223372036854775808`. Decimal strings
and BigInt keep long expectations exact on both VM and JavaScript.

- `red-integer-compatibility.log`: one behavioral failure for absent declarations
  before implementation; no compiler/setup failure is used as Red evidence.
- `green-integer-compatibility.log`: final full contract gate, including generated
  drift, strict production lint and 16/16 tests. The external Dart consumer
  analyzes, compiles and executes natively and as JavaScript.
- Existing public declarations/wire values remain locked by the original
  normalized-code hashes, excluding only the four individually tested additive
  declarations. Original independent fixtures are untouched.

Policy agent `01a1f2f8-7883-7e02-af09-8bdbe5b69e96` received READY after compiler
tests passed. Its retry implementation now uses the two generated fields and
derives the sign shift from `signedLongBits - 1`. No core source was edited by
this worker. Strict lint passes without exemptions or semantic substitutions.

Reproduce with
`node tests/define/record-migration-evidence.mjs green-integer-compatibility`.
Keep the historical Red evidence. This follow-up does not run/reset coordinator
coverage outputs and does not claim full application or device acceptance.
