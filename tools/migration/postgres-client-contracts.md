# PostgreSQL Client Request Contracts

## Integration

`runPostgresClientContracts({ request, assertCase, context })` runs against the
real gateway after the main harness lifecycle/restart checks, before shared
entity deletion and logout. It does not connect to SQL or import JSON storage.

- `request(route, { method, body, raw, session, headers })` returns
  `{ status, headers: Headers, data, bytes: Buffer }`.
- `assertCase(name, work)` must await `work`; failures fail the enclosing gate.
- `context` supplies `login`, `seed`, `entities`, `sessions`, `signal` and valid
  decodable `fixtureMediaBytes`. Browser sessions contain `client`, `cookie`,
  and `id`. `seed.compatBasicAuthorization` is the explicit random configured
  legacy Basic header, never a built-in credential.
- Shared entities are read-only. New restricted identities are created through
  real admin HTTP and logged in using their own credentials, not seed sessions.

## Account Extension

Successful business assertions cover these additional account routes:

| Method | Route |
| --- | --- |
| POST | `/api/admin/venues/:value/users` |
| GET | `/api/admin/venues/:value/users` |
| POST | `/api/admin/users` |
| POST | `/api/admin/venues/:value/bind-user` |
| POST | `/api/admin/users/:value/unbind` |
| PUT | `/api/admin/users/:value/course-packages` |
| PATCH | `/api/admin/users/:value` |
| POST | `/user/insert` |
| POST | `/api/user/insert` |

The module creates a private venue and package, verifies filtered account lists,
binding/unbinding, grants, nickname updates and client/password changes. Grant,
binding, client and password changes revoke existing sessions; password changes
also invalidate legacy Bearer access and refresh credentials. Both legacy insert
aliases create actual restricted editors which subsequently authenticate.

Restricted editors positively read/write their assigned package, cannot read or
mutate the foreign package, and cannot use admin endpoints. A restricted coach
positively reads their own venue, cannot override it with forged venue/namespace
parameters, and cannot read an existing foreign playback session. The same
foreign session is first positively verified with an authorized identity.

## Cleanup and Evidence

All owned deletable resources have finally cleanup. Accounts have no public
delete route: cleanup independently attempts random password rotation, empty
package grants and venue unbinding. A failed retirement fails the gate. Account
records, types and uploads remain only until the main harness's mandatory random
database/storage teardown. Shared seed credentials and ownership are unchanged.

Reports contain canonical method/path and status, never query values, headers,
cookies, passwords or response bodies. Only 2xx requests within a fully completed
business assertion count. A 401/403/404 denial is a boundary assertion, not
successful route coverage; earlier 2xx responses in a failed case do not count.

## Verified Baseline

On 2026-12-03, the independent-process combined harness passed 84/84 stages.
This module passed 44 cases with 79 distinct successful audited routes; its 33
remaining routes are preserved in `clientContracts.remainingRoutes`. The main
harness merges its own successful evidence to reach 112/112 audited routes with
an empty union remaining list. Both cleanup layers passed. The local evidence
report is `/private/tmp/infini-postgres-report-20261203/services-union.json`.

The module's 11 unit tests and `node --check` passed. Unit tests exercise evidence
redaction, failed-case accounting, identity validation and retirement failure
handling; they do not replace real HTTP/PG execution.

`finalAcceptance` remains false. Route coverage is not every client's every
branch, browser UI automation, native installation/playback, physical devices,
elapsed-time expiry, production TLS/proxy/OSS behavior or a production release.
SSE, device control, lifecycle and other main-only evidence must not be reported
as independently exercised by this module.

Run local unit checks with:

```sh
node --test tools/migration/postgres-client-contracts.test.mjs
node --check tools/migration/postgres-client-contracts.mjs
```
