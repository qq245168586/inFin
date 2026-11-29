# Foundation Team Review

2026-11-19. Review and implementation ownership were split across protocol/generation, feature/test inventory, native extraction, visual inventory and coordinator integration. Workers did not edit each other's implementation paths. The coordinator made follow-up integration changes after ownership was handed back.

| Finding | Disposition |
| --- | --- |
| Native source had 72 tests but only 38 are immediately pure-JVM candidates | First 38 migrated and paired; 10 diagnostic and 24 adapter cases remain inventoried |
| Old `TimelinePlanner` is not the Activity playback evaluator | Explicit warning in source and documentation; no playback parity claim |
| Progress helper chooses most segments rather than longest screen duration | Characterized without changing the old formula; flagged for actual evaluator design |
| Literal lint incorrectly scanned new test oracles | Exact `native/tv-core/src/test/` exemption, with tests proving main/neighboring paths still blocked |
| Aggregate test counts could pass with missing required migration methods | Positive actual count, unique per-method results and all mapped legacy entry points are now required |
| One candidate method could be counted for two legacy IDs | Reject duplicate baseline/candidate entry-point mappings; regression test added |
| Broken inventory could abort without a final report | Real CLI fixture now verifies failed HTML/JSON report emission |
| Hook allowed untracked code, unstaged manifests or changed index during tests | Isolated Git tests added; pre/post snapshot checks and tree identity now enforced |
| Current CI incorrectly required not-yet-written Flutter tests | Explicit implemented foundation scope; full gate remains strict and must be adopted with later layers |
| Flutter scaffold ignored Gradle wrapper artifacts | Removed wrapper ignore entries; clean-checkout availability test added |
| Android lint treats the pure-Java core as external | Residual limitation documented; JVM compiler, unit, coverage and define checks are distinct evidence |
| Source visual inventory is not device rendering proof | 8 pages / 94 states recorded; device screenshots, focus, timing and performance remain unverified |

API integration note for the next gate: declared paths currently begin with `/`. A Retrofit annotation must not accidentally reset a configured `/infini/api/` base path. Generate an appropriate relative annotation declaration from the same define, or use another reviewed centralized binding, and prove the final path with MockWebServer. Do not copy a second route list into an adapter.

This review closes the foundation findings above, not the full application. The first native batch passed coordinator verification; runtime, real transport, playback host, bridge and Flutter pages are still pending. No deployment or device change occurred.
