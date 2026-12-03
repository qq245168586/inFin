# Prepare an isolated local and OSS resource tree

This is an explicitly authorized resource-copy helper, not a deployment tool. It
never changes captured JSON, production media/APKs, source permissions, object
URLs/storage fields or service state. It never writes to OSS. It creates only a
NEW private directory and reads the fixed captured snapshot, not live db.json.
It does not generate or approve history exceptions. The main operator uploads and
runs it; local tests use synthetic files and HTTP transport fixtures, not real OSS.

## Server input and command

Use an existing private config file (0600), for example:

```json
{
  "snapshotPath": "/var/tmp/infini-pg-source-20261203-01/db.json",
  "sourceRoot": "/var/lib/infini",
  "outputDirectory": "/var/tmp/infini-pg-resources-prepared-20261203-01",
  "allowOrigin": "https://console-background.oss-cn-shanghai.aliyuncs.com",
  "localOrigins": [],
  "concurrency": 2,
  "retries": 2,
  "timeoutMs": 30000,
  "totalByteLimit": 1073741824,
  "maxObjectBytes": 16777216
}
```

```sh
node tools/migration/postgres-prepare-resources.mjs prepare /PRIVATE/prepare-resources-input.json
```

Choose a new output name for every run. Existing directories are rejected; the
helper never overwrites prior captures/reports or cleans another run. Output root,
resource directories and audit directory are 0700; files 0600. Do not commit or
publish output: the byte-identical private snapshot still contains sensitive data.

No environment keys, OSS SDK credentials, server authorization headers, cookie
jar, proxy agent or signed credentials are imported. Only the exact confirmed HTTPS
origin above is accepted, and the config must explicitly opt in. GET uses verified
TLS, Accept-Encoding identity, no redirects, no Range. URL userinfo, control bytes,
fragments, non-HTTPS, other origins and invalid metadata fail before downloading.
An existing source query string is not printed; the helper never creates signatures.
Private objects requiring additional credentials fail closed with their HTTP status
category; do not loosen this tool to inherit production credentials.

## Identity, bytes and limits

- Local media/APK mappings reuse the exact catalog/local-route audit. Stable file
  descriptors are copied to new files; source and written SHA256/size must match.
- Only `media[].storage === "oss"` enters the remote plan. Each record needs an
  exact URL at the allowed origin, safe catalog filename, 64-hex SHA256 and integer
  sizeBytes. A full GET stream must match both declared size and SHA256; a matching
  filename, ETag or successful HEAD is not proof.
- Remote data goes to `resources/oss/<source-index>-<sha256>`, never into production
  media and never masquerades as `storage: local`. The explicit manifest maps the
  original source pointers to these validated backup bytes. Source metadata and
  the `url` used by clients remain byte-for-byte unchanged.
- Nested action/course references require exact catalog URL identity, or an
  unambiguous catalog filename for a filename field. Conflicting size/checksum or
  duplicate URL with different content is rejected. No remote URL basename guessing.
- Same exact URL with identical checksum/size can share one GET/file. Statistics
  count unique downloaded URL objects, not every nested pointer or repeated row.
- At most 2 workers; at most 2 retries (3 total attempts) only for transient network
  reads, timeouts, HTTP 429/5xx. Redirects, other statuses, checksum/size errors and
  unexpected compression are not retried. Each attempt has a total timeout, including
  stalled headers/body. Partial `.part` files are removed on failure.
- A shared 1 GiB maximum counts copied local bytes plus received remote body chunks
  across all attempts, including failed reads. Both declared total and runtime
  counters are checked. Requests stop taking new work on failure; already-running
  workers finish/timeout and are awaited. Limits may be reduced, never raised over
  concurrency 2/retries 2/total 1 GiB. Audit/hash rereads and kernel network buffers
  are not represented as copied-byte counts.

The operator observed 181 local media + 52 APKs = 521,539,440 bytes and 352 OSS
records = 269,936,852 bytes, largest 3,841,530 bytes. Expected unique resource bytes
are about 791,476,292 (~755 MiB), before any exact-URL deduplication. These are input
observations, not hardcoded pass criteria. Actual output is recounted. Retry traffic
uses the remaining budget. Later acceptance makes resource backup and restore trees,
so budget for additional copies plus PG dumps; this helper's limit is not a total
disk-capacity guarantee for the later acceptance run.

## Outputs and handoff

Only a successful full run emits:

- `db.json`: byte-identical copy of the original captured snapshot.
- `resources/`: all validated original local bytes plus explicit OSS copies.
- `resource-manifest.json`: native acceptance schemaVersion/sourceSha256/files
  [{path,sizeBytes,sha256,pointers}], with complete pointer coverage.
- `resource-provenance.json`: local path hashes and remote source URL hashes,
  catalog pointers, attempts, verification timestamps, full-GET/private-file proof.
- `resource-input.json`: snapshotPath, expectedSourceSha256, resourceRoot and
  resourceManifestPath for a NEW acceptance input. This is an input fragment, not
  a replacement for reviewed history/exception/cutoff/artifactDirectory settings.

Every run after output creation writes `report.json` with passed/failed status,
counts/bytes/limits and safe error code. `local-audit/` retains the initial local-only
analysis; its OSS unresolved entries are expected and are superseded only by the
final complete manifest. Top-level `unresolved.json` is the remaining coverage gap;
nonempty gaps prevent copying/downloading. A failed remote object also writes
`resource-failure.json` with private identity hashes/pointers, never credentials.
Completed files may remain after failure for operator inspection, but no passing
manifest is emitted for integrity/download failure. Do not use partial output.

Stdout contains summary fields only. Exit 0 = preparation passed; exit 1 = failed
run with private report; exit 2 = invalid invocation/setup. All reports retain
`productionEligible:false`, `consistentCut:false`, `sourceMetadataChanged:false`,
`approvalsGenerated:false`. Never promote this to a frozen production cut or
automatic approval of schedule/playback exceptions.

The operator creates a new acceptance input using the four resource-input fields,
retains the exact captured source hash and separately reviewed historyPolicy,
historicalCoursesPath, exceptionManifestPath, cutoff and artifactDirectory. Existing
`verifyResourceManifest` accepts explicit OSS pointer-to-local-byte mappings and
will rehash/check every file again. No change to Dewey's acceptance/import is needed.
Resource preparation does not bypass its history or production authorization gates.

## Minimal separate upload tree

Preserve these relative paths, with a freshly generated SHA256 inventory:

```text
tools/migration/postgres-prepare-resources.mjs
tools/migration/postgres-resource-audit.mjs
tools/migration/postgres-server-rehearsal.mjs
apps/server/scripts/migration/audit-snapshot.mjs
```

Include this document for the operator. Node built-ins suffice; no npm install,
PG connection, TypeScript compiler or live application tree is needed. Do not
overlay an already verified validation bundle and reuse its old digest. This new
helper is separately uploaded; it is not claimed to be in Dewey's current bundle.

TDD tests were run red before implementation and green afterward. They include
actual acceptance manifest verification against synthetic copied files (no PG),
fake HTTPS response streams for status/timeout/retry/size/checksum tests and a
transport-options assertion for TLS/no ambient credentials. They do not claim a
real server download or real OSS endpoint test.

```sh
node --test tools/migration/postgres-prepare-resources.test.mjs
```
