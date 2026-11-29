# Backend Compatibility Release

## Accepted Runtime

- Accepted: 2026-11-29 22:24:15 Asia/Shanghai.
- Backend/MQTT commit: `97df2ff2adba366c2d04726dfa713ea934b8ef80`.
- Archive SHA-256: `327d5a5ffb37a036223935311a52ac2c3097fd114641bcd5f2e93a8ee999358c`.
- GitHub transport: SSH; repository `qq245168586/inFin`; main updated without force-push.
- [Branch verification](https://github.com/qq245168586/inFin/actions/runs/46271700628)
  and [main verification/package](https://github.com/qq245168586/inFin/actions/runs/46271857704) passed.
- Actual runtime directory: `/srv/infini-releases/20261129-97df2ff`.
  API PID 277316 and MQTT gateway PID 277335 were checked after activation.
- Simulator bundle: `index-kupUCA_E.js`, SHA-256
  `e1f9e96af685f68efa886f4b3ae5bf8ddd3c8a109128365875b425bfcd509c98`.

## Verification

The final local commit gate passed 15/15 suites. Server 311/311, MQTT 21/21,
Course 33/33, Coach Web 25/25, Android business units 72/72, iOS 21/21,
simulator units 12/12 and simulator server contracts 17/17 passed.
Flutter passed 20/20 checks; its application line coverage was 93.49%, while
paired migration units were 38/131. Android business-only line coverage was
40.05%. These are separate metrics, not complete feature acceptance.

Fresh method/path replay exercised 112/112 registered entries. MySQL import/readback
and asset shadow tests passed on isolated databases only. Chrome simulator tests
passed 4/4 scenarios with complete fixture downloads and actual advancing decoded
frames. No attached ADB device was available; no TV installation or venue playback
control was performed during release acceptance.

Production checks passed:

- API health, gateway health and actual MQTT connected state.
- Broker valid credentials accepted; wrong and empty credentials rejected.
- Gateway missing/wrong HTTP token rejected; valid token accepted without publishing.
- Existing Basic identity preserved; successful Basic authentication was **not**
  probed because no read-only successful endpoint exists.
- Native `tv-android` client header accepted; anonymous legacy user-list access denied.
- Course, Coach, Admin, Ops, download and simulator pages returned 200 over verified TLS.
- Shared TMY root retained its existing 302 behavior; its routes/services were not changed.
- Three local and three OSS-proxy MP4 range probes returned 206, exactly 32 bytes,
  Content-Range and MP4 signatures. OSS probes used the simulator's real fixed-host
  proxy, not local `/api/media/:filename`; the latter correctly returned 404 for
  the sampled OSS-only objects. Range checks do not prove complete video decoding.
- All 14 collection counts matched the backup. Courses, schedules, actions,
  course packages, templates, accounts and login sessions were also deeply equal.
- Maintenance was removed. Full protected backup and isolated restoration were verified.

## Recovery And Limits

Two earlier attempts failed before code cutover. Original services were restored
after confirming no runtime-pointer or business-data changes. Follow-up fixes added
private backup-parent preflight, fresh bounded HTTPS maintenance probes and systemd
`--all` handling for empty drop-in lists. Complete unit/config inspection now runs
before maintenance. No old database snapshot was copied over production data.

Private receipts and backups remain server-only under
`/var/lib/infini/deploy-backups/20261129-97df2ff` and its `-operator` sibling.
Do not publish their credentials or business data. Production still uses JSON;
full MySQL business repositories, transactions and database cutover are not released.

Manual UAT: open a real course in the Course web simulator, finish local/OSS video
downloads and verify playback; cancel/retry a failed download; confirm Course/Admin
sessions remain independent; verify a test-venue TV can refresh, preview and end.
Do not mark those manual or physical-device flows passed from API tests alone.
