# Simulator Media Acceptance

## Scope

Local fixes and tests based on public monorepo `codex/backend-mysql-integration`
at `87ef9a6`. Only `apps/websimulator/` is changed. Shared session code and
server contracts are consumed read-only. No production connection, business
course mutation, TV installation, deployment or commit is performed.

The user has confirmed the Course web simulator, not an app emulator. The
specific course URL is still unknown. These reproducible client defects are
not proof of that incident's root cause. The coordinating agent's
498 successful production HEAD checks and six short Range samples establish
resource availability/metadata and sampled headers, not full downloads or
decoding. They are not measurements made by this suite.

## Existing Coverage Gap

`apps/server/tests/contracts/websimulator.test.ts` creates a 2048-byte buffer
with an `ftypisom` header. `SIM-MEDIA-01` checks its HTTP status, type, length
and exact bytes. It does not execute `withResolvedMedia`, browser session
requests, parallel caching, Blob replacement or a browser video decoder.
`apps/server/tests/simulator-diagnostics.test.ts` adds valuable HTTP/HTML and
diagnostic failures, but is not a successful browser media-flow test.

## Reproduced Failures And Fixes

Paths in the following table are relative to `apps/websimulator/`.

| Failing Case | Source | Observed Red | Fix |
| --- | --- | --- | --- |
| SIM-URL-01, SIM-DOWNLOAD-01 | `src/runtime.ts` | `/media/...` bypasses `/infini`; a local real-page run receives a 424-byte HTML response and never enables playback | Apply the configured prefix exactly once to root-relative media |
| SIM-URL-02 | `src/playback.ts` | Scheme-relative legacy media keeps the old host rather than the migrated media route | Pass the expanded URL through the existing resolver |
| SIM-URL-03 | `src/playback.ts` | `blob:already-cached` becomes `/infini/api/blob:already-cached` | Preserve Blob/data URLs during media resolution |
| SIM-OSS-01 | `src/mediaCache.ts` | Signed query values appear in the console/window diagnostic array | Redact diagnostic URLs/errors while preserving the actual signed request |
| SIM-DOWNLOAD-02 | `src/api.ts` | An unsolicited HTTP 206 response is accepted as a complete video | Reject partial responses and cancel their unread bodies |
| SIM-DEV-01 | `vite.config.ts` | Static media and the fixed OSS bucket have no development proxy | Route local media to the local API; add the fixed OSS proxy and strip application identity |
| SIM-CACHE-02 | `src/mediaCache.ts` | One 404 plus a stalled parallel request leaves the entire batch pending | Abort siblings on the first failure, retain its cause, release partial Blob URLs and preserve the caller's controller |

First request-suite run: 3 passing / 7 failing. The additional stalled-sibling
test failed independently before the batch cancellation change. The original
browser page also failed its ready-state check and recorded the HTML/size
failure. After implementation: all 12 request/cache/proxy tests pass.

## Reproduction

Run from this app directory after installing its locked dependencies:

```sh
pnpm test
pnpm run typecheck
pnpm run build
pnpm run test:contracts
```

`test:contracts` reuses the already-installed server Vitest runtime and the two
existing server test files without modifying them. Its cache stays under this
app's ignored `outputs/`. The ordinary test suite needs permission to bind
loopback ports for its real Vite proxy test. It replaces every proxy upstream
with a local HTTP fixture; it never contacts OSS.

For the actual React page/browser check, supply an installed Playwright module
and compatible local Chromium/Chrome through `PLAYWRIGHT_MODULE_PATH` and
`CHROME_EXECUTABLE`, then run `pnpm run test:browser`. No browser installation
is attempted. The module variable is optional when `playwright` is resolvable;
the executable variable is optional when that runtime already has Chromium.
Every non-loopback browser request is blocked.

## Measured Results

2026-11-29:

- `pnpm test`: 12/12 passed, including actual Vite-to-loopback byte streaming
  and stripping Authorization/Cookie/client/session headers at the OSS proxy.
- `pnpm run test:contracts`: 17/17 passed (10 diagnostics, 7 HTTP contracts).
- Typecheck and production build exited 0.
- Browser acceptance: 4/4 passed. Root-relative media, authenticated API media
  and signed fixed-bucket media each complete the real client chain: metadata
  request, HTTP-only fixture cookie, expired-lease refresh, URL resolution,
  complete download, deduplication, Blob substitution and three video decoders.
  Each successful scenario downloads the shared resource exactly once. The
  HTML-fallback case leaves playback disabled and creates no video elements.
- All nine decoded video elements report 64x64 frames, positive playback time,
  Blob sources and nonblank pixel data. Desktop/mobile screenshots were taken
  and inspected. This is not a general UI-layout or codec compatibility audit.
- Each new browser run writes a dated `outputs/browser-download/<timestamp>/`
  directory containing `manifest.json`, `results.json` and six desktop/mobile
  screenshots. A run starts with `passed: false`; failure cannot inherit a
  previous run's successful result. The manifest records source hashes and
  the actual browser version. Original Red evidence remains in the parent
  output directory separately.

### Commit-Gate Browser Evidence

The final evidence-only rerun passed 4/4 on local Chrome `158.0.8127.37`:
`outputs/browser-download/2026-11-29T13-29-37.439Z/`.

All nine video elements have their actual Blob URL, complete Blob byte count,
SHA-256, ready state, playback time, duration, decoded-frame count, dimensions
and nonblank-pixel check recorded in `results.json`. Each is 5973 bytes with
SHA-256 `6d08248e4b13d0c4ccbbfa4157925e7bfe632190369066e6d15418e3b0fbe54b`,
matching the complete fixture. All have `readyState=4`, positive playback time,
four decoded frames and 64x64 nonblank video. Six screenshots were generated;
the desktop/mobile root-media pair was visually inspected. Blob URLs are
temporary browser-session identifiers, not persistent download links.

This rerun changed only the evidence script/record, not application source or
server code. The application source hashes in the manifest bind the evidence
to the tested client. Outputs are intentionally Git-ignored local artifacts;
the coordinating agent may archive the dated directory with commit-gate logs.

`fixtures/downloadable.mp4` is a generated, actually decodable 1-second H.264
fixture, not a production recording or an `ftyp`-only buffer. It was generated
with the existing local FFmpeg installation:

```sh
ffmpeg -f lavfi -i testsrc2=size=64x64:rate=8 -t 1 -c:v libx264 \
  -threads 1 -pix_fmt yuv420p -movflags +faststart -an \
  tests/fixtures/downloadable.mp4
```

## Remaining Acceptance

- The local HTTP fixture validates the client workflow, not production cookie
  signing, Nginx, OSS TLS/CORS or all real course files.
- Only the named OSS bucket uses the fixed proxy. Other external hosts still
  require their own valid CORS policy; credentials are not forwarded to them.
- A single stalled resource without a peer failure still relies on caller
  cancellation or upstream/network timeout. No arbitrary total download limit
  was added without a supported media-size/bandwidth budget.
- Root CI orchestration is outside this ownership boundary. The coordinator
  must explicitly include `pnpm --dir apps/websimulator test` and arrange a
  browser runtime for browser acceptance; no root scripts are changed here.
- The Course web simulator is confirmed; the production incident still needs
  the specific course URL and correlated
  request/error evidence before attributing a root cause or declaring it fixed.
