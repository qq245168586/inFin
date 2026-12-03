# Compatibility Gateway Transport

This module is independently listenable and has no dependency on the root main,
store, database, MQTT publisher or production configuration. No database imports
or new dependencies. It does not start any of the owner services.

## Independent Process

From apps/server, with the explicit environment below supplied by the operator:

```sh
pnpm exec tsx src/services/compat-gateway/main.ts
# After the normal TypeScript build:
node dist/services/compat-gateway/main.js
```

Importing main.ts has no startup side effect. startGatewayProcess(env) validates
all configuration before listening. The CLI exits nonzero on invalid/missing
configuration or a listen failure, with no fallback address, alternate port,
root-main import or JSON store. SIGINT/SIGTERM stops accepting connections and
allows five seconds for draining before closing remaining connections. Logs do
not print upstream URLs, tokens or exception input. No .env file is loaded.

| Variable | Required | Meaning |
| --- | --- | --- |
| INFINI_GATEWAY_PLATFORM_ORIGIN | Yes | Platform HTTP(S) origin |
| INFINI_GATEWAY_COURSE_ORIGIN | Yes | Course HTTP(S) origin |
| INFINI_GATEWAY_COACH_ORIGIN | Yes | Coach HTTP(S) origin |
| INFINI_GATEWAY_DEVICE_ORIGIN | Yes | Device HTTP(S) origin |
| INFINI_GATEWAY_ASSET_ORIGIN | Yes | Asset HTTP(S) origin |
| INFINI_GATEWAY_TV_API_ORIGIN | Yes | TV API HTTP(S) origin |
| INFINI_GATEWAY_OPS_ORIGIN | Yes | Ops HTTP(S) origin |
| INFINI_GATEWAY_PUBLIC_ORIGIN | Yes | Public HTTP(S) origin for owner Host/protocol checks |
| INFINI_GATEWAY_HOST | Yes | Explicit listen IP, e.g. 127.0.0.1 |
| INFINI_GATEWAY_PORT | Yes | Listen port, 1-65535; explicit 0 only for ephemeral test listeners |
| INFINI_GATEWAY_TIMEOUT_MS | No | Ordinary API/aggregation deadline, default 30000 |
| INFINI_GATEWAY_STREAM_TIMEOUT_MS | No | Asset/SSE inactivity budget, default 300000, independent of API timeout |

OWNER_ORIGIN_ENV in config.ts is the address table used by the loader. Origins
must contain only HTTP(S) scheme, authority and optional trailing slash, without
credentials, path, query or fragment. No DATABASE_URL or generic HOST/PORT alias
is consulted. Configuration validation is not owner readiness or authentication.

## Embedded API

```ts
import { createGatewayServer } from './index.js';

const server = createGatewayServer({
  origins: {
    platform: 'http://127.0.0.1:4101',
    course: 'http://127.0.0.1:4102',
    coach: 'http://127.0.0.1:4103',
    device: 'http://127.0.0.1:4104',
    asset: 'http://127.0.0.1:4105',
    'tv-api': 'http://127.0.0.1:4106',
    ops: 'http://127.0.0.1:4107',
  },
  publicOrigin: 'https://example.invalid',
  timeoutMs: 30_000,
  streamTimeoutMs: 300_000,
});
server.listen(4100, '127.0.0.1');
```

The example addresses are placeholders, not deployment defaults. The lower-level
embedded API permits partial owner maps for isolated testing: missing owners
return 503, without a monolith fallback. The process loader requires all seven
owners. Origins are copied and validated at
construction; only HTTP(S) origins without credentials, paths, query or fragments
are allowed. Caller URLs never select the upstream, and redirects are not followed.
Only the explicit method/path manifest is accepted. Exact routes precede ID routes.

## Transport Contract

- Requests and responses are piped with backpressure. Uploads, MP4 and SSE are not
  buffered as whole payloads. HTTP Range, HEAD, status, query spelling, credentials,
  cookies and separate Set-Cookie values are preserved.
- There is no response cache or automatic retry, including on write failures.
- API calls have an absolute deadline plus socket inactivity timeout. Asset routes
  and Ops SSE use the separately configured socket inactivity timeout only.
- Before headers, timeout yields 504 and transport failure yields 502. Owner errors
  (including 401 and 5xx) pass through. After headers, failures abort the stream;
  the gateway cannot replace its status or append a misleading error body.
- Client disconnects cancel the upstream. Hop-by-hop and Connection-nominated
  headers are stripped in both directions. Trailers and protocol upgrades are not
  forwarded; MQTT WSS belongs at the edge/Broker, not this HTTP gateway.
- Request headers use an explicit allowlist, retaining the current legacy client
  fields but excluding arbitrary internal identity and forwarded headers. Request
  IDs are generated here. Forwarded protocol is derived from the socket or the
  explicit publicOrigin, never from client-supplied forwarding headers.
- Set publicOrigin when behind TLS termination, so owner CSRF checks and secure
  cookie handling see the configured public host/protocol. Without it, Host is the
  received HTTP Host and protocol reflects this connection.
- OPTIONS matches the original compat handler's sendNoContent: 204, empty body,
  Allow-Origin `*`, Allow-Headers `Content-Type, Authorization`, and Allow-Methods
  `GET,HEAD,POST,PUT,DELETE,OPTIONS`, including unknown paths and OPTIONS `*`.
  It does not reflect request Origin/headers, add PATCH/custom headers, set cookies
  or grant Allow-Credentials. Same-origin cookies still pass to owners unchanged.
  Owner response CORS is forwarded unchanged; gateway-generated responses use
  the fixed legacy policy. This is compatibility, not authentication.

## SSE and Reverse Proxy

Ops SSE forwards Last-Event-ID and flushes headers before the first event. It
adds X-Accel-Buffering: no and uses the stream inactivity budget, never the
ordinary API absolute deadline, even when that API deadline is configured short.
Heartbeats count as activity; idle streams can still time out at the stream budget.

An outer reverse proxy has its own limits; this module cannot override those.
Before deployment, configure the existing edge's SSE location explicitly, for
example (the upstream below is a placeholder, not a deployment change):

```nginx
location = /api/ops/mqtt/stream {
    proxy_pass http://configured_gateway_upstream;
    proxy_http_version 1.1;
    proxy_set_header Host $host;
    proxy_set_header Connection "";
    proxy_buffering off;
    proxy_cache off;
    proxy_read_timeout 300s;
    proxy_send_timeout 300s;
}
```

Align edge inactivity budgets with INFINI_GATEWAY_STREAM_TIMEOUT_MS and the owner
heartbeat interval. Do not inherit an ordinary short API proxy_read_timeout.
This edge configuration and live SSE behavior have NOT been deployed or verified.

## Typed Aggregation Boundary

GatewayAggregationPorts supplies optional metadata/editor adapters. Each receives
its endpoint, original target/query, sanitized headers and an AbortSignal. The
headers include Authorization/Cookie and legacy client/package hints, not an
authenticated identity. The adapter must call the appropriate owners to validate
the session, enforce resource access and assemble the exact legacy DTO. No default
domain adapter or synthesized empty data is supplied by this module or CLI.

An absent adapter returns 501. A configured adapter's exception, invalid response,
5xx result or deadline returns 503 with a generic dependency error, never empty
success or 401. Explicit adapter 401/403 results remain 401/403. Client disconnect
and timeout cancel the signal; a deadline is enforced even if an adapter ignores
the signal. Adapters must honor cancellation to release their own resources.
The gateway performs no retry and caches no aggregation response. Serialization
owns content framing; adapter hop-by-hop and credential-enabling CORS headers are
removed. Cookie values/attributes are otherwise preserved, not rewritten.

## Deliberately Incomplete

Authentication and authorization remain owner responsibilities. No platform
session validation, trusted identity generation, service credentials, service ACL,
or cross-domain authorization has been implemented here. Retained client/session/
device hints must not be treated as authenticated identity by an owner.

The 112 route entries are transport ownership, not 112 implemented domain services:

- Platform owns login, sessions, users, grants, venue profiles and MQTT auth.
- Course owns packages, actions, types, courses, templates and schedules.
- Coach owns venue package bindings/active package, playback sessions and control.
- Device owns screens, physical binding, heartbeats and device task commands.
- Asset owns media/thumbnail delivery, uploads, diagnostics and APKs.
- TV API owns daily bundle/checksum and schedule bundle composition.
- Ops owns overview, MQTT/diagnostic queries and SSE.
- Gateway owns health, preflight and editor/meta composition.

The default CLI's GET /api/meta and GET /api/editor/bootstrap still return 501:
typed ports exist, but flag-sensitive aggregation, cross-domain reads and
compatibility DTO composition are not implemented. GET /api/health is transport liveness only,
not legacy server health or downstream readiness. These are intentional blockers
to production routing, not claims of full ingress compatibility.

TV API composition, Ops aggregation, cross-domain venue deletion checks, thumbnail
lookup, control dispatch and owner business handlers must be implemented/verified
in their respective services. This module merely forwards their original wire
requests. It does not provide transactions, outbox, single-publisher guarantees,
production media acceleration, database migration, cutover or deployment wiring.

## Local Verification

From apps/server, run:

```sh
pnpm exec vitest run tests/compat-gateway.test.ts tests/compat-gateway-startup.test.ts
```

Tests bind ephemeral loopback ports only and compare the complete checked-in
112-route manifest. Streaming tests gate completion on first-chunk delivery,
alongside cookies, Range/HEAD, trust-header removal, per-user isolation, timeout,
abort, downstream failures, exact-route precedence and write non-retry checks.
The startup suite launches an independent child process on ephemeral loopback
ports, checks configuration failures, auth-header forwarding and shutdown, and
cleans up its own children/listeners. No database or production access is needed.
