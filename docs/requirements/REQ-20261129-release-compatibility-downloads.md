# API Compatibility And Simulator Downloads

## Status

Released / Awaiting UAT. The Course web simulator and JSON-compatible backend
have been deployed. The accepted backend runtime is `97df2ff`, verified at
2026-11-29 22:24:15 Asia/Shanghai. Earlier pre-cutover failures were recovered
without restoring or overwriting business data. See the
[release report](../architecture/backend-compat-release-20261129.md).
This is not a completed MySQL business-store cutover. The user's specific course
still needs production simulator acceptance; fixture decoding is not that proof.

## Requirement And Context

- Verify actual requests from Course, Coach Web/iOS, Admin, Ops, Android TV,
  Flutter TV, simulator and download page before releasing the backend.
- Investigate simulator media failures without treating HTTP route hits as full
  functional acceptance. Preserve old installed clients and existing credentials.
- Related: backend MySQL migration, browser sessions, simulator diagnostics and
  local-only TV media requirements.

## Impact Boundary

- Server: existing TV client headers remain supported; file responses advertise
  only bytes actually available and handle suffix ranges correctly.
- Simulator: preserve downloaded blob URLs, normalize media paths at the output
  boundary, reject partial downloads and cancel failed download batches cleanly.
- Deployment: bind final commit and artifact hashes; preserve existing Basic/MQTT
  identities in a protected server-only overlay; test backups and retain old runtime.
- No schema migration, course/package ownership changes, schedule edits, video
  replacement, broker QoS change or real venue control commands in acceptance probes.
- No new Android/iOS/Flutter release or installation implied by server tests.
- Legacy user list/insert aliases now require the existing superadmin guard;
  authenticated Admin success envelopes are retained. Anonymous account creation
  and account disclosure are intentionally no longer compatible behavior.

## Verified Findings

- Live requests carrying `X-Infini-Client: tv-android` received `INVALID_CLIENT`;
  the compatible server change is covered by contract tests.
- All 498 registered MP4 URLs passed live HEAD checks for length and video MIME.
  Six representative local/OSS range probes passed. This does not verify decoding
  or prove every full download succeeds.
- The old `sendFile` advertises an end beyond EOF for oversized ranges and treats
  suffix ranges incorrectly. Seven newly added unit assertions failed before the
  fix, then passed. These are confirmed defects, not proof of this user's incident.
- Exact simulator failure URL/device context remains requested. Do not mark its
  production incident resolved solely from unrelated fixes or HEAD probes.
- The entry point is confirmed as the Course web simulator. Local Chrome exercises
  complete downloads, lease refresh and actual video decoding: 4/4 scenarios pass,
  nine Blob-backed videos have advancing frames and match the complete MP4 digest.
- The security fixture demonstrated anonymous list/insert access before the guard
  fix; anonymous, non-admin and invalid-token rejection now passes, alongside the
  authorized Admin path. No production account mutation was used in these tests.

## Key Rules

```text
range = validateSingleRange(header, actualFileSize)
if invalid: return 416 with actual total size
else: stream only [start, min(requestedEnd, lastByte)] with matching length

download complete blob -> validate -> preserve blob URL -> local playback
first download failure -> abort remaining batch -> release created blob URLs

final reviewed commit -> clean rebuild/tests -> hash-bound artifact
preserve live credentials -> protected backup/restore proof -> maintenance
switch runtime -> authenticated HTTP/MQTT checks -> reopen Infini traffic
failure -> restore runtime/config, never overwrite newly accepted business data
```

## Acceptance

1. Happy: each client reads its authorized data; Course and Admin sessions remain
   separate in one browser; native TV requests do not receive browser-client errors.
2. Happy: a course with local and OSS videos finishes simulator downloads and
   plays from blob URLs; no `/api/blob:` request appears.
3. Bad: invalid/expired client identity stays rejected; valid TV headers do not
   bypass device authorization or grant browser administration rights.
4. Bad: oversized/suffix/invalid range responses have correct status, body bytes
   and Content-Length; truncated or partial downloads are not cached as complete.
5. Bad: one media failure or cancellation stops its batch and reports redacted
   diagnostics; retry does not retain obsolete blob URLs.
6. Release: API healthy, gateway MQTT actually connected, allow/deny authentication
   checked, existing accounts/media/APKs intact. Shared TMY routes remain unchanged.

## Evidence Limits

112/112 method/path hits are routing evidence only. API assertions, test totals,
coverage, CI outcome, production probes and device smoke must be reported separately.
Missing physical-device or visual acceptance is not a pass.

2026-11-29 local integration: Server 308/308, inventory replay 112/112,
MQTT 21/21, MySQL import/readback 1/1 and asset rehearsal 4/4 passed.
Simulator request/cache/proxy 12/12, server-side simulator contracts 17/17,
Chrome full download/playback scenarios 4/4 passed. ADB device inventory is empty;
no physical-device installation or control is claimed. Final commit hook and
hosted CI are additional gates, not implied by this local integration result.

Final local hook for `b07359e`: 15/15 suites, Server 311/311, Course 33/33,
Coach Web 25/25, Android business units 72/72, iOS 21/21. GitHub main CI run
`46269608890` passed, including the clean package rebuild. The simulator bundle
`index-kupUCA_E.js` was verified byte-for-byte over production HTTPS.

The first backend release retained maintenance after a pre-backup failure and an
old-worker drain timeout. No runtime pointers were changed; isolated old-runtime
startup preserved the latest JSON. Operators verified these conditions before
restoring the original services. Follow-up release guards validate the root-only
backup parent before downtime and probe maintenance with fresh TLS connections
before stopping writers. The generic original error does not prove which check
failed; parent mode 0755 was independently confirmed and is incompatible with
the required 0700. No claim of a completed backend deployment follows from CI.

A second pre-cutover attempt reported `PRODUCTION_HOST_DROPIN_TOPOLOGY`:
`systemctl show` omitted an empty `DropInPaths` property. The original runtime
was restored again, without a database restore. The adapter now requests `--all`,
tests services with no drop-ins, and performs the entire read-only unit/config
inspection before maintenance. Empty is supported; unsupported paths remain rejected.
