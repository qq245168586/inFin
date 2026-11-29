# Android Delivery And Acceptance

Date: 2026-11-19. Independent Android application `com.infini.tv.flutter` 0.1.0,
branch `codex/flutter-tv-rebuild`. Normal entry is `lib/main.dart`, not a demo.

## Regressions Found And Fixed

- Late native preview acknowledgments, stale binding/current responses and
  terminated sessions cannot resurrect an old playback surface.
- Initial offline probing happens before requests; MQTT initial failures retry,
  and reconnect reconciles current plus checksum through the same runtime.
- Late package responses cannot overwrite a newer connection's list.
- Preview carries no advancing training duration; long courses satisfy native
  plan validation. Invalid or absent logo paths are null, never empty file paths.
- Preview freezes the clock but loops local video; paused training pauses media.
- Five-row geometry shares a fixed pixel budget and cannot require scrolling.
- Local cue paths follow the reference phase transitions; late anchors suppress
  already elapsed cues. Native does not implement course-loop policy.
- Identity is app-isolated, uppercase and diagnostic-schema compatible. Persisted
  identity is used consistently in body, headers, diagnostics and display.
- Connection edits preserve only same-endpoint routing/auth context; changing
  brokers does not forward an old password. HTTP credentials are not persisted.

## Automated Evidence

Full gate and coverage links: `../IMPLEMENTATION_STATUS.md`. Controller 42/42
passed after the final identity fix. APK identity, local paths, lifecycle,
native clock execution, grid fitting and opt-in boot are covered separately.
No UI coverage is mixed into the shared Dart business percentages.

## Device Evidence

Sony G8142 / Android 9, serial DEVICE-REDACTED. Synthetic H.264 baseline clip:
320x180, 15 fps, four seconds, 104625 bytes, SHA-256
`9ce5c4b9c6efac84db1ba062970f4faf8070f46081af128fcfbdf90d671d09ab`.

- Five-scenario smoke passed. Six/eight/ten-video grids, information display,
  pause/resume, stale revision rejection, close and Flutter return were checked.
- All ten playing regions changed across screenshots, sampled away from timer
  overlays. Changed pixels per 20400-pixel region:
  10679, 10647, 10834, 8742, 10860, 10036, 8770, 7071, 6452, 1888.
- Normal-controller device smoke passed: real runtime, compiler, cache and
  Pigeon; only HTTP/MQTT external services were injected fixtures. It is not
  counted as live-server acceptance.
- Normal APK installed separately. Reference Android source fingerprint unchanged.

## Live Venue

User confirmed F45 means [test venue redacted], venue 1 / `venue-redacted`.
The four pre-existing device bindings were offline since September. A private
backup was created before mutation. User permits clearing these obsolete
bindings and wants screens 1-5 tested, ending with the new device on screen 1.

Authenticated backend binding returned 200 for each screen 1-5. User-authorized
MQTT provisioning used stdin directly into device-private storage, with no
transfer file or credential output. Live media downloaded and native previews
were observed on all five screen roles; detailed evidence and remote-control
acceptance are recorded in `LIVE_ACCEPTANCE_20261119.md`.

## Live HTTP Compatibility Blocker

Real-connection evidence on 2026-11-19:

- MQTT connection was confirmed true through a read-only Dart VM observation.
  The application reported online true but remained unbound while HTTP failed.
  This confirms connection only, not command delivery or playback acceptance.
- A controlled heartbeat comparison identified the legacy selector header
  `X-Infini-Client: tv-android` as the cause: it selects server
  `browser-session-auth`, which returns `INVALID_CLIENT` / HTTP 400. The same
  heartbeat without that header returned HTTP 200.
- The earlier read-only body audit found no double JSON encoding or loss of
  `deviceId`/`screenNumber`. The controlled header result is the demonstrated
  cause of this failure; changing the body schema is not the prescribed fix.

Fixed only in the new Flutter adapter's `ApiIdentity.toHeaders()`. Device/pair
identity headers remain intact. The central definition retains the old header
for provenance with its usage restriction documented; no wire value, server
auth rule or old Android source changed. Real loopback HTTP tests assert both
JSON encoding and header omission. MQTT explicitly uses protocol 3.1.1.

## Live Session Checksum Fix

Remote preview exposed a second integration defect: server session
`bundleChecksum` is selected-schedule `contentChecksum`, not the daily bundle
hash. Runtime previously compared these different scopes and stayed idle.
Controller C005 with distinct hashes failed with a preview timeout before the
fix. CourseRecord now retains the content hash, runtime checks that hash before
playback, and missing/stale content takes the guarded per-schedule fetch path.
Offline revalidation retains the original content field; no DB migration.
Details and final test evidence are in the live acceptance report.

Local preview also captures its binding/intent and terminal baseline before
native open. Duplicate idle/terminal current no longer cancels the pending or
accepted local page; new remote control, terminal, sync and binding changes keep
priority. The new controller cases cover both pending and accepted paths.

## Limits

No target-board performance/endurance claim, Windows/iOS native host, release
signing/distribution or complete 131-case paired acceptance. Physical reboot,
actual installer completion and exact old/new waterfall animation remain manual
acceptance items. No credentials or production response bodies belong in Git.
