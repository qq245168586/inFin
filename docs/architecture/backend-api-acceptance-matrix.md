# Backend API Acceptance Matrix

Date: 2026-11-29. Repository baseline: `87ef9a69e378de3689502fb5cc08a80a3aba6e1e`, plus the main thread's uncommitted Range and legacy superadmin-guard fixes. This is a local fixture acceptance record, NOT production approval or a MySQL migration acceptance.

## Scope and Counting

The 112 entries below correspond one-for-one, in order, to `apps/server/tests/contracts/gateway-routes.txt`. A method/path hit, or a 403/404-only test, is not a successful workflow. PASS means the listed request/response and indicated state/MQTT assertions passed in the isolated fixture; it does not imply exhaustive authorization, load, transport or device testing.

Client counts are unique inventory method/path entries assigned to that client, including returned binary URLs. Shared routes count once per client, so client counts must not be summed to 112. Retained adapters are identified below. Gateway-only compatibility routes are separate from active client requests. GET and HEAD are separate inventory entries; HEAD is a gateway protocol supplement unless explicitly listed in client source.

| Client | Local completed / assigned | Remaining boundary |
| --- | --- | --- |
| Course Web (C) | 26/26 | Includes retained profile and copy-last-week adapters. Synthetic media/cache only; no real ffmpeg or browser playback approval. |
| Coach Web (W) | 23/23 | Includes video preview URL. Real browser playback and TV command execution remain release checks. |
| Coach iOS (I) | 17/17 | Actual coach-web cookie profile and bodyless refresh/logout; no simulator/device AVPlayer execution in this run. |
| Admin Web (A) | 35/35 | Includes retained profile adapter. Legacy venue-scoped create is counted under G, not current Admin UI. |
| Android TV (T) | 10/10 | Eight named API requests plus MP4/APK GET. Existing tv-android header retained; not deployed by this task. |
| Flutter TV (F) | 10/10 | Eight named API requests plus MP4/APK GET. Not a Flutter build/signing/device acceptance. |
| Ops Web (O) | 7/7 | Includes successful SSE frames/disconnect, not just an unauthorized stream request. |
| Download Web (D) | 2/2 | Public catalog and returned APK GET; synthetic APK bytes, not installation/signature acceptance. |
| Gateway/retained compatibility (G) | 31/31 | Includes old Basic aliases, HEAD supplements and broker auth also counted under M. |
| MQTT broker HTTP auth (M) | 1/1 | Installed middleware allow/deny tested with explicit fixture credentials. |
| Web simulator (S) | 0/6 accepted by this task | Delegated to simagent. Shared routes passing for other clients do not certify simulator behavior. |

Inventory-level local workflow evidence: 111/112 entries; simulator diagnostic ingress is delegated. This is not a claim that all clients are production-ready: simulator's six-client-route acceptance and real deployment/resource checks belong to their owners.

## Latest Local Evidence

- Original selected client/gateway suites: 96 tests.
- New `api-acceptance-additional.test.ts`: 24 tests, including Basic GET refresh, original-ID persistence, populated collection/detail reads, full session detail/end side effects, screen reassignment, four-way cookie isolation, cached Course thumbnail, and real HTTP binary boundaries.
- New `api-acceptance-security.test.ts`: 12 tests: four anonymous gates plus eight Coach/non-superadmin and invalid-Bearer gates across both list/insert aliases.
- Latest combined result: **13 files, 132/132 tests passed, exit 0** after the main-thread fixes. This includes 24/24 new success-flow tests and 12/12 new security tests. No skipped or expected-failure test is used to hide the original defects.
- Final local JSON report: `/private/tmp/infini-api-acceptance-final.V0Mv7K/results.json`. The fresh trace in that directory has 110 inventory entries with a 2xx response. Adding the separately asserted successful SSE stream gives 111/112 workflow entries; simulator diagnostics remain delegated. The document's 112 method/path rows were compared exactly with the inventory and client counts recalculated.
- Separate MQTT gateway run: `node --test tests/mqtt-contract.test.mjs`, 21/21 passed. Twelve control types, QoS0 versus QoS1, retain=false, scope, PUBACK, bad credential/no-publish, refusal/no-event and history were asserted using a local fake broker, not the production broker.
- The old replay logger records status/path on response finish, not business success. An aborted successful SSE stream does not finish and therefore is not represented as a successful trace line. OPS-07 verifies ready/event frames and unsubscribe directly.

The fixture helper sets generated explicit passwords and Basic configuration, blank seed-password overrides, a private temporary data root, and the existing fake HTTP MQTT publisher. No real storage, production service, remote broker or production credentials were read. Each fixture is removed on close.

## Defects Found and Main-Thread Fix Boundaries

1. **Anonymous privilege escalation, originally reproduced (P0).** `src/interfaces/http/compat-request-handler.ts:2412` accepted both insert aliases without a superadmin check; `src/data/json-store/admin-store.ts:354` accepted the requested role. A synthetic anonymous account could log in as Admin and read protected users. The main thread added `requireSuperAdmin` to both aliases. The negative tests remain ordinary release gates, not expected-failure tests.
2. **Anonymous plaintext credential disclosure, originally reproduced (P0).** List aliases at `compat-request-handler.ts:2407` called `listUsers`; `admin-store.ts:312` used `publicUserInfo`, whose `core.ts:1334` includes a password for non-superadmin records. The main thread guarded both list aliases. This closes the tested anonymous/non-admin paths; it does NOT prove password fields were removed from every privileged DTO or storage location. Existing authorized compatibility envelopes are retained. Broader serializer/storage hardening is not claimed by this task.
3. **Real HTTP Range boundaries, originally reproduced (P1).** Before the main-thread fix, a 35-byte synthetic MP4 with `bytes=-4` returned bytes 0-4; `bytes=0-999999` declared Content-Length 1000000 and an end beyond EOF, so the body did not complete normally. The main thread fixed `src/utils/http.ts`. The new real HTTP tests now assert GET/HEAD on no range, explicit 0-1, open 5-, suffix -4, oversized 0-999999, and unsatisfiable 999999-. Reads have a two-second abort bound. These tests cover Android cache, Flutter cache, iOS AVPlayer-style and browser-video headers.
4. **Existing Android header.** The user confirmed old production TV reads returned INVALID_CLIENT. Baseline `87ef9a6` adds the narrow native-header allowlist; existing Android contracts use `X-Infini-Client: tv-android`, while protected console routes/method mismatch remain denied. This task did not publish that fix.
5. **External evidence boundary.** The main thread reports 498 registered production MP4 HEAD probes passed. This task did not repeat or independently verify those probes. HEAD existence/metadata is not proof of valid Range boundaries, full byte integrity, playback, CDN/OSS redirects or proxy behavior.

Business fixes and updates to pre-existing unsafe gateway test expectations belong to the main thread. This task writes only its three new contract files and this document; no commits or deployment.

## Wire Profiles and Source Evidence

Paths below are relative to this public repository. Production URL prefixes are resolved by client runtime/proxy; these fixtures exercise backend paths directly.

- **B(client)**: same-origin browser request; `Origin`, `X-Infini-Client`, client-named HttpOnly cookie, `X-Infini-Session`; shared transport strips legacy Authorization and uses same-origin credentials. Login sends username/password; refresh/logout send empty JSON or the actual iOS bodyless shape. Four browser clients reject each other's original and renamed cookies; logout leaves other clients' sessions valid. Sources: `packages/shared/src/browser-session.ts`, each web app's browserSession/AuthProvider.
- **P**: Course package selection via `X-Course-Package-Id` and/or `coursePackageId` query/body; test both PACKAGE_ONLY and GLOBAL ownership behavior. Sources: `apps/course-web/src/services/api/{auth,meta,courses,schedules,coursePackageContext}.ts`, `src/services/uploadBinary.ts`, `src/services/actionThumbnails.ts`, action/template/course viewmodels. Unmounted copied Admin pages are not counted as Course APIs.
- **W**: `apps/coach-web/src/services/{consoleService,screensService,metaService}.ts` and `src/components/console/PreviewPanel.tsx`. JSON uses B(coach-web); returned video URLs are ordinary media-element requests, not browser API calls carrying custom headers.
- **I**: `apps/coach-ios/Packages/CoachKit/Sources/CoachKit/Networking/APIClient.swift` and `Services/CoachService.swift`. Uses B(coach-web), native URLSession cookies, UUID command IDs, numeric package IDs; AVPlayer-style media requests are anonymous range requests. Thumbnail uses authenticated JPEG bytes.
- **A**: `apps/admin-web/src/pages/venues/api.ts`, `src/AccountsPage.tsx`, `src/pages/appVersions/AppVersionsPage.tsx`, retained `src/services/api/auth.ts`. Current venue account workflow creates an account then binds it; legacy POST venue/users remains separately tested under G.
- **T**: `apps/tv-android/app/src/main/java/com/infini/tv/repository/{ApiClient,TvScriptRepositoryCoreApi,TvScriptRepositoryAppPackages,DiagnosticUploadClient,MediaDownloadRequestHeaders}.java`. JSON/diagnostic requests keep X-Infini-Client=tv-android and app version. Media cache requests use intent/cache, device, screen, checksum and app-version headers without injecting the JSON client selector.
- **F**: `apps/infini-tv-flutter/packages/tv_infrastructure/lib/src/api_gateway.dart`, `lib/application/runtime_ports.dart`, `contracts/tv_define.yaml`. Identity includes device/screen/namespace/pair-token/app-version and optional Authorization; no invented X-Infini-Client. Diagnostics include X-Infini-Log-Id and application/x-ndjson; both UUID and durable SHA-256 IDs are covered.
- **O**: `apps/ops-web/src/OpsWebApp.tsx`; exact filter serialization recorded per row. EventSource uses cookie plus browserClient=ops-web query, with no credential token in the URL or custom headers.
- **D**: `apps/download-web/main.js`; anonymous platform=tv plus cache-busting query, latest-first catalog, returned downloadPath or encoded filename fallback.
- **G / legacy Basic**: explicit configured synthetic `INFINI_COMPAT_BASIC_AUTH`, never a guessed embedded secret. Two login aliases, GET query and POST JSON refresh variants, then Bearer profile read. Missing/redacted/wrong Basic fails closed. Installed old-client secret configuration remains an operator deployment responsibility.
- **S (delegated)**: current `apps/websimulator/src/{browserSession,api,diagnostics,playback,runtime}.ts` has shared Course identity, meta, returned media URL and simulator diagnostics. simagent owns its evolving implementation/tests; this task does not run or alter those files.

## Evidence Key

All HTTP evidence files are under `apps/server/tests/contracts/`.

| Key | File |
| --- | --- |
| CT | course-web.test.ts |
| WT | coach-web.test.ts |
| I | coach-ios.test.ts |
| A | admin-web.test.ts |
| T | android-tv.test.ts |
| F | flutter-tv.test.ts |
| O | ops-web.test.ts |
| D | download-web.test.ts |
| G | gateway-ingress.test.ts |
| L | gateway-legacy.test.ts |
| B | legacy-basic-config.test.ts |
| N | api-acceptance-additional.test.ts |
| SEC | api-acceptance-security.test.ts |

## Complete Inventory

Request cells abbreviate the profiles above; response cells include state or publish assertions where present. A PASS row shared with S is evidence for the non-S clients only.

| ID | Method and path | Clients | Actual request shape | Response / side effects asserted | Evidence | Local result |
| --- | --- | --- | --- | --- | --- | --- |
| 1 | `POST /api/mqtt/auth` | M,G | password, username, clientid; broker JSON | 200 allow/deny, is_superuser=false; no HTTP fallback on auth route | G:GW-MQTT-01 | PASS |
| 2 | `POST /api/browser-auth/:client/login` | C,W,I,A,O,S | B login: username/password | Session DTO; named HttpOnly cookie; no password | CT,WT,I,A,O,N:AC-COOKIE | PASS |
| 3 | `POST /api/browser-auth/:client/refresh` | C,W,I,A,O,S | B cookie; iOS bodyless, browser {} | same public ID; revoked cookie rejected | CT,WT,I,A,O,N:AC-COOKIE | PASS |
| 4 | `POST /api/browser-auth/:client/logout` | C,W,I,A,O,S | B cookie; iOS bodyless, browser {} | ok; only this client session revoked | CT,WT,I,A,O,N:AC-COOKIE | PASS |
| 5 | `OPTIONS *` | G | preflight /api/health | 204, empty body | G:GW-HEALTH-01 | PASS |
| 6 | `POST /api/websimulator/diagnostics` | S | simulator browser identity; diagnostic JSON | Owned by simagent; not accepted by this run | DELEGATED | DELEGATED |
| 7 | `POST /api/tv/diagnostics` | T,F | T/F identity; NDJSON; durable SHA-256 or UUID event ID | ack same ID; exact replay acknowledged; persisted diagnostic record | T,F:DIAGNOSTICS | PASS |
| 8 | `GET /api/health` | G | anonymous | ok, service, parseable timestamp | G:GW-HEALTH-01 | PASS |
| 9 | `GET /api/ops/overview` | O | B; date, namespace, deviceId, topic, type | filtered counts | O:OPS-04 | PASS |
| 10 | `GET /api/ops/mqtt/events` | O | B; date, namespace, deviceId, topic, type, limit | newest matching items, bounded count | O:OPS-05 | PASS |
| 11 | `GET /api/ops/tv-diagnostics` | O | B; source, namespace, deviceId, date, screenNumber, type, code, limit | matching rows/category counts | O:OPS-06 | PASS |
| 12 | `GET /api/ops/mqtt/stream` | O | cookie; browserClient=ops-web, namespace/device/topic/type; native EventSource, no custom headers | ready then filtered event frame; disconnect unsubscribes | O:OPS-07 | PASS |
| 13 | `GET /api/meta` | C,W,A,S | B/P; coursePackageId, includeActions/Schedules/Templates, courseId, courseDetail | plain DTO, summaries vs selected full script, package ownership | CT,WT,A,N:AC-COOKIE | PASS |
| 14 | `GET /api/editor/bootstrap` | G | same include flags as meta | identical requested DTO, stable IDs | G:GW-BOOTSTRAP-01 | PASS |
| 15 | `GET /api/admin/venues` | A | B | venue collection includes created/renamed, excludes deleted | A:AW-02 | PASS |
| 16 | `GET /api/admin/course-packages` | A | B | package catalog includes created row/count | A:AW-04 | PASS |
| 17 | `POST /api/admin/course-packages` | A | B; name, description | 201; persisted package ID | A:AW-04 | PASS |
| 18 | `PATCH /api/admin/course-packages/:value` | A | B; name, description | stable ID, edited fields on reload | A:AW-04 | PASS |
| 19 | `DELETE /api/admin/course-packages/:value` | A | B; unbound package ID | ok; collection excludes deleted package | A:AW-04 | PASS |
| 20 | `POST /api/admin/venues` | A | B; name | 201 id/accountNamespace | A:AW-02 | PASS |
| 21 | `GET /api/admin/venues/:value/course-packages` | A | B; venue ID | items + activeCoursePackageId | A:AW-04 | PASS |
| 22 | `GET /api/coach/course-packages` | W,I | B; bound venue | package IDs + active ID | WT:CW-PACKAGE,I:IOS-PACKAGES | PASS |
| 23 | `POST /api/admin/venues/:value/course-packages` | A | B; coursePackageId | membership appears in reload | A:AW-04 | PASS |
| 24 | `POST /api/coach/active-course-package` | W,I | B; numeric coursePackageId, commandId | active ID reload; daily checksum changes; scoped refresh_checksum MQTT | WT:CW-PACKAGE,I:IOS-PACKAGES | PASS |
| 25 | `POST /api/admin/venues/:value/active-course-package` | A | B; coursePackageId | active ID persists | A:AW-04 | PASS |
| 26 | `DELETE /api/admin/venues/:value/course-packages/:value2` | A | B; non-active bound package | membership removed, remaining active retained | A:AW-04 | PASS |
| 27 | `PATCH /api/admin/venues/:value` | A | B; name | updated venue on reload | A:AW-02 | PASS |
| 28 | `DELETE /api/admin/venues/:value` | A | B; fixture venue ID | 204; list excludes venue | A:AW-02 | PASS |
| 29 | `GET /api/admin/venues/:value/users` | A | B; venue ID | bound account present | A:AW-03,N:AC-ADMIN | PASS |
| 30 | `POST /api/admin/venues/:value/users` | G | B admin; username/password/nickname | 201; venue account persisted; Coach login/packages succeed | N:AC-ADMIN | PASS |
| 31 | `GET /api/admin/venues/:value/screens` | A | B; venue ID | assigned device present, removed after unbind | A:AW-05 | PASS |
| 32 | `GET /api/admin/tv-devices` | A | B; venueId, online=1 (and combinations) | filtered devices, online/binding state | A:AW-05 | PASS |
| 33 | `POST /api/admin/tv-devices/unbind` | A | B; deviceId, accountNamespace | UNBOUND persists; scoped unbind_screen MQTT | A:AW-05 | PASS |
| 34 | `POST /api/admin/tv-devices/bind` | A | B; deviceId, venueId, screenNumber | slot persists; scoped assign_screen MQTT | A:AW-05 | PASS |
| 35 | `GET /api/admin/users` | A | B; unbound=1, role=venue/editor, q | matching account and changed membership/package permissions | A:AW-03 | PASS |
| 36 | `POST /api/admin/users` | A | B; username/password, role, coursePackageIds | 201; created venue/editor user; lookup succeeds | A:AW-03 | PASS |
| 37 | `POST /api/admin/venues/:value/bind-user` | A | B; userId | venueId set; unbound search excludes user | A:AW-03 | PASS |
| 38 | `POST /api/admin/users/:value/unbind` | A | B; user ID | venueId empty; unbound search includes user | A:AW-03 | PASS |
| 39 | `PUT /api/admin/users/:value/course-packages` | A | B; coursePackageIds | IDs persist in user listing | A:AW-03 | PASS |
| 40 | `PATCH /api/admin/users/:value` | A | B; password | same ID; login with changed password succeeds | A:AW-03 | PASS |
| 41 | `GET /api/tv/daily-bundle` | W,I,T,F | B or T/F; date, timeZone, namespace/device/screen | selected package, schedule IDs, scripts, deduplicated media, checksum | WT,I,T,F | PASS |
| 42 | `GET /api/tv/daily-checksum` | T,F | T/F; same daily scope | same checksum as daily bundle | T,F | PASS |
| 43 | `GET /api/tv/schedule-bundle` | T,F | T/F; scheduleId + device/screen/namespace | matching script/hash/media versus daily row | T,F | PASS |
| 44 | `GET /api/tv/screens` | W,I,A | B; inferred venue | numbered online screens + playback fields | WT:CW-SCREENS,I:IOS-SCREENS,A:AW-06 | PASS |
| 45 | `GET /api/tv/playback-sessions/current` | W,I,T,F | B or T/F; venueId/accountNamespace or deviceId/screenNumber | session/data agree; correct scope; null when none; serverNowMs | WT,I,T,F | PASS |
| 46 | `POST /api/tv/course-plan/show` | W,I | B; scope, commandId, scheduleId/courseId/courseName, playbackSessionId | ok + distinct show_course_plan MQTT | WT:CW-CONTROL,I:IOS-PLAN | PASS |
| 47 | `POST /api/tv/playback-sessions/preview` | W,I | B; scope, scheduleId/courseId, commandId, scheduledStartAtMs | PREVIEW; matching control/session MQTT | WT:CW-PLAY,I:IOS-PLAY | PASS |
| 48 | `POST /api/tv/playback-sessions/start-from-schedule` | W,I | B; scope, schedule/course ID, commandId, start delay/time | RUNNING without preview; idempotent UUID; one publish on retry | WT:CW-START,I:IOS-START,N:AC-PLAY | PASS |
| 49 | `GET /api/tv/playback-sessions/:sessionId` | G | B coach; venueId/accountNamespace | original session ID/schedule/state | N:AC-PLAY | PASS |
| 50 | `POST /api/tv/playback-sessions/:sessionId/start` | W,I | B; scope, commandId, start timing | PREVIEW -> RUNNING; matching MQTT | WT:CW-PLAY,I:IOS-PLAY | PASS |
| 51 | `POST /api/tv/playback-sessions/:sessionId/pause` | W,I | B; scope, commandId | PAUSED + elapsed time; matching MQTT | WT:CW-PLAY,I:IOS-PLAY | PASS |
| 52 | `POST /api/tv/playback-sessions/:sessionId/resume` | W,I | B; scope, commandId | RUNNING + clock; matching MQTT | WT:CW-PLAY,I:IOS-PLAY | PASS |
| 53 | `POST /api/tv/playback-sessions/:sessionId/end` | G | B coach; scope, commandId | ENDED persisted; terminate_course QoS0 + session_updated QoS1; current null | N:AC-PLAY | PASS |
| 54 | `POST /api/tv/playback-sessions/:sessionId/terminate` | W,I | B; scope, commandId | ENDED/current null; matching MQTT; retry idempotence | WT:CW-PLAY,I:IOS-PLAY | PASS |
| 55 | `POST /api/tv/screens/bind` | T,F | T/F; deviceId, screenNumber, namespace, pairToken | registration DTO; numbered slot | T,F | PASS |
| 56 | `POST /api/tv/screens/heartbeat` | T,F | T/F; identity, playback/session/cache/version fields | presence persists; stale session/mode reconciliation; unbound slot0 | T,F | PASS |
| 57 | `POST /api/tv/screens/pair-bind` | W | B; pairToken, screenNumber | bound device/namespace; assign_screen MQTT | WT:CW-SCREENS | PASS |
| 58 | `POST /api/tv/screens/unbind` | W | B; deviceId | device removed from venue; unbind_screen MQTT | WT:CW-SCREENS | PASS |
| 59 | `POST /api/tv/screens/reassign` | G | B coach; deviceId, screenNumber | single device moves slot; assign_screen MQTT correct namespace | N:AC-SCREEN | PASS |
| 60 | `POST /api/tv/screens/clear-cache` | W | B; deviceId | clear_cache MQTT scoped to target | WT:CW-SCREENS | PASS |
| 61 | `POST /api/tv/screens/install-package` | W,A | B; deviceId, packageId | selected package DTO + install_app_update MQTT URL/checksum | WT:CW-SCREENS,A:AW-06 | PASS |
| 62 | `POST /api/admin/tv-control` | A | B; accountNamespace, payload(type/install metadata) | echo command; exact target/version/download MQTT | A:AW-06 | PASS |
| 63 | `POST /api/tv/control` | W | B; accountNamespace, payload(type=refresh_checksum) | ok; correct namespace/control message | WT:CW-CONTROL | PASS |
| 64 | `GET /api/app-packages` | W,A,T,F,D | B/T/F/anonymous; platform=tv, _ cache-buster, or all | latest-first legacy DTO, platform filter, checksum/download URL | WT,A,T,F,D | PASS |
| 65 | `POST /api/app-packages/scan` | A | B; no body | fixture APK discovery, same catalog IDs | A:AW-06 | PASS |
| 66 | `POST /api/app-packages/upload` | A | B; raw APK; platform/version/label/notes/filename query | 201; size/checksum; catalog and downloaded bytes match | A:AW-06 | PASS |
| 67 | `GET /api/app-packages/files/:value` | A,T,F,D | binary returned URL; optional Range | exact advertised APK bytes; partial ranges; traversal/symlink rejected | A,T,F,D | PASS |
| 68 | `HEAD /api/app-packages/files/:value` | G | binary returned URL; optional Range | same length/type/range as GET; no body | D:DW-03,DW-SECURITY | PASS |
| 69 | `POST /app/login` | G | configured Basic; username/password/client=editor-web | Bearer DTO; explicit synthetic credentials only | B,N:AC-LEGACY | PASS |
| 70 | `POST /api/app/login` | G | configured Basic; username/password/client=editor-web | same alias behavior | B,N:AC-LEGACY | PASS |
| 71 | `GET /app/refresh` | G | configured Basic; refresh_token query | new access/refresh token; bearer profile works | N:AC-LEGACY | PASS |
| 72 | `GET /api/app/refresh` | G | configured Basic; refresh_token query | same alias behavior | N:AC-LEGACY | PASS |
| 73 | `POST /app/refresh` | G | configured Basic; refresh_token/client JSON | access token succeeds; absent/redacted Basic fails closed | B | PASS |
| 74 | `POST /api/app/refresh` | G | configured Basic; refresh_token/client JSON | same alias behavior | B | PASS |
| 75 | `GET /user/info` | G | Bearer from legacy refresh | same original ID/username/venue | N:AC-LEGACY | PASS |
| 76 | `GET /api/user/info` | C,A | B (retained profile adapter); legacy Bearer also tested | same account ID; cookie profile resolves | CT,N:AC-COOKIE,AC-LEGACY | PASS |
| 77 | `GET /user/list` | G | authorized compatibility read plus anonymous negative gate | Admin keeps original success envelope; anonymous/Coach/wrong Bearer403; no account data on denial | SEC,N:AC-LEGACY | PASS |
| 78 | `GET /api/user/list` | G | same alias | Admin keeps original success envelope; anonymous/Coach/wrong Bearer403; no account data on denial | SEC,N:AC-LEGACY | PASS |
| 79 | `POST /user/insert` | G | authorized compatibility write; anonymous role=superadmin probe | Admin persists original ID; anonymous/Coach/wrong Bearer403; denied requests leave users unchanged | SEC,N:AC-LEGACY | PASS |
| 80 | `POST /api/user/insert` | G | same alias | Admin persists original ID; anonymous/Coach/wrong Bearer403; denied requests leave users unchanged | SEC,N:AC-LEGACY | PASS |
| 81 | `GET /api/action-types` | G | B/P; coursePackageId | populated stable IDs | L,N:AC-COLLECTIONS | PASS |
| 82 | `POST /api/action-types` | C | B/P; name, coursePackageIds | 201 ID/name; duplicate returns same ID | CT:CW-TYPE | PASS |
| 83 | `GET /api/lesson-types` | G | B/P; coursePackageId | populated stable IDs | L,N:AC-COLLECTIONS | PASS |
| 84 | `POST /api/lesson-types` | C | B/P; name, coursePackageIds | 201 ID/name; blank name400 | CT:CW-TYPE | PASS |
| 85 | `POST /api/upload/video` | C | B/P; raw binary, filename query, Content-Type video/mp4 | 201 metadata/checksum; file readable | CT:CW-MEDIA,N:AC-MEDIA | PASS |
| 86 | `POST /api/upload/image` | C | B/P; raw binary, encoded filename, Content-Type image/png | 201 metadata/checksum; file readable | CT:CW-MEDIA | PASS |
| 87 | `GET /api/media/:value` | C,W,I,T,F,S | returned URL; actual binary header profiles; Range | Exact ordinary/explicit/open/suffix/oversized bytes; out-of-bounds416; bounded read completes | N:AC-MEDIA,I:IOS-MEDIA,CT,T,F | PASS |
| 88 | `HEAD /api/media/:value` | G | same binary header profiles; Range | Same GET metadata for all ranges; no body; out-of-bounds416 | N:AC-MEDIA,I:gateway HEAD | PASS |
| 89 | `GET /api/actions/:id/thumbnail` | C,I | B; Accept image/jpeg | cached JPEG exact bytes; absent thumbnail404; no ffmpeg acceptance | N:AC-THUMBNAIL,I:IOS-MEDIA | PASS |
| 90 | `HEAD /api/actions/:id/thumbnail` | G | B; Accept image/jpeg | GET metadata, empty body | N:AC-THUMBNAIL,I:gateway HEAD | PASS |
| 91 | `GET /api/actions` | G | B/P; coursePackageId | populated actions; multi-package IDs preserved | N:AC-COURSE | PASS |
| 92 | `POST /api/actions` | C | B/P; name/description/typeIds/courseTags/coursePackageIds/media | 201 created DTO; edit/read round trip | CT:CW-ACTION | PASS |
| 93 | `GET /api/actions/:value` | G | B/P; coursePackageId | detail equals listed action, original ID/packages | N:AC-COURSE | PASS |
| 94 | `PUT /api/actions/:value` | C | B/P; edited fields | same ID; GLOBAL edit preserves original package ownership | CT:CW-SCOPE,CW-ACTION | PASS |
| 95 | `DELETE /api/actions/:value` | C | B/P; action ID | unused deleted; referenced action409 | CT:CW-ACTION | PASS |
| 96 | `GET /api/courses/options` | G | B/P; coursePackageId | populated options retain course IDs | L,N:AC-COLLECTIONS | PASS |
| 97 | `GET /api/courses` | G | B/P; coursePackageId | populated course collection | L,N:AC-COLLECTIONS | PASS |
| 98 | `POST /api/courses` | C | B/P; selected package, name/types/script | 201 numeric ID + saved script | CT:CW-COURSE | PASS |
| 99 | `GET /api/courses/:value` | C | B/P; coursePackageId | script/name/version match saved course | CT:CW-COURSE | PASS |
| 100 | `PUT /api/courses/:value` | C | B/P; changed course metadata/script | stable ID and edited metadata | CT:CW-COURSE | PASS |
| 101 | `DELETE /api/courses/:value` | C | B/P; course ID | unscheduled deleted; scheduled409; detail404 after deletion | CT:CW-COURSE | PASS |
| 102 | `GET /api/templates` | G | B/P; coursePackageId | all four populated typed groups | N:AC-COURSE | PASS |
| 103 | `POST /api/templates` | C | B/P; kind/name/package, section/videoGroup/script content | 201 typed content; meta/list reflects template | CT:CW-TEMPLATE,N:AC-COURSE | PASS |
| 104 | `GET /api/templates/:value` | G | B/P; coursePackageId | warmup/cooldown/training/course detail equals saved DTO | N:AC-COURSE | PASS |
| 105 | `PUT /api/templates/:value` | C | B/P; kind/name/content | same ID, renamed in meta | CT:CW-TEMPLATE | PASS |
| 106 | `DELETE /api/templates/:value` | C | B/P; template ID | ok; typed meta collection excludes deleted ID | CT:CW-TEMPLATE | PASS |
| 107 | `GET /api/schedules` | G | B/P; coursePackageId | populated schedule ID preserved | N:AC-COLLECTIONS | PASS |
| 108 | `GET /api/schedules/week` | C | B/P; date, coursePackageId; omitted date | week bounds/light rows, no scripts; Shanghai current-week default | CT:CW-SCHEDULE | PASS |
| 109 | `POST /api/schedules` | C | B/P; courseId/package/version/date/beginTime/duration | 201 row + weekly entry; invalid course/date rejected | CT:CW-SCHEDULE | PASS |
| 110 | `POST /api/schedules/copy-last-week` | C | B/P; coursePackageId (retained adapter) | remaining-current-week copy from previous week | CT:CW-SCHEDULE | PASS |
| 111 | `POST /api/schedules/copy-week` | C | B/P; sourceWeekStart/targetWeekStart/package/replaceExisting | copies; occupied target409 without overwrite; explicit replacement | CT:CW-SCHEDULE | PASS |
| 112 | `DELETE /api/schedules/:value` | C | B/P; schedule ID | ok; next week read excludes ID | CT:CW-SCHEDULE | PASS |

## Reproduction and Release Handoff

From `apps/server`, run the following explicit file list. It intentionally excludes simulator, migration and other agents' new suites; the main thread owns the final full gate.

```sh
./node_modules/.bin/vitest run --configLoader runner --no-cache \
  tests/contracts/admin-web.test.ts tests/contracts/android-tv.test.ts \
  tests/contracts/flutter-tv.test.ts tests/contracts/coach-ios.test.ts \
  tests/contracts/coach-web.test.ts tests/contracts/course-web.test.ts \
  tests/contracts/ops-web.test.ts tests/contracts/download-web.test.ts \
  tests/contracts/gateway-ingress.test.ts tests/contracts/gateway-legacy.test.ts \
  tests/contracts/legacy-basic-config.test.ts \
  tests/contracts/api-acceptance-additional.test.ts \
  tests/contracts/api-acceptance-security.test.ts
```

Keep this local contract gate separate from full CI, simulator acceptance, real-resource integrity/range probes, final artifact provenance, deployment PID/cwd, rollback recovery and real device/MQTT delivery. Passing this matrix does not authorize switching JSON to MySQL or claim full business MySQL transactions, outbox, single publisher or migration-source/resource completeness.

