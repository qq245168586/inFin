# Flutter ordinary UI implementation

Implemented 2026-11-19 in the independent Flutter project. Only `lib/features/`, `lib/presentation/`, `test/presentation/`, and this documentation directory were changed. No commit, install, release, server access, native-source change, root dependency change, or production binding was performed by this worker.

## Integration

Use `InfiniTvApp(controller: adapter)` from `lib/presentation/infini_tv_app.dart`. See [ADAPTER_CONTRACT.md](ADAPTER_CONTRACT.md) for the typed snapshots/actions. Parent owns `main.dart`, configuration persistence, IO/runtime adapter and native player composition. No fake data is reachable from the production UI. Fixtures are exclusively under `test/presentation/`.

## Code map

| Path | Responsibility |
| --- | --- |
| `lib/presentation/ui_controller.dart` | Display DTOs and abstract runtime actions |
| `lib/presentation/ui_projection.dart` | First-three filtering, bounded progress, alternating plan columns, secure-URL form validation |
| `lib/presentation/infini_tv_app.dart` | App/localization, settings route stack, DPAD select/Back, update input priority |
| `lib/presentation/design/visual_tokens.dart` | Source-derived colors, spacing, type, layout dimensions |
| `lib/presentation/l10n/` | zh/en/ru strings, template arguments and display formatting |
| `lib/features/pairing/` | QR/code and loading/expired/error/offline/assigned status |
| `lib/features/schedule/` | Portrait and landscape course rows, sync/loading/error/empty views |
| `lib/features/course_plan/` | Remote plan, empty plan, one/two-column and dense sections |
| `lib/features/settings/` | Version/device info, packages, connection form, language selection |
| `lib/features/update/` | Progress, installation/permission/error states, capability-gated actions |

## Baseline coverage and differences

Source: `docs/visual-baseline/` (8 pages / 94 states), original read-only XML/controllers and colors from Android commit `503ce5ae47802228cb4c6a4d2170ccb3d0b927fc`.

| Baseline surface | Implemented UI boundary |
| --- | --- |
| SELECTOR | Runtime QR payload, pairing code/device ID, status/retry, settings gear; assignment is runtime-driven |
| VERTICAL_SCHEDULE / HORIZONTAL_SCHEDULE | Up to three nonblank-ID cards, logo bytes/fallback, title/description and four metrics, sync selection guard, progress and error/empty states |
| SETTINGS | Home, version/device info, package loading/list/empty/error/retry/unavailable; parent-approved connection and language additions |
| UPDATE | Every `UpdatePhase`, unknown/bounded progress, optional version, localized errors, install/permission/dismiss capabilities |
| COURSE_PLAN | Remote-only base surface; alternate left/right sections in landscape, one column in portrait, empty/unnamed/dense content |
| PLAYBACK / FINISH | Deliberately excluded; native host owns the whole page. Flutter supplies a dark underlay, not a replacement player |

Explicit differences, not parity claims:

- DPAD focus outlines, scrolling, initial focus, settings focus restoration and explicit Back handling are newly implemented; legacy source did not prove these behaviors. Back delegates to runtime outside settings and never implicitly terminates playback.
- Connection configuration and language selector were explicitly requested additions. HTTPS/WSS values start empty. Passwords are obscured, never published in snapshots, cleared after save, and preserved/replaced/cleared via an explicit mode. Runtime still owns validation, secure persistence, authentication and reconnect.
- Pairing/schedule error and retry affordances, update dismissal capability and offline indicator exceed legacy states that lacked distinct views. No invented network decisions occur in widgets.
- Responsive card reflow uses actual viewport orientation. Small screens move metrics below the title/logo row. System font scaling is honored; content fitting uses measured text, not viewport-proportional font sizing.
- Fixed source token sizes are approximations in Flutter logical pixels, not proven Android dp/sp equivalence. Exact ReadyResponsiveController formulas, metric chip decoration and dynamic row-height/weighted-plan behavior are not fully replicated. Schedule metrics use divider-separated cells; plan sections grow and scroll to preserve text rather than clip to weighted heights. Full content is preserved in version info and plan items instead of reproducing legacy single-line truncation.
- Material icons replace the old font-dependent gear glyph. Installer/system-permission UI, package checksums, runtime fallback/cached-plan selection and update timers are adapter responsibilities.

## Verification

- `flutter test --no-pub test/presentation`: **77 passed**, normal project package configuration. `widget-test-results.jsonl` is the machine-readable run.
- Six side-effect-free projection tests followed real Red/Green: six behavioral assertion failures against initial stubs, then six passing after implementation. Errors were not redefined to make tests pass. Widget tests were added after initial page implementation; they are regression/smoke coverage, not claimed test-first delivery.
- Initial widget run caught an update route-semantics assertion and metric text overflow. Both were fixed and rerun. Further screenshot review caught initial autofocus scrolling the heading away, metadata positioning and intrinsic-width plan cards; these were fixed.
- All pairing, schedule load and update phase enums have narrow-viewport render smoke coverage. Navigation, remote select, system Back, sync-selection guard, package eligibility, language delegation, config validation, overlay focus isolation/restoration and long Russian text are exercised.
- Scoped Flutter analysis passed with no issues; owned-path hardcode lint returned zero violations. Literal exceptions are owned by the parent and limited to the design/l10n resource directories; feature files reference named resources rather than unrelated protocol constants.
- These tests are new candidate checks associated with catalog `UI-01` and `FEAT-TV-I18N`, `FEAT-TV-NAV`, `FEAT-TV-PAIRING`, `FEAT-TV-SCHEDULE`, `FEAT-TV-PLAN`, `FEAT-TV-SETTINGS`, `FEAT-TV-UPDATE`. They do **not** increase the existing paired legacy-case numerator or complete `SMOKE-UI-01`.

## Screenshots and remaining acceptance

`screenshots/` contains 30 synthetic fixture renders: pairing, schedules, plans, settings, version, packages, connection, updates, empty and sync error at 1080x1920 English, 1920x1080 English and 360x640 Russian. Render devicePixelRatio is 1. Host Arial and Flutter Material icon fonts were loaded for legibility. These are **not Sony captures**, production data, native baselines, approved goldens or proof of all 94 states.

Reproduce locally after creating the output directory:

```sh
flutter test --no-pub test/presentation/visual_smoke_test.dart \
  --dart-define=UI_SCREENSHOT_DIR=docs/flutter-implementation/screenshots \
  '--dart-define=UI_FONT_PATH=/System/Library/Fonts/Supplemental/Arial.ttf'
```

The normal test suite has no host-font dependency and does not write PNGs. `visual-smoke-results.jsonl` records the separate host-font rendering run. Two early diagnostic capture runs were interrupted while investigating timing; only the final complete run is retained as success evidence.

Still unverified: same-device old/new screenshots, real Sony G8142 density/fontScale/rotation/insets, physical remote key map, native overlay ordering and playback return focus, actual QR scan/assignment, actual authentication/sync/package/installer flows, Chinese device glyph rendering, accessibility scaling extremes, Windows/iOS behavior and performance. No claim of visual or functional parity is made. Parent integration and full repository gate remain separate work.
