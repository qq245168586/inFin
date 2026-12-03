# Gateway Ownership and Header Contract

- Keep changes within this gateway directory and tests/compat-gateway*.test.ts.
  Do not import the root main, store, database drivers or owner implementations.
- Read server.ts's request-header allowlist before adding an adapter or changing
  forwarding. Read the actual owner handler's header accesses, including optional
  and dynamic lookups; do not infer a header's purpose from its prefix alone.
- Authorization, Cookie, x-infini-session and device pair-token are client
  credentials to be validated by an owner. Client, package, namespace, device and
  screen hints are not trusted identity. Never authenticate solely from these.
- Platform/browser owners must read the sanitized Host and x-forwarded-proto for
  their existing CSRF/cookie checks. The gateway derives these from publicOrigin
  or the connection, never from external forwarded headers. Authentication and
  resource authorization remain owner responsibilities.
- Arbitrary internal identity, forwarded and hop-by-hop headers are stripped.
  An added public header needs an actual consumer and a regression test. Preserve
  Authorization, Cookie, separate Set-Cookie and SSE Last-Event-ID where applicable.
- Do not broaden the legacy CORS policy or rewrite Cookie attributes. OPTIONS is
  not an authentication decision. Dependency failures must not become 401.
- Keep streams piped with backpressure. Do not buffer uploads/MP4/SSE, follow
  client-provided upstream URLs, cache user results or retry writes automatically.
- The process loader requires explicit owner origins. No fallback to a monolith,
  local JSON state or a database. Adding a configured origin is not readiness.
- Metadata/editor ports have no default domain implementation. Retain/report the
  501 gap until real owner adapters and legacy DTO tests exist. Never report the
  112-entry routing manifest as 112 completed service implementations.
- Test only isolated loopback upstreams; stop test children/listeners afterward.
  Outer edge SSE timeouts/buffering require a separate deployment verification.
