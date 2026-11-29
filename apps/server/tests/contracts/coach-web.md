# Coach Web HTTP contracts

Inventory from `apps/coach-web/src` plus `packages/shared/src/browser-session.ts`. Each listed route receives real HTTP requests in `coach-web.test.ts` against disposable fixtures. The public production URL prefix is removed by the existing reverse proxy. Browser requests use same-origin cookies, X-Infini-Client and the current X-Infini-Session. The shared client strips the Authorization value assembled by individual service wrappers.

| Case | Client call site | Method and request | Expected observable result |
| --- | --- | --- | --- |
| CW-AUTH | services/browserSession.ts, services/authService.ts, providers/CoachAppProvider.tsx | POST /api/browser-auth/coach-web/login, /refresh, /logout | Scoped cookie, Session profile, refresh continuity and revoked access after logout. Incorrect credentials return 403. |
| CW-SCHEDULE | services/metaService.ts, services/consoleService.ts | GET /api/meta, GET /api/tv/daily-bundle?date=…&timeZone=Asia/Shanghai&accountNamespace=… | Week summaries and selected venue-day entries retain schedule/course IDs, date and checksum. |
| CW-PACKAGE | services/consoleService.ts | GET /api/coach/course-packages, POST /api/coach/active-course-package {coursePackageId,commandId} | Bound packages, active package, persisted switch, refresh notification and day-bundle change. Unbound selection rejected without notification. |
| CW-PLAY | services/consoleService.ts, viewModels/useCoachConsoleViewModel.ts | GET /api/tv/playback-sessions/current?venueId=…, POST /api/tv/playback-sessions/preview, POST /api/tv/playback-sessions/:id/{start,pause,resume,terminate} | PREVIEW → RUNNING → PAUSED → RUNNING → TERMINATED; retry preserves session version; current clears for coach; timestamps and command/state replies maintained. |
| CW-START | services/consoleService.ts | POST /api/tv/playback-sessions/start-from-schedule | Starts selected scheduled class without an existing preview. A conflicting schedule returns 409, missing commandId returns 400. |
| CW-CONTROL | services/consoleService.ts, viewModels/useConsoleRefreshActions.ts | POST /api/tv/control, POST /api/tv/course-plan/show | Refresh and plan sent to the venue; message types, plan and command ID retained. |
| CW-SCREENS | services/screensService.ts | GET /api/tv/screens, POST /api/tv/screens/pair-bind, /clear-cache, /unbind | Pairing, physical screen lookup, idle-device cache command and release of screen assignment. |
| CW-PACKAGES | services/screensService.ts | GET /api/app-packages?platform=tv, POST /api/tv/screens/install-package | TV package list and matching device/package update notification. |
| CW-EXPIRED | Shared browser-session request wrapper for every protected route above | Repeat application requests without a valid Coach cookie | 401 SESSION_EXPIRED before mutating state or publishing a message. |

The fixture gateway captures outgoing HTTP messages. Broker delivery, old installed device behavior and real-device pairing require separate system checks.
