# UTF-16 Text Compatibility Policy

2026-11-19. User-requested additive declaration:
`TextCompatibilityPolicy.maxTrimmedCodeUnit = 32`.

The sole owner is `contracts/tv_define.yaml`; the generated public field is
exported from `package:tv_contracts/tv_contracts.dart`. This is the inclusive
UTF-16 code-unit boundary of Java `String.trim()`, not network policy, a
Unicode-whitespace definition or an integer bit width. Only leading/trailing
U+0000 through U+0020 are removed; interior code units remain unchanged.

Provenance: legacy `EffectivePodScreen.hasText`, `CourseScript.Metadata` and
`CourseScript.VideoCard` use Java trim for blankness and normalization. Legacy
`TrainingProgressCalculator.hasText` and `TvScheduleItem` use the same behavior.
Changing to Dart's Unicode trim can therefore change valid-card selection and
calculated timing, not merely presentation.

## Independent Fixture and Evidence

`tests/define/fixtures/text-compatibility-policy.json` freezes literal code-unit
inputs/expected results: empty, NUL, space, the inclusive U+0020/U+0021 boundary,
NBSP, controls around NBSP, EM SPACE, BOM, interior NUL and a surrogate pair.

- `red-text-compatibility.log`: one behavioral failure for the missing semantic
  declaration, recorded before implementation.
- `green-text-compatibility.log`: 15/15 contract tests and generated drift check
  pass. Native and JavaScript consumers compile and execute all ten fixture
  cases using the generated field. The small consumer probe is not the
  production helper; production helper/caller regressions remain core-owned.
- Existing normalized declaration hashes remain unchanged after excluding only
  the two explicitly tested additions (clock digits and trim boundary). The
  existing wire/native-policy/time-display fixture expectations are untouched.

Course agent `01a1f2f8-77f4-7f20-aaa0-812a7b587fd3` was notified after contract
compiler tests passed. Its shared `trimLegacyWhitespace` helper now references
the field. No core source or coordinator script was edited by this worker.

## Integration and Review Handoff

Historical handoff below: the integer-width collision is now addressed by the
separate [retry integer compatibility policy](integer-compatibility-policy.md),
not by reusing this text threshold or adding a lint exemption.

Strict repository lint currently reports
`packages/tv_core/lib/src/sync/policy/media_download_retry_policy.dart:31`,
`.toSigned(32)`. This is a distinct signed-integer width, not trim semantics;
do not reuse `TextCompatibilityPolicy` to silence it. It needs its own semantic
disposition by the policy/coordinator owner. No lint exemption was added. The
integration failure is retained in the Green-phase log rather than hidden.

The previously requested coordinator fixes were rechecked read-only: empty
required files fail, raw VM/LCOV comparison is wired before coverage validation,
critical floors apply to selected files, and stable case IDs are validated with
an exact delimiter. All 12 targeted tooling regressions pass. No coordinator
coverage runner was invoked and no existing coverage output was reset.

Reproduce contract evidence with
`node tests/define/record-migration-evidence.mjs green-text-compatibility`.
Preserve the historical Red log.
