# PostgreSQL Production Release

## Release

- Runtime commit: `3ade819dd3723c56ab3c1427cf91958f8b78a748` on `codex/backend-mysql-integration` (historical branch name, PostgreSQL implementation).
- Public admission opened: 2026-12-09 17:06:30 Asia/Shanghai. HTTPS acceptance completed: 17:07:56.
- Archive SHA-256: `a6f51bd5c6f31c3a2db11e21a97ec6de639c72f61b50f97b77851445de438ad2`; 1,063 manifest files, 140 compiled modules. The final commit artifact matches the accepted candidate file hashes.
- Scope: server, five independent PostgreSQL databases, compatibility gateway, single MQTT publisher, migration/deployment tools, tests and documentation. No client source or client package update is required for this database cutover.
- Seven owner/aggregation processes, gateway and publisher run the final artifact. Old JSON API and old MQTT publisher are stopped and disabled. Other applications on the shared host were not changed.

## Authority And Data

All production business API reads/writes use PostgreSQL 17.9. The five databases belong to platform, course, coach, device and asset; each runtime role has scoped DML permissions, not DDL or cross-database ownership. TV API and Ops aggregate through service interfaces. Media bytes remain files/OSS, not SQL blobs.

The original JSON, original resource directories and frozen backup are preservation evidence only. No fallback reads, dual writes or automatic JSON rollback are permitted. The durable cutover record has `everOpened=true`, `jsonRollbackForbidden=true`, `initialOpenPending=false`, and `publicAdmission=open`.

| Preserved live records | Count |
| --- | ---: |
| Courses / schedules | 47 / 168 |
| Actions / templates | 411 / 36 |
| Users / venues / screen records | 11 / 3 / 17 |
| Media / app packages | 533 / 52 |
| Imported auth sessions / playback history | 5 / 745 |

Only the approved 65 invalid historical schedules and 186 obsolete playback records were excluded from SQL. Different-video same-name actions retain their original IDs; same-video duplicate candidates also remain separate. The five imported login sessions had already expired before migration; expiry was not extended.

All 14 source collections passed full-field readback. Five cutover dumps were restored into five separate verification databases; 78 tables matched counts and sorted row digests. A later set of five dumps was also retained after private-gateway acceptance; do not confuse their creation with the separately proven restore. The original and frozen copy both matched 28,237 file hashes and 982 symbolic-link targets after controlled testing. Private source data, credentials and detailed receipts are not committed to Git.

## Verification

| Layer | Actual result |
| --- | --- |
| Mandatory local commit gate | 17/17 suites passed; server 956/956, strict PostgreSQL 645/645 |
| Compiled independent-service E2E | Seven owners, gateway, five real PG databases, authenticated broker and sole publisher; CRUD, playback, lifecycle, failure/restart, permissions and cleanup assertions passed |
| Registered client contracts | Nine clients; successful combined method/path inventory 112/112; not exhaustive branch or UI coverage |
| Low-pool concurrency regression | Pool size 2, three venues, five rounds of three concurrent reads: 15 successful responses |
| Production private gateway | 262 checks passed, including isolated SQL-to-MQTT control |
| Production public HTTPS | 262 checks passed; temporary account and unbound test venue removed |
| Broker fencing | 14 real allow/deny checks over WSS and loopback WS |
| Boot guard | Installed merged units parsed without warnings; Linux isolated native tests 5/5; no real host reboot performed |

Required hosted CI also passed for the runtime commit:

- [PostgreSQL CI](https://github.com/qq245168586/inFin/actions/runs/48266133978)
- [Backend verification](https://github.com/qq245168586/inFin/actions/runs/48266134033) (workflow display name retains the historical MySQL wording).

Production HTTPS checks exercised four browser clients' secure cookies, refresh, logout and client isolation; legacy App login; package-scoped course/action/template/week APIs; Android and Flutter TV request headers and bundles; Ops; 181 local media HEAD sizes; video Range 206; and package download metadata. The real MQTT check used a newly created venue with no devices, observed the matching command at QoS 0 / retain=false, and deleted its fixtures. It did not send playback commands to existing venues. After cleanup, publication claims were settled, with no pending or unknown outcomes.

Server-private evidence: `live-acceptance-public-https-1796807276789.json`, `original-verification-after-controls.json`, `restore-verification.json`, and the final runtime installation receipt under the protected cutover work directory. Keep these files and SQL recovery credentials private.

## Operational Boundaries

- Existing HTTPS routes and client contracts remain unchanged. No public PostgreSQL listener was added.
- The boot guard deliberately closes API admission after a host reboot; HTTP services start against PostgreSQL, but the publisher stays manual. Verify SQL/owner readiness, broker fencing and unsettled claims, start the authorized publisher, then reopen admission. See [boot procedure](../../tools/migration/postgres-boot-guard.md). This is not unattended failover.
- If verification fails after SQL writes, close admission and preserve SQL state. Never start the old JSON writer to recover service.
- Physical TV rendering/playback, actual App/Web UI interaction, full reboot and peak-load capacity were not tested in this release. HTTP contracts and broker observation do not prove device delivery or all UI behavior.
- Resource observations are snapshots, not capacity guarantees. The real two-connection-per-owner setting is unchanged; bounded acquisition queues handle normal concurrent requests and still reject overload by deadline.

## Manual Acceptance

1. Log in separately to Course, Admin and Coach in one browser; refresh one page and confirm the other client sessions remain valid.
2. In the test package, save a course, schedule/copy it into an allowed week and reload. Confirm other packages remain isolated.
3. At the test venue, preview, start and terminate using Coach; check every participating physical screen, including its mapping and local video playback.
4. Open the course simulator, exercise a video download and a media seek; inspect actual UI errors, not only API status.
5. Verify an unauthorized cross-package request is rejected and a dependency outage is reported as unavailable, not a logout. Do not deliberately stop production dependencies outside an approved test window.
