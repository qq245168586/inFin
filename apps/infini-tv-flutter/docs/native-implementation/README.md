# Gate 1 Native Core Migration

2026-11-19. Status: worker validation and coordinator independent nativeverify passed. Coordinator report: `outputs/test-results/2026-11-19T05-29-14.411Z/index.html`. This approves the first migration batch, not the application or next-layer behavior.

## Scope and Result

- 38 original Java test methods: baseline 38/38, candidate 38/38 paired characterization. This is 38 of the 72 original methods, not completion of all 72 or all 131 frozen catalog cases.
- 27 additional candidate-only `G1_*` methods: coverage/characterization, not 27 more migrated legacy cases. Final total 65 passed, zero failed, zero skipped.
- Production ownership: `native/tv-core/src/**`; evidence ownership: this directory. No buildfile, root tooling, contract, testing manifest, or original-project source was edited by this worker.
- Core dependencies: JDK APIs and generated `TvDefine` / `ApiDeclarations`. Test dependency: JUnit 4.13.2, transitive Hamcrest 1.3. Coverage: JaCoCo 0.8.12. Java source/target 17, executed with the supplied JBR 21.0.5.
- No Android/Flutter runtime dependency, source-path dependency on the old checkout, ServerConfig copy, installation, HTTP client, or production network operation was introduced.

## Evidence Entry Points

| Artifact | Content |
| --- | --- |
| [run.json](run.json) | Machine-readable final run; all 38 paired entries, 27 boundary entries, package coverage, exclusions, source/generated hashes and scope limitations |
| [legacy-test-map.json](legacy-test-map.json) | Stable LEG ID to original and new fully-qualified test method; actual baseline/Red/Green/final result and report SHA-256 |
| [boundary-test-map.json](boundary-test-map.json) | 27 stable G1 IDs to method, existing Feature ID and related LEG/main IDs; no catalog mutation or feature completion claim |
| [baseline run](evidence/baseline/run.json) | Original source/test hashes, cached JUnit dependency hashes, compilation command and 11 original JUnitCore class runs |
| [final run](evidence/refactor-2/run.json) | Fresh TestListener results and source snapshot identities |
| [final Gradle log](evidence/refactor-2/gradle.log) | Executed test/report/coverage-verification tasks and successful exit |
| [coverage HTML](evidence/refactor-2/reports/jacoco/test/html/index.html) | Immutable final JaCoCo report |
| [define/source check](evidence/source-check.json) | Read-only define lint invocation and actual successful result |

Baseline observations are class-level JUnitCore runs with all enumerated methods passing, not per-method timing events. The candidate uses the coordinator's `afterTest` JSON cases directly; XML is not regex-parsed for case status. Every baseline report and candidate result has a path/hash. Original test bodies were run unchanged; the baseline-only EffectivePodScreen evidence copy removes unused Android imports, not class-body logic. This is a plain JVM legacy harness, not a claim that the old Android Gradle build was run.

Current shared output is `build/tv-core/reports/verification/tests.json`, not `native/tv-core/build`. Immutable evidence snapshots remain valid after another coordinator run overwrites shared output. Baseline `.class`/temp files are local-retained, ignored, and must not be committed; archive text logs/hashes instead.

## Red / Green / Refactor

| Phase | Executed | Passed | Failed | Meaning |
| --- | ---: | ---: | ---: | --- |
| baseline | 38 | 38 | 0 | Original source and original test bodies in isolated JVM harness |
| red | 38 | 4 | 34 | Tests first against compilable migration skeleton entrypoints; no claim of an old business defect |
| green | 38 | 38 | 0 | Relocated implementations and generated semantic constants restore legacy behavior |
| boundary-green | 65 | 65 | 0 | 27 independently expected characterization/coverage tests added |
| refactor | 65 | 65 | 0 | MOVE_ZONE overlay uses TransitionCue, ending comparison uses PodEnding; coverage verification passed |
| refactor-2 | 65 | 65 | 0 | Independent legacy display-label assertion and unused test imports cleaned; final verification passed |

Initial 38-only coverage was 81.72% line / 61.07% branch, so test passage alone did not close Gate 1. Boundary cases cover missing/empty inputs, loop/rest transitions, endings, screen/card selection, reducer intents, layout floors, local file eligibility, header omission and retry/fallback bounds. No production behavior was intentionally broken to manufacture Red for the extra tests. Earlier evidence-script syntax/selector setup errors and the coordinator-requested build pause are tooling events, not TDD Red evidence.

Final command, run from `android` by the evidence harness with the supplied `JAVA_HOME`:

```sh
JAVA_HOME='/Applications/Android Studio.app/Contents/jbr/Contents/Home' ./gradlew :tv-core:cleanTest :tv-core:test :tv-core:jacocoTestReport :tv-core:jacocoTestCoverageVerification
```

The log confirms `:tv-core:test` and `:tv-core:jacocoTestCoverageVerification` executed, not NO-SOURCE. Resource-only NO-SOURCE lines do not stand in for tests. Gradle emits a deprecation warning concerning future Gradle 9; it did not fail this run.

## All-Business Coverage

| Package suffix under com.infini.tv.core | Lines | Branches | Required line/branch |
| --- | ---: | ---: | --- |
| timeline | 418/427 (97.89%) | 362/416 (87.02%) | 90% / 85% |
| timeline.model | 10/10 (100%) | no branches | 90% / 85% where applicable |
| sync.policy | 27/27 (100%) | 23/24 (95.83%) | 90% / 85% |
| course.model | 109/109 (100%) | 30/30 (100%) | 85% / 75% |
| course.screen | 18/18 (100%) | 18/18 (100%) | 85% / 75% |
| http.policy | 35/35 (100%) | 38/38 (100%) | 85% / 75% |
| playback.layout | 58/58 (100%) | 39/40 (97.50%) | 85% / 75% |
| playback.format | 6/6 (100%) | 2/2 (100%) | 85% / 75% |
| presentation | 53/53 (100%) | 21/22 (95.45%) | 85% / 75% |
| sync.http | 12/12 (100%) | 6/6 (100%) | 85% / 75% |
| Total | 746/755 (98.81%) | 539/596 (90.44%) | Package gates all passed |

Only generated `com/infini/tv/contracts/**` is excluded by the coordinator's build. No business classes, model carriers, constructors or policy packages were excluded. Constant-only display text has no executable JaCoCo lines; this is not a source exclusion. Coverage is a migrated-code metric, not real playback integration evidence.

## Migration Inventory and Differences

| New feature package | Relocated classes | Paired legacy methods |
| --- | --- | ---: |
| course.model | CourseScript, TvScheduleItem | Support models; exercised by fixtures plus new model boundaries |
| course.screen | EffectivePodScreen | 2 |
| timeline / timeline.model | TimelinePlanner, SwitchPodSequence, TrainingProgressCalculator, PlaybackStep | 6 planner + 7 progress |
| playback.layout / playback.format | TrainingLayoutCalculator, TimeDisplayFormatter | 5 + 3 |
| sync.policy | LocalVideoPlaybackPolicy, ScreenMediaResourcePolicy, MediaDownloadRetryPolicy | 2 + 2 + 2 |
| sync.http / http.policy | MediaDownloadRequestHeaders, ConnectionFallbackPolicy | 2 + 4 |
| presentation | TvIntent, TvReducer, TvViewState | 3 |

17 original source classes are feature-organized, with one new centralized LegacyTimelineText resource holder. Three old enum definitions are not duplicated: their references use generated MediaPolicy, LocalPlaybackStatus and TvSurface. Package/import and corresponding Java enum-type identities change at this migration boundary; wire values and assertions remain compatible. No original Activity or full source directory was copied.

Protocol/policy values use the corresponding semantic generated symbol, not unrelated equal-valued constants. Carson supplied the nine symbols in [DEFINE_REQUEST.md](DEFINE_REQUEST.md). Logical screen count derives from the generated mapping; unit conversion uses JDK TimeUnit. Floating-point video aspect arithmetic and legacy retry multiplication/overflow behavior are retained. Header and wire expectations are independent test literals, not generated expected values. The narrowly scoped test-source lint allowance permits these independent oracles; production remains checked.

`LegacyTimelineText.java` is the coordinator-reviewed single compatibility display resource: suffixes such as REST are display strings, not enum wire values. This exception is not a whole-timeline lint exemption and adds no UI rule. Future localization must replace it through an l10n adapter; this gate does not claim localization complete.

### Known Behavioral Risk: G1_TIMELINE_004

`TrainingProgressCalculator.materializeProgressPodScreen` selects the screen with the most work segments, not the longest duration (strict greater-than comparison leaves the first screen on ties). The independent fixture has one 99-second segment on one screen, two 5-second segments on another, and two 8-second segments on a third. The helper selects 10 seconds, not 99 or 16.

This is characterization of a preserved legacy helper behavior, **not a correct-duration specification**. It must not be used to approve a subsequent real playback evaluator or its timing formula. `G1_TIMELINE_004` is explicitly marked `eligibleForPlaybackEvaluatorApproval: false` in both machine-readable maps/run evidence. The formula is unchanged in Gate 1. Resolving the business meaning and validating actual multi-screen playback requires separate ownership/approval.

`TimelinePlanner` is not called by the original Activity production playback path. Its six legacy tests and planner boundary tests establish helper parity only; they do not establish parity of the real Activity timeline. No session/runtime, production evaluator, NativePlaybackActivity, MQTT, bridge or diagnostics migration is claimed here.

`G1_MODEL_003` tests TvScheduleItem model normalization with FEAT-TV-SCHEDULE association. The frozen catalog has no exact matching legacy/main unit case; its related case lists are explicitly empty rather than inventing an ID. All other boundary associations are traceability only and do not mark linked main cases executed or complete.

## Handoff Boundary

Original baseline source hashes were rechecked against disk; all match. Source scans reject Android/Flutter imports, ServerConfig and old-checkout dependencies in main core sources. Define lint passed. Coordinator app lint does not analyze external pure-Java tv-core; standalone Java static analysis remains a separate possible task, not a falsely claimed lint result.

No testing manifest/catalog was regenerated or edited. Coordinator should run independent nativeverify using the 38-method map and final run evidence before approving Gate 1. All worker-launched Gradle commands completed with exit 0; no Gradle command session remains active. No new scope or next-layer implementation will begin without approval.
