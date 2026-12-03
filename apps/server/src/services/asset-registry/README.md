# Asset registry

PostgreSQL metadata and file application with an injectable HTTP owner. Explicit
`schema.sql` owns media and app-package entities; binary files remain in existing
file/object storage. Field order, absent/null values, unknown fields and original
IDs survive explicit import. IDs are bounded to the existing JSON safe-number
contract; invalid source values fail instead of being silently coerced.

`importRecords` is for the migration principal, not a public route. Runtime
upload/read operations are parameterized. Concurrent allocators and imports share
the same transaction advisory lock. PostgreSQL sequence gaps after rollback are
expected; records never reuse IDs. Source order preserves duplicate media filename
lookup and equal-time APK ordering. Import is insert-only and rolls back the entire
batch on conflict. Metadata and files require separate final reconciliation.

`AssetRegistryApplication` requires absolute media/APK roots. It normalizes upload
DTOs, streams uploads through a byte limit and SHA-256 digest, privately stages
local files, then publishes without overwriting existing files. Optional OSS is an
explicit streaming `OssUploadPort`; no environment credentials or Node remote
whole-video download. A failed metadata commit leaves the published file for
reconciliation, since commit outcomes can be uncertain.

APK discovery uses `openAppPackageFile` and hashes the checked descriptor. It
excludes directories/symlinks and rejects unstable/failed snapshots. A shared SQL
generation fences imports, uploads and scans: stale scans are retried rather than
overwriting new uploads. Missing files become invisible, not deleted. Reappearing
filenames keep historical IDs, create time and extensions. Same-time rows retain
source ordering. No SQL transaction stays open while hashing a file.
Each application keeps at most 4096 fingerprint/checksum entries. Every scan
opens checked descriptors and compares dev/inode/size/mtimeNs/ctimeNs; unchanged
APKs are not re-read. Same-size overwrites, replacements, withdrawal and restoration
invalidate entries. Only complete scans publish cache updates. Concurrent scans
share one operation; a changed SQL generation still forces reconciliation retry.

The schema includes `visible` and `asset_registry_generation`; applying this full
DDL is explicit, not an application startup action. Existing installations of the
earlier metadata-only schema need an explicit additive migration before activation.

## HTTP integration

`assetRegistryHandler(app, identity, ports)` returns
`async (request, response, url): Promise<boolean>`. False means unowned route and
no response mutation. `assetRegistryRequestListener` is only a standalone adapter.
The host supplies the shared `IdentityPort`. Media uploads require a user; APK
upload/scan require a superadmin. Existing public media/APK read URLs stay public;
browser session checks still apply when a browser client is selected.

All asset-owned upload, listing, scan, file, thumbnail and diagnostic routes are
handled. File responses stream checked descriptors with HEAD/Range semantics.
Media cache headers and APK download-path DTOs are retained.
`mediaDelivery.xAccelPrefix` (owner env `INFINI_MEDIA_X_ACCEL_PREFIX`) retains
the deployed Nginx internal redirect, immutable cache headers, ETag, Last-Modified,
Content-Length and structured `[media-delivery]` decision logs. In this mode Node
does not read the media body: Nginx handles Range/If-Range and the existing
`infini_tv_media_resource` limit/access log. Prefix must be an absolute internal
location without traversal, query or fragment. Empty prefix selects the safe-FD
Node fallback, including If-None-Match/If-Modified-Since/If-Range and byte ranges.
Fallback cache downloads are limited to one active device/screen/resource with
429 + Retry-After:5, matching the deployed Nginx cache-intent rule; playback is
not blocked. Disconnects release the slot. Thumbnail delivery never uses the
media-root internal redirect.

Deployment must retain the existing Nginx maps/internal alias and gateway X-Accel
forwarding. Nginx reopens paths after authorization: protect the media root from
untrusted writers and configure `disable_symlinks on` at the internal location.
Owner HTTP tests verify the redirect decision, not Nginx's actual transfer/cache
and concurrency behavior; a real Nginx-to-gateway-to-owner acceptance is required.

Optional ports fail closed (503 when absent), never grant access implicitly:
- `course.getActionForThumbnail({ actionId, actor, coursePackageId? })` must apply
  the course owner's visibility checks; null means not visible/not found.
- `device.authenticateDiagnosticUpload(headers)` verifies the binding/token;
  null means denied, dependency rejection remains 503, not 401.
- `diagnostics` is a `TvDiagnosticFiles` instance with an explicit absolute root.
  Existing bounded/redacted NDJSON handling, deduplication and DTOs are reused.
  The host owns scheduling `cleanup()`; no ambient retention singleton is started.
- `thumbnails` implements `ActionThumbnailPort`. `AssetThumbnailFiles` provides
  checked seekable local-FD ffmpeg rendering, timeout/reaping, per-key deduplication and
  safe cached-file delivery. Remote sources require an explicit deployment-owned
  allowlist/OSS signer; the course response URL is never fetched by default.
  Local input defaults to seekable `/dev/fd/3`, compatible with builds without
  the newer `fd` protocol. Its strict container allowlist rejects playlists and
  MOV `enable_drefs=0/use_absolute_path=0` disables external file references.
  `INFINI_THUMBNAIL_LOCAL_INPUT=fd` explicitly selects `-fd 3 -i fd:` instead.
  Neither mode uses `pipe`. Render/decode/filter threads are bounded and distinct
  keys share an admission queue. Startup actually generates a >256 KiB moov-at-end
  MP4 and decodes it to JPEG; missing codecs/protocols/seek support rejects startup
  with `THUMBNAIL_FFMPEG_CAPABILITY_FAILED`, then cleans the private probe directory.

The host owns internal RPC adapters and independent service wiring. The injected
ports do not access another domain's SQL tables or load JSON core.

`createAssetInternalHandler(app, authorizeInternal)` has the same async boolean
handler signature and requires explicit internal authorization before reading a
body or accessing storage. Private responses have no public CORS headers:
- `POST /internal/asset/media-by-urls { urls: string[] }` returns `{ data: records }`
  matching only the exact supplied URLs. SQL orders by ascending `source_order`,
  not ID or request order, retaining all duplicate-URL records so a caller's Map
  has legacy last-wins behavior. An empty list returns an empty list, never all
  media. Bounds: 4096 URLs, 8192 characters per URL, 2 MiB JSON request body.
- `POST /internal/asset/package { id }` returns `{ data: packageOrNull }`, including
  the existing `downloadPath`. It uses the normal disk reconciliation path, so
  missing/withdrawn APKs return null and later restoration keeps the original ID.

Neither RPC is added to the public gateway. Missing credentials return 403;
invalid bodies 400; dependency failures 503, not a client-session 401.

## Owner factory

`owner.ts` exports `createAssetOwner(ctx): Promise<OwnerApplication>`. It uses only
`ctx.uow`, `ctx.identity`, the snapshotted `ctx.config.env/internalToken` and
`ctx.rpc('course' | 'device')`. No JSON store, foreign schema or fallback identity.
It returns private/public handlers, readiness and retention-timer cleanup. The
shared host owns the UoW lifecycle. Startup verifies the existing schema and root
permissions; it does not create schema, seed accounts or create storage roots.

Required environment (all roots must already exist, be absolute and non-symlink):
- `INFINI_ASSET_MEDIA_ROOT`: local media root.
- `INFINI_ASSET_PACKAGE_ROOT`: APK root.
- `INFINI_DIAGNOSTIC_ROOT`: bounded diagnostic-file root.
- `INFINI_ASSET_STORAGE`: exactly `local` or `oss`; never infer local on bad OSS config.
- `INFINI_ASSET_FFMPEG_PATH`: absolute executable path.
  CI/deployment requires ffmpeg with lavfi/testsrc2, MPEG-4/MP4, MJPEG and scale;
  Linux/macOS must expose seekable `/dev/fd`. Use the startup capability probe and
  real thumbnail suite, not a version-string assumption. Optional `fd` mode must
  pass the same probe and is not required for Ubuntu builds using `dev-fd`.
- Shared host config supplies the internal token and `INFINI_OWNER_COURSE_ORIGIN`,
  `INFINI_OWNER_DEVICE_ORIGIN` through `ctx.rpc`.

Optional `INFINI_ASSET_MAX_UPLOAD_BYTES` defaults to 4 GiB. Diagnostic retention
runs hourly and is stopped/drained by `close()`. OSS mode additionally requires
`OSS_ACCESS_KEY_ID`, `OSS_ACCESS_KEY_SECRET`, `OSS_BUCKET`, HTTPS `OSS_ENDPOINT`
(service endpoint, without bucket), and HTTPS `OSS_PUBLIC_BASE_URL` (public bucket
base); `OSS_OBJECT_PREFIX` is optional. Uploads use streaming signed PUT, a bounded
deadline and no body buffering. Remote thumbnail sources are limited to that
explicit public base; local mode does not fetch arbitrary action URLs.
Optional thumbnail controls: `INFINI_THUMBNAIL_CONCURRENCY` defaults to 2 (1-8),
`INFINI_THUMBNAIL_QUEUE_LIMIT` to 16 (0-128), and
`INFINI_THUMBNAIL_QUEUE_TIMEOUT_MS` to 5000 (1-30000). Overload/timeouts reject
instead of spawning unbounded ffmpeg processes. Same-key callers share work.

Remote contracts that the other owners must expose, behind internal auth:
- `POST /internal/course/action-for-thumbnail` with
  `{ actionId, actor, coursePackageId? }` returns `{ data: ThumbnailAction | null }`.
  The course owner enforces actor/scope visibility. Record shape is in `ports.ts`.
- `POST /internal/device/diagnostics/authenticate` with `{ headers }` returns
  `{ data: DiagnosticIdentity | null }`. A denied device credential must be a
  successful RPC with null data, not transport 403: the shared RPC client treats
  non-200 as dependency failure. Internal service-token denial remains HTTP 403.

The factory does not claim missing remote endpoints are wired: unimplemented or
unavailable RPCs fail closed as 503. Remote behavior is separately accepted by the
composition/integration owner. Local tests use real RPC HTTP transport with
explicit fixture domain responders and real PostgreSQL for asset metadata.

`asset-registry.test.ts` checks lossless serialization; the opt-in real PostgreSQL
test checks import rollback, 12 concurrent allocations and reconnect persistence.
`asset-registry-business.postgres.test.ts` exercises real SQL with temporary files,
concurrent scan/upload fencing, withdrawal/restoration, atomic failure rollback,
streamed local/OSS uploads and real HTTP diagnostics/thumbnail/Range behavior.
Tests use a random isolated database and dedicated non-admin role, cleaned finally.
Required PostgreSQL tests do not skip when configuration is missing. Use the shared
`INFINI_POSTGRES_*` variables and `INFINI_POSTGRES_TEST_ALLOW_CREATE=1`. Thumbnail
tests require ffmpeg (`INFINI_TEST_FFMPEG` may name its executable).
`asset-registry-thumbnails.test.ts` generates both faststart and moov-at-end MP4
samples with real ffmpeg and checks bounded admission, timeout recovery and
playlist rejection. The business suite verifies fingerprint hash reuse and
invalidation, cached scan/upload fencing, X-Accel/no Node reads and HTTP fallback
If-Range/limits/disconnect cleanup.
These checks are not production-host or full microservice E2E acceptance. Real
snapshot/resource verification and service-host acceptance remain required.
