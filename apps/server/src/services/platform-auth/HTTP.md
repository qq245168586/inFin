# Platform owner HTTP and private RPC

## Construction

The process factory is `createPlatformOwner(context)` in owner.ts; OWNER.md lists
its explicit keys, dependency RPC contracts and lifetime/readiness behavior.

`createPlatformHttpHandler(deps)` returns the common async
`(IncomingMessage, ServerResponse, URL) => Promise<boolean>` handler. It serves
only platform-owned public routes from compat-gateway/routes.ts plus private
platform RPC. Other owners' routes return false. No listener starts implicitly.

Required dependencies:

- `uow`: shared PgUnitOfWork-compatible query/transaction port.
- `browser`: BrowserSessionPort, normally PostgresBrowserSessionAdapter.
- `console`: ConsoleAuthPort, normally PostgresConsoleAuthAdapter.
- `accounts`: PostgresAccountRepository public management methods.
- `venues`: PostgresVenueRepository public profile management methods.
- `lifecycle`: durable dispatcher with complete/operationStatus methods.
- `authorizeInternal(request)`: mandatory guard, assembled with
  `requireInternalCredential(request, validatedDeploymentToken)` from the shared
  service runtime. Validate the explicit environment secret at startup; never
  pass a permissive stub. The handler independently checks it even when hosted
  by createOwnerServer, which also protects all /internal/* routes.
- `env`: explicit config snapshot for INFINI_COMPAT_BASIC_AUTH and
  MQTT_AUTH_PASSWORD (or MQTT_PASSWORD only when the former is absent).
  Missing/blank secrets deny their respective flows. No process-env fallback
  or hardcoded credential is used by this factory.

The account repository still requires a real SQL venue-profile adapter,
externally keyed protected-field codec, and read-only course catalog port.
The venue repository requires the coach-owned read projection and durable local
lifecycle writer. Factory injection does not supply fake domain dependencies.

`createPlatformInternalHandler` is separately exported for dedicated private
mounts. `createPlatformIdentityPort` provides the same sanitized IdentityPort
locally; other owners can use the shared RemoteIdentityPort over RPC.

## Public contracts

All 28 platform entries in the gateway route registry have handlers, including
legacy /app and /api/app login/refresh aliases, /user and /api/user aliases,
browser Cookie sessions, MQTT authorization, accounts and venue routes.
Legacy success uses `{code:200,data,message:'success',msg:'success'}`;
administrative success uses `{data}` with original 200/201 statuses; venue
deletion returns 204. Authentication failures use the existing 403 envelope,
browser session failures retain their existing 400/401/403/409 codes. Input
errors are 400. Unexpected storage/dependency failures return a sanitized 500,
not an expired-session response, and never clear a Cookie.

Existing browser Cookie names, HttpOnly/SameSite/Secure behavior, origin/CSRF and
stale-session guards come from the existing browser-auth helper with an injected
SQL port. Basic client authentication and legacy client/refresh-token aliases
retain their existing rules. MQTT malformed/invalid credentials still return
HTTP 200 result=deny, and success retains client_attrs and is_superuser=false.
The public JSON/CORS helper is unchanged; responses add Cache-Control:no-store.
The gateway/host remains responsible for common OPTIONS, health and generation
headers. Host request logs contain paths, not queries, secrets or bodies.

## Private protocol

Paths are imported from service-runtime/contracts.ts. Requests are POST-only
and authenticate before body parsing or database queries. Successful responses
are exactly `{data:result}`; missing sessions/identities return null or the
BrowserSessionPort error DTO, not infrastructure HTTP failures.

- identity: `{token,browserClient?}` -> sanitized PublicActor or null.
- session/login: `{client,username,password,previousToken?}` -> BrowserLoginResult.
- session/resolve: `{client,token,refresh?,inspect?}` -> BrowserResolveResult.
- session/logout: `{client,token}` -> null after revocation.
- venues/read: `{venueId?,namespace?}` -> platform venue profile or null.

Wrong internal credentials return 403; malformed inputs return 400; non-POST
requests return 405; storage errors return 500. Private responses have no CORS
allow-origin header. Non-browser/unknown client values never downgrade to a
legacy client context. Internal identity explicitly allowlists profile fields:
password, passwordPlain, passwordDigest, session credentials and unknown fields
cannot leave this boundary. Venue reads do not expose preservation fields or
pretend to own coach course-package state. No RPC is retried by this handler.

## Authorized legacy password exception

The source admin-web AccountsPage.tsx and VenueAccountsListPanel.tsx require
`user.password`. Existing authorized superadmin management routes preserve this
field for non-superadmin targets through legacyAdminDtos. The repository checks
the persisted actor/session again and decrypts only password_plain_envelope.
New/reset passwords are encrypted with the explicit preservation key. No new
password is fabricated for imported digest-only accounts (the field is empty).
Superadmin targets and protected legacy admin usernames never disclose it.
New generic repository DTOs, browser identity, user/info and internal RPC omit
passwords, digests and preservation keys. Direct legacy login keeps its old
contract; it does not broaden the management exception to other callers.

This deliberately retains the old password display/copy risk: an authorized
admin browser can receive a recoverable business password. A separately planned
reset-only security UX should retire this exception, not silently break existing
clients during migration. Responses use no-store; SQL never stores plaintext.

Other deliberate safety/domain differences remain documented in ACCOUNTS.md:
stored-role authorization, revocation and last-admin rules; coach-owned mutation
rejection; asynchronous venue effects via durable lifecycle events (LIFECYCLE.md).

## Verification

Run tests/platform-http.postgres.test.ts with the standard explicit PG17
rehearsal environment and TEST_ALLOW_CREATE=1. It uses non-admin runtime roles,
real SQL repositories and real loopback HTTP listeners. It checks every public
route, RemoteIdentityPort interoperability, a second HTTP owner, direct-handler
internal protection, JSON/header/envelope semantics, CSRF, revocation and 5xx
propagation. Missing PG config fails, never skips. All test-owned servers,
random databases and roles are cleaned in finally; shared PG is not stopped.
