# Server-local source capture and rehearsal preparation

This is a read-only source preparation tool, not deployment or PostgreSQL
provisioning. It never starts/stops services, executes SQL/shell commands, changes
source permissions, fetches URLs or installs dependencies. It writes only a NEW
0700 output directory with 0600 files. The operator uploads and runs it; no
production execution is performed by its author. Alibaba Cloud Linux 4 is supported
by Node capabilities, with no Ubuntu/distribution check.

## Inputs and operation

Actual source root is `/var/lib/infini`: `db.json`, `media/`, `app-packages/`,
`backups/`. The output must be separate, for example a new directory below an
operator-created private `/var/tmp/infini-rehearsal/`. Existing output directories
are rejected, never reused/chmodded. Symlink components are rejected, including
the output parent. Use the real normalized absolute path on macOS test hosts.

Create a private config file (no credentials):

```json
{
  "mode": "online-snapshot-rehearsal",
  "sourceRoot": "/var/lib/infini",
  "outputDirectory": "/var/tmp/infini-rehearsal/capture-UNIQUE",
  "resourceMappings": [
    {"path":"media/EXACT_FILENAME.mp4","pointers":["/media/0/filename","/media/0/url"]},
    {"path":"app-packages/EXACT_FILENAME.apk","pointers":["/appPackages/0/filename"]}
  ]
}
```

Mappings are examples, NOT discovered source paths. Start with an empty array to
inventory unresolved pointers, then review the private captured JSON and produce
an exact mapping in a new run. Each pointer must refer to an actual nonempty
resource field. The tool never derives a filesystem path from a URL, basename,
percent-decoding or absolute source path. Only explicit paths below `media/` or
`app-packages/` are accepted. OSS resources need a separately authorized,
already-local, reviewed copy; this tool never downloads them. Signed URLs are not
printed or included as plaintext in resource review; their value hashes are shown.

```sh
node tools/migration/postgres-server-rehearsal.mjs prepare /PRIVATE/config.json
```

Exit 0: preparation has no unresolved audit/resources. Exit 1: review required,
private outputs retained. Exit 2: unsafe/invalid/changing input, no usable final
input produced; partial private output may remain for operator removal. No error
prints source values/credentials. Do not send captured JSON, course evidence or
raw backup files back to chat or Git. Access may update filesystem atime; this is
not an attempt to preserve atime by modifying source metadata.

## Capture and historical review

JSON is read from one opened regular inode with no-follow, bounded to 128 MiB,
strict UTF-8, identity/size/nanosecond mtime/ctime checks before and after reading.
The complete private snapshot is written to a 0600 temporary file, fsynced and
atomically renamed before scanning backups/resources. All audit/hash/count work
then uses those captured bytes, never a replacement live document.

Explicit `mode: "online-snapshot-rehearsal"` permits subsequent heartbeat atomic
renames of the live source. It does not require the live pathname to retain the
captured inode. Changes to the opened inode during reading still fail, including
an observed metadata change; this mode does not waive fstat stability. A later
live read is observational only: `sourceObservation` records a single sample and
0/1 observed hash changes, never source values. An unstable/unreadable later sample
is marked `unavailable`, zero successful samples and a null change count, not an
unchanged-source claim. This is not a count of all intervening heartbeats.

Default `mode: "freeze"` preserves the stricter behavior: both stable pathname
identity during reading and unchanged live raw hash after scanning are required.
It does not stop/freeze a writer itself and still cannot claim a production cut.
Both modes re-read/hash each mapped resource after scanning and reject changes;
the acceptance tool will independently verify resources again.
Raw bytes and JSON.stringify(parsedSnapshot) hashes are both recorded; original
JSON bytes/order/null/unknown fields are preserved. All fourteen arrays are
required. Resource bytes are streamed, not buffered or duplicated.

This detects ordinary concurrent writes and rename races; it does NOT lock the
writer, guarantee atomicity against an adversarial filesystem, or establish a
multi-file consistent cut. `consistentCut` and `productionEligible` stay false.
Only the main operator may arrange a write fence/snapshot for formal acceptance.
Resources remain at their original read-only paths and acceptance revalidates them
before copying. Allow disk space for later dumps and two resource trees; the
target's 22 GB free disk is not a capacity acceptance result.

Only regular `backups/db.*.json` files are scanned. Historical course records are
selected only for currently missing courses referenced by schedules, matching
the audit module's exact ID/name/version fingerprint. Other backup collections
(including passwords/sessions) are not copied. Matching records retain every
field and full-record hash. Multiple records with identical fingerprints but
different scripts remain separate evidence requiring review, not arbitrarily
chosen or reactivated. Future/invalid schedule times remain audit blockers even
if a backup matches. Missing backups/evidence never receive invented content.

`report.json` records audit issue counts and each deleted schedule reference with
matching record hashes; `backup-evidence.json` binds evidence to backup byte hashes.
`audit-review.json` lists issue collection pointers and exact duplicate package/name
groups with source IDs in original order; it contains review candidates, not approvals.
`exceptions.review.json` is the existing offline-rehearsal manifest shape with
`approvals: []`, always. Review duplicates/orphan history against the private
snapshot and `apps/server/scripts/migration/audit-snapshot.mjs` identity rules.
The human reviewer must explicitly supply approvedBy/reason and exact identities;
this tool neither fabricates approvals nor claims authority to approve. Matching
historical evidence alone never makes an orphan audit eligible.

## Acceptance handoff

`acceptance-input.json` (or blocked `acceptance-input.pending.json`) has the exact
input paths, expected parsed-source hash, cutoff, historicalCoursesPath and
exceptionManifestPath for `postgres-acceptance.mjs rehearse INPUT`. The manifest
format is schemaVersion/sourceSha256/files[{path,sizeBytes,sha256,pointers}].
The pending filename is not a bypass: acceptance independently rejects incomplete
coverage, invalid approvals or audit failures. After review, the operator supplies
reviewed inputs; do not edit a capture report to make it appear approved.

The generated input leaves pgDump/pgRestore at the acceptance tool's PATH defaults.
Set explicit PG17 binary paths there when PATH differs. PG settings and preservation
key belong in the existing private environment, never this config or CLI args.
This tool performs neither encryption-key provisioning nor database acceptance.

## Minimal upload bundle

For capture/audit only (Node built-ins, no npm install, PG or server startup),
preserve these relative paths in a private staging tree/archive:

- `tools/migration/postgres-server-rehearsal.mjs`
- `tools/migration/postgres-server-rehearsal.md`
- `apps/server/scripts/migration/audit-snapshot.mjs`

Generate a SHA256 inventory of those exact files with the existing release tooling,
record the final commit separately, and verify hashes after upload. Do not bundle
`db.json`, media, backups, `.env`, credentials, outputs, node_modules or Git history.
Do not overwrite the live application tree; extract into a new private directory.
This source-only mini-bundle is NOT the final runtime deployment artifact.

For subsequent actual PG acceptance, Dewey has supplied a separate compiled
validation bundle (not the three-file capture bundle):
`outputs/postgres-server-bundle-20261203-03.tar.gz`, SHA256
`93aee46f3cb1351d80a8c4388fe975fd2334188955923b1f25895ae805df3caa`.
This digest was locally rechecked; that is not server execution or final release
approval. Its manifest/compiled domain closure, DDL, shared modules and pure-JS pg
dependencies replace the need to upload a full TypeScript checkout for rehearsal.
It does NOT include this capture helper. Keep both deliveries separate and preserve
their relative layouts; never substitute the capture-only files for PG runtime.

From the separately extracted validation bundle root, the operator can run:

```sh
node tools/migration/postgres-server.mjs verify-package
node tools/migration/postgres-server.mjs audit /PRIVATE/acceptance-input.json /PRIVATE/new-audit-report.json
node tools/migration/postgres-server.mjs rehearse /PRIVATE/acceptance-input.json
```

The audit requires no PG/key environment, lists exact review identities and keeps
missing approvals blocked. Rehearsal still requires the explicitly isolated PG17
environment and preservation key described in `postgres-acceptance.md`. Follow
the main operator's provisioning instructions; this task does not change
`postgres-deployment/provision-rehearsal.sh` or remotely configure the instance.

Local tests (synthetic files only; the resource test uses the installed acceptance
module to verify the exact shared format, but opens no PG connection):

```sh
node --test tools/migration/postgres-server-rehearsal.test.mjs
```
