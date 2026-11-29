# Authorized Live Acceptance

## Scope

Sony G8142, Android 9, independent debug package `com.infini.tv.flutter` 0.1.0.
User confirmed F45 means [test venue redacted], venue 1 / `venue-redacted`.
The test used existing schedule 278 / course 30 (BASELINE基础混合训练), without
editing its data. Old offline bindings were privately backed up and replaced
only within this venue, as authorized. No other online device was present.
Production server code, DB schema and original Android application were not changed.

Existing admin session use and old MQTT credential reuse were explicitly
authorized for this test. Credentials were never printed or stored in Git.
MQTT configuration went directly over stdin into the independent application's
private storage, with no transfer file. Reports/screenshots must not include
pairing QR codes or credentials. Raw captures remain in ignored local outputs.

## Screen Roles

Evidence directory: `outputs/live-acceptance/20261119/`.
All five backend bindings returned 200 and their role was observed in the app.

| Physical Screen | Observed Result | Evidence |
| --- | --- | --- |
| 1 | Four local videos, stations 1/2/12/11; each sampled video region changed | `screen1-preview-check.png`, `screen1-preview-b.png` |
| 2 | Landscape information/countdown page; local media map contains only logo | `screen2-preview.png` |
| 3 | Four local videos, stations 3/4/10/9; each sampled video region changed | `screen3-latest.png`, `screen3-moving.png` |
| 4 | Landscape information/countdown page; local media map contains only logo | `screen4-preview.png` |
| 5 | Four local videos, stations 5/6/8/7; all regions changed in final retest | `screen5-verified-a.png`, `screen5-verified-b.png` |

Physical 1/3 caches mapped 26 resources; 2/4 mapped one logo. This is per-role
media selection evidence, not an independent cold-download network trace: files
are shared in the private cache while rotating the same device. Cached media
total was approximately 22 MiB. No remote playback fallback was introduced.

Pixel checks use RGB maximum difference >12 in each 330x150 video-only region.
Screen 1 changed pixels: 4225 / 4088 / 6544 / 2805.
Screen 3: 3773 / 4822 / 2366 / 5780.
Screen 5 initial pair: 0 / 8438 / 5204 / 9023. A zero sample is not proof of
playback success or failure. Final retest after the local-preview fix:
2781 / 6817 / 5999 / 6732, establishing changes in all four video regions.
These samples establish frame changes, not FPS, hardware decode or endurance.

After rapid rebinding, an early local-preview tap sometimes did not open the
native view. Audit exposed idle current invalidating a pending native open and
an already-terminal session closing a later local preview. Application ownership
now captures intent/binding and the observed terminal baseline before opening.
Unchanged idle/terminal state preserves that local operation; fresh terminal,
remote playback, sync, rebind and Back still cancel it. C043..046 exercise these
boundaries; C047/C048 verify rejected/thrown native opens release ownership.
The expanded controller suite passed 51/51 after real C043/C044 failures.
Actual local preview remained open after the already-terminated remote session,
with moving video on the final installed APK (`screen5-verified-a/b.png`).
Do not count schedule screenshots as preview or accept taps while
media synchronization is still running.

## Defects And TDD

1. HTTP: `X-Infini-Client: tv-android` selects browser-session auth on this server,
   producing INVALID_CLIENT/400. The same bound-device heartbeat without that
   selector returns 200. Only the independent adapter omits it, preserving TV
   identity/pair headers. Actual Dio loopback JSON/header regression failed first,
   then passed. No server authorization bypass or schema change.
2. MQTT: explicitly select 3.1.1 rather than mqtt_client's 3.1 default. CONNECT
   protocol test failed before the change and passed afterward. This is a
   compatibility correction, not the demonstrated cause of HTTP 400.
3. Session: server session `bundleChecksum` identifies selected-schedule content,
   not daily bundle. Runtime had compared unlike hashes and stayed idle. C005
   with different hashes failed with `Timed out: authoritative preview`. The fix
   retains `CourseRecord.contentChecksum`, compares content to content, and loads
   missing/stale course data through the existing fenced request path. Unknown
   or mismatched content fails closed; no endless daily-refresh workaround.
4. Local preview: duplicate terminal current and an idle current arriving during
   native open must not cancel a newer local presentation. Ownership is retained
   from request through native acknowledgment, without weakening termination,
   rebinding or sync invalidation.

Controller/ports: 55/55 passed after the fix. Runtime: 59/59, line 100%, branch
97.30%, all file floors met. CHECKSUM-01..06 cover unknown hashes, all five roles,
per-course reload, stale loaded content, and terminal/rebind/sync/new-session races.
Original payload preserves content checksum across offline roundtrip; no migration.
The final Git hook reruns the complete suite and produces its own HTML report.

## Remote Control

Using normal authenticated server APIs, no local tap:

- PREVIEW returned 200; device opened the four-video preview.
  `remote-preview-fixed.png`.
- START returned 200/RUNNING; device entered READY FOR WARM UP, countdown 00:08,
  with the three warmup videos. `remote-running.png`.
- TERMINATE returned 200; native playback closed and the schedule returned.
  `remote-terminated.png`. Subsequent current-session check returned null.

This verifies real end-to-end convergence; it does not isolate MQTT delivery
latency from heartbeat reconciliation. Training was deliberately stopped early,
not run for the full course. Final binding must remain screen 1 with no active
test session; final backend check confirmed screen 1 with current null.
Repeated remote-preview cycles and simultaneous multi-device endurance remain
separate acceptance scenarios.

## Remaining Acceptance

One-to-one legacy coverage remains 38/131; this live run does not manufacture
additional paired-case completion. Exact visual/waterfall parity, target TV board
6/8/10-stream codec/FPS/thermal measurements, physical reboot and real update-feed
installation remain open. Windows/iOS native playback hosts are not implemented.

Binding caveat: a screen-5 assignment issued immediately during app restart was
later observed back at screen 1. Reissuing after startup stabilized at screen 5.
The old persisted-binding registration can race a remote assignment before MQTT
subscription is ready; do not claim startup-time assignment reliability from this
run. Binding after startup and all observed screen roles are recorded separately.
