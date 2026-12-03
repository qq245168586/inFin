# Captured-source resource mapping audit

Run this helper on the server beside the already captured source, not live JSON.
It opens no database/network connection and never changes source bytes, file
permissions, services or the existing capture. Only a NEW private output directory
is created. The implementation uses Node built-ins and existing capture helpers;
it does not require pg, TypeScript, a package install or the acceptance runtime.

## Ready-to-run entry

Create an operator-owned 0600 config in a private directory. The confirmed capture
is `/var/tmp/infini-pg-source-20261203-01/db.json`; verify this actual file path
before running. Local resource root remains `/var/lib/infini`.

```json
{
  "snapshotPath": "/var/tmp/infini-pg-source-20261203-01/db.json",
  "sourceRoot": "/var/lib/infini",
  "outputDirectory": "/var/tmp/infini-pg-resources-20261203-01",
  "localOrigins": []
}
```

```sh
node tools/migration/postgres-resource-audit.mjs audit /PRIVATE/resource-audit-input.json
```

`outputDirectory` must not exist; choose a new suffix for every rerun. This is not
an instruction to overwrite the 03-01 capture or its resource manifest. Source
snapshots inside sourceRoot are rejected so the helper cannot accidentally read
`/var/lib/infini/db.json`. Output directories are 0700; files 0600. Existing source
mtime/ctime/mode/contents are unchanged; normal filesystem reads may affect atime.

If absolute local URLs occur in the snapshot, populate `localOrigins` with exact
operator-confirmed origins (scheme + host + optional port, no trailing slash).
No origin is inferred from source data: that could silently treat OSS as local.
Leave external origins unapproved. Supplying an origin permits parsing known local
HTTP paths; it never makes a network request, nor permits arbitrary remote paths.

## Exact matching policy

1. `media[].filename` identifies only the literal `media/<filename>`;
   `appPackages[].filename` identifies only `app-packages/<filename>`. No directory
   search, case folding, whitespace repair or basename extraction occurs.
2. Known HTTP routes are `/api/media/<encoded filename>` and
   `/api/app-packages/files/<encoded filename>`, also with the deployed `/infini`
   prefix. Decode exactly one filename component, matching the old HTTP handler.
   Slashes/backslashes, control bytes, dot/dot-dot and traversal are rejected.
   Queries do not change the resource addressed by these routes. Raw paths are
   checked before URL normalization could conceal traversal.
3. A catalog URL must agree with its filename and domain directory. URL-only
   records can use a recognized route. Nonlocal storage (`oss`, etc.), unapproved
   origins, unknown routes or disagreement leave the record unresolved.
4. Nested course/action/script resource pointers resolve only to these catalog
   anchors, by exact recorded value or a recognized local route to that same
   anchored path. Bare filenames must have one unambiguous catalog target. A
   local file with no catalog anchor is not silently added. All nonempty resource
   pointers counted by acceptance remain in scope, including unknown fields.
5. Read actual regular files with no-follow and before/after inode checks. Validate
   every source catalog checksum/sizeBytes that is present using acceptance's
   semantics. A conflicting catalog entry invalidates that path for nested users
   too. Re-read/hash each accepted path before reporting; changes fail that path.
   Symbolic links are rejected, including directory components.

This deliberately favors unresolved over false matches. It does not download OSS,
guess a CDN-to-local path, repair data, approve historical exceptions or bypass
acceptance coverage. The existing 65 orphan schedules, duplicate actions, orphan
playback and 58 playback course mismatches are outside this resource helper; they
remain blocked by their actual source-audit policies.

## New outputs and exit status

- `resource-manifest.json`: native acceptance schemaVersion/sourceSha256/
  files[{path,sizeBytes,sha256,pointers}]. Includes verified mappings only.
- `unresolved.json`: exact JSON pointer, value hash, reason and candidate paths;
  separate catalog issue pointers. Sensitive URL values are not duplicated.
  Inspect the existing private capture at these pointers when reviewing details.
- `resource-evidence.json`: per-file measured hashes/sizes and catalog pointers,
  including the failure reason. Hashes are computed once per unique path per pass.
- `report.json`: totals, reason counts, source raw and parsed hashes, completeness.

Stdout is summary JSON only: hashes/counts/reason counts, never source values,
private paths, filenames or signed URL credentials. Exit 0 means complete resource
mapping only; exit 1 means unresolved/catalog issues with reports retained; exit 2
means invalid configuration/captured-source change or other fatal failure, with a
generic stderr message and possibly an incomplete private output directory.
No passing result is inferred from exit 2.

All results retain `consistentCut:false` and `productionEligible:false`. This is
online isolated rehearsal preparation, not a multi-file frozen production cut.
The original 2064 pointer count is an observation supplied by the operator, not a
hardcoded expected count; this helper recounts the actual captured document.

For the next rehearsal create a NEW acceptance input JSON referring to the
unchanged captured snapshot and the new resourceManifestPath, preserving its
expectedSourceSha256/history/cutoff and reviewed exception inputs. resourceRoot
stays `/var/lib/infini`. Never replace missing entries with empty values or change
the captured source. Acceptance rechecks complete coverage and all bytes again.
Partial manifests remain rejected even when this helper writes them successfully.

## Upload closure and tests

Preserve these relative paths in a new private helper tree, with SHA256 inventory:

```text
tools/migration/postgres-resource-audit.mjs
tools/migration/postgres-resource-audit.md
tools/migration/postgres-server-rehearsal.mjs
apps/server/scripts/migration/audit-snapshot.mjs
```

Do not overlay/modify an already verified bundle and then reuse its old digest.
Dewey's separate current acceptance bundle is **04**, not the older 03 containing
AppleDouble entries: `outputs/postgres-server-bundle-20261203-04.tar.gz`, reported
SHA256 `3a254a5a77cab3eab92426531a824fb3a19ad746ffa17ab981aae4eebe5991e5`.
This resource helper is not claimed to be included in it. Its reported server
package validation does not imply that 58 playback mismatches were approved.

TDD: tests were run first with the module absent (red), then implemented (green).
Tests create only synthetic temporary files; contract test uses the installed
acceptance validator but opens no PostgreSQL connection:

```sh
node --test tools/migration/postgres-resource-audit.test.mjs tools/migration/postgres-server-rehearsal.test.mjs
```
