# Dart Contract Migration

Follow-up: [clock formatting policy and shared ownership](time-display-policy.md).
Follow-up: [UTF-16 text compatibility policy](text-compatibility-policy.md).
Latest: [retry integer compatibility policy](integer-compatibility-policy.md).
The original migration results and hashes below are historical; the additive
follow-up has 14 contract tests and preserves original declaration code/values.

2026-11-19. Feature: `FEAT-TV-DEFINE`. Scope: `contracts/`, `tools/define/`,
`tests/define/`, and this directory only. The user's Dart-only, cross-platform
shared-core decision supersedes the earlier Java design in repository guidance.

## Package and Ownership

- `contracts/pubspec.yaml`: generated `tv_contracts` package metadata, Dart SDK
  `>=3.7.0 <4.0.0`, no Flutter/platform/hosted dependencies.
- `contracts/lib/tv_contracts.dart`: public barrel exporting
  `src/tv_define.dart` and `src/api_declarations.dart`.
- `contracts/tv_define.yaml`: sole hand-maintained protocol/policy source.
  Only lint scope metadata changed; no wire, API, enum, policy or environment
  values changed. The schema now permits whole-directory wildcard segments.
- `tools/define/generate.mjs`: Dart-only generator, package-aware drift check,
  explicit output allowlist, and stale generated-file cleanup. Source/schema,
  Pub lock/config and unrelated package-root metadata are not swept as stale.
- `contracts/generated/docs/`: regenerated manifest and Dart integration docs.
- `tests/define/define.test.mjs`: established gate entry point now includes the
  Dart migration regressions; Java compiler checks are retired.

Both old Java generated files and both `contracts/generated/dart/` files were
deleted with `apply_patch`. No native source, core package, root pubspec, Gradle,
CI, hook, root test plumbing, or global development/status/code-map document was
edited by this worker. No commit, push, installation or deployment was performed.

## Consumer Handoff

The package was tested before its availability was announced. From
`packages/tv_core/pubspec.yaml` the dependency is:

```yaml
dependencies:
  tv_contracts:
    path: ../../contracts
```

```dart
import 'package:tv_contracts/tv_contracts.dart';
```

Existing public names are unchanged, including `CurrentSessionApi.path`,
`ApiHeaders.client`, `MqttMessageType.valueStartCourse`, and top-level constant
groups. Do not introduce Java-style nested classes or uppercase aliases.

Coordinator owns core/root integration and removal of the retiring `native/`
sources after other workers finish reading them. The new lint gate deliberately
does not scan `native/`; Android production adapter roots remain scanned. Every
`packages/*/lib` is scanned, while `packages/*/test` retains independent literal
oracles. Only explicitly registered generated definitions/bridge bindings are
exempt, not arbitrary production directories called `test` or `fixtures`.

## Test Evidence

Frozen inputs/expectations were added before implementation in
`tests/define/dart-migration.test.mjs`.

| Case | Input and independent expected result | Evidence |
| --- | --- | --- |
| DART-CONTRACT-01 / DEFINE-02 | Copy distributable package into a temporary external consumer; offline Pub resolution, analyze, native compile/execute, JS compile/execute through package import. Check wire strings, constants, immutable lists and nullable codecs. | Red: missing package metadata is a structural/setup failure, not behavioral Red. Green: all compiler/runtime steps pass. |
| DART-CONTRACT-02 / DEFINE-02 | Exact six package output paths, frozen pre-migration Dart hashes; mutate/delete every output, add obsolete Java/Dart and stale lib files, preserve source/Pub metadata, reject unsafe destinations. | Behavioral Red: old Java/Dart output layout differs. Green: all drift/stale/package assertions pass. |
| DART-CONTRACT-03 / DEFINE-03 | Fake multi-package production/test trees with independent literals; all package lib files flagged, tests/generated declarations excluded, retiring native sources ignored. | Behavioral Red: wildcard package production scope absent. Green: exact expected violation paths pass. |

- [red.log](red.log): recorded before implementation, 0/3 pass. Two behavioral
  assertions fail; the missing package failure is separately classified above.
- [green.log](green.log): final generator check and 12/12 contract tests pass,
  with no skipped tests. The same log deliberately retains a live integration
  lint failure from concurrent core implementation; see the handoff below.
- Compiler: installed Dart 3.7.2 on macOS arm64, not upgraded. The consumer has
  no access to root Flutter config or Java. It also compiles to JavaScript and
  executes under Node. This does not certify device playback or every OS target.

Reproduce from the repository root:

```sh
node tools/define/generate.mjs --check
node tools/define/lint.mjs
node --test tests/define/define.test.mjs
node tests/define/record-migration-evidence.mjs green
```

Set `DART` to a Dart SDK executable on other machines. Do not rerun the Red
recorder against completed implementation and overwrite the historical failure.

## Preserved Oracles

These SHA-256 values were captured before edits and verified after generation:

| File | SHA-256 |
| --- | --- |
| `contracts/lib/src/tv_define.dart` (formerly `generated/dart`) | `179a13a53bd03f5e69b45ded5508d6a52a6065482fb7bddb2a936539a1ea8791` |
| `contracts/lib/src/api_declarations.dart` (formerly `generated/dart`) | `722b5bd2cf922f50ae3cc3161b00788a987d14e457678cdcfeff9dc5b13c3f9b` |
| `tests/define/fixtures/wire.json` | `f49dc0dcd803a0712bad55860a443828b9c1baa35f3503452b50c0c41310242a` |
| `tests/define/fixtures/native-policy.json` | `d6a8c29e4af1359673dede1e675ab6d5d8be4c8a18ab3de86f2e7c3bb3affe77` |

## Remaining Boundaries

Repository literal lint passed immediately after package implementation, then
the final rerun detected two new concurrent core findings:
`packages/tv_core/lib/src/playback/format/time_display_formatter.dart:12` and
`:17`, both `.padLeft(2, '0')`. The lexical catalog reports
`POLICY-SECURE-FALLBACK-FAILURE-THRESHOLD` because it also has value 2; this is
not the same business meaning. Core/coordinator must resolve the display-width
ownership (or request a narrowly tested lint disposition). Do not substitute
the unrelated secure-fallback constant, and do not exempt the whole formatter
or package. No out-of-scope source was changed to suppress these findings.
The repository-wide integration lint is therefore pending, not Green, although
the contract regression suite and generated package drift check are Green.

The full application/core migration, root build gates, transport adapters,
runtime authority, device smoke and OS-specific acceptance are coordinator or
other-worker responsibilities, not claimed complete here. Endpoint paths retain
their leading slash; consuming adapters still need prefix-preserving URL tests.
Literal lint is catalog-based lexical matching, not type/unit/dataflow proof.
Historical Java requirement/provenance records remain history, not a requirement
to preserve a Java compiler or shared-core implementation.
