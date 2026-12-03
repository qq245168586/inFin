# Independent PostgreSQL Owners

`pnpm start:owner` starts exactly the owner selected by `INFINI_SERVICE_NAME`.
`pnpm start:gateway` starts the separately configured compatibility gateway.
`pnpm start` remains the existing JSON application during migration; it is not a
PostgreSQL fallback or the new deployment entrypoint.

Owners: `platform`, `course`, `coach`, `device`, `asset`, `tv-api`, `ops`.
The first five receive their own SQL pool/least-privilege role. TV and ops compose
read models through private HTTP and have no SQL credentials or direct writes.
The MQTT publisher is a separately controlled delivery authority, not a gateway
side effect or a direct fallback inside HTTP handlers.

## Configuration

Every owner requires explicit `INFINI_SERVICE_NAME`, `INFINI_SERVICE_BIND_HOST`
(`127.0.0.1` or `::1`), `INFINI_SERVICE_PORT`, `INFINI_PUBLIC_ORIGIN`, and a random
`INFINI_INTERNAL_TOKEN` of at least 32 characters. Owners are not public listeners.
The edge proxy provides TLS and preserves the established public prefixes.

SQL owners also require `INFINI_DB_HOST`, `INFINI_DB_PORT`, `INFINI_DB_NAME`,
`INFINI_DB_USER`, `INFINI_DB_PASSWORD`. Runtime superusers/empty passwords are
rejected. Unix sockets need no TLS; TCP requires a verified CA through
`INFINI_DB_TLS_CA`, except an explicitly enabled loopback-only test connection.
Schema selection belongs to a dedicated role/database configuration, never an
untrusted request or inherited `PGOPTIONS`. No runtime DDL is granted or run.

Cross-owner calls use explicit `INFINI_OWNER_<OWNER>_ORIGIN`; `TV_API` uses an
underscore. Only fixed HTTPS or numeric loopback HTTP origins are accepted.
Redirects and automatic retries are disabled, especially after mutations whose
commit result is unknown. Private responses and request sizes are bounded.
Missing dependency responses are errors, not successful empty business data.

Preservation/device keys, media/log roots, MQTT credentials and allowed storage
mode are explicitly configured by each owner's factory. Read the corresponding
owner module before deployment. Do not put real values into source examples.
`INFINI_PUBLIC_BASE_URL` is the existing outward resource URL rewrite setting;
`INFINI_PUBLIC_ORIGIN` is only the browser origin, without a URL path prefix.
Private snapshot RPC never applies outward URL rewriting before checksums.

## Boundaries

- The gateway does not expose `/internal/*`; it strips externally supplied
  internal credentials. Each owner independently authenticates private routes.
- Browser Cookie/CSRF/client separation stays at the HTTP boundary. Platform owns
  sessions; another owner's remote identity dependency failure is a 5xx, not 401.
- Public browser identity and internal Bearer credential are distinct values.
- Legacy anonymous TV read selectors do not grant mutation or diagnostic-upload
  permission. Already installed Android and Flutter request shapes remain valid.
- Startup validates local readiness before listening. Peer-dependent read models
  start after their owners. Peer outages after startup fail the actual request.
- Request logs contain only generated request ID, owner, method, path, status and
  duration. Query strings, credentials, bodies and raw exception messages are not
  logged. Stream/file-specific diagnostics remain separately redacted.
- Signal shutdown stops accepting requests, bounds draining, then closes owned
  resources and its SQL pool. Failure during initialization closes created pools.

## Verification

`service-*.test.ts` covers fixed-origin RPC, credential checks, bounded failures,
session protocol validation and HTTP host cleanup. `tv-api*.test.ts` covers the
read projection/hash and package-change boundaries. These tests do not alone
establish final deployment readiness; the independent-process PostgreSQL E2E,
whole-source migration/restore checks and real Broker gate remain mandatory.
