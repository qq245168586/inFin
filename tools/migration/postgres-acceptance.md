# Server-local PostgreSQL rehearsal

## Legacy Client Preservation

New artifacts after 05 preserve missing/null/falsy Bearer session clients as SQL
NULL and preserve their original source shape in protected fields. They no longer
silently bind these sessions to editor-web. Readback verifies the typed NULL as
well as original fields; bound sessions retain their existing client. New empty
rehearsal databases use the corrected fresh DDL. Do not infer that any previously
imported editor session was unbound; re-import the original capture into a fresh
target. This change does not modify historical source JSON or grant a new client.

## Reviewed Terminal History

### Explicit v3 Automatic-End Followup

08 adds opt-in `"historyPolicy":"terminal-snapshot-v3"`; v1/v2 receipts and
rules are unchanged. Use a NEW audit input against the same immutable capture
and cutoff. Audit needs no approval and prints only aggregate counts, including
`automaticEndFollowups`. Import still requires genuine exact-record approvals.

core.ts materializePlaybackSession automatically ends a RUNNING session once
elapsed time reaches its duration, increments version, and does not append a
command log. tv-store.ts updatePlaybackSessionState accepts a new end/terminate
command on an already terminal session: it logs the unchanged state/version,
then updates updatedAtMs/updateTime without changing the original end fields.
Consequently a later numeric update does not disprove the original end samples.

v3 adds ONLY the complete three-log, unpaused path: preview/PREVIEW/version1,
start/RUNNING/version2, then end-or-terminate/ENDED/version3; resultVersion must
match each version, IDs must be nonempty/distinct, lastCommandId must match, and
the row must still be ENDED/version3. Positive integral duration and elapsed time
must prove automatic completion. Both pause fields must be zero. Recorded start
delay must be in [4000,30000]; creation, preview, inferred start command, start log,
scheduled start and numeric end must be chronologically ordered. It also requires
`endedAtMs < endTimeMs <= updatedAtMs <= lastLogTime <= updateTimeMs < cutoff`.
These are writer-order bounds, not an arbitrary tolerance fitted to server data.
Missing/truncated/contradictory logs, invalid duration, active/current references,
other terminal timestamps or impossible ordering stay rejected. Other paused or
multi-command workflows are not newly supported. The report preserves every
original field and records elapsed/duration/update deltas plus a log fingerprint;
it does not expose command IDs in stdout or claim logs prove historical truth.
Human review remains required even for writer-consistent records.

Tests execute the actual old writer/materializer with independent clock ticks,
then reject illegal durations and mutated evidence. Synthetic reviewed v3 history
also passes full-field five-database import, pg_dump/restore and cleanup tests.

### Explicit v2 Writer-Clock Semantics

Select `"historyPolicy":"terminal-snapshot-v2"` in a NEW audit/rehearsal input to
use the following rules. v1 and its old receipts remain unchanged. SourceAudit
honors the selected version and prints only aggregate historySummary: candidate,
eligible/rejected counts, reason counts, countdown/sample counts and delta ranges.
All source identities and full evidence remain in the private report. No rule
generates human approvals or changes any source timestamp.

Evidence in the original JSON writer:
- tv-store.ts updatePlaybackSessionState samples Date.now() into nowMs. start
  computes startDelayMs=max(4000,min(30000,requested+1000)), then stores
  serverStartAtMs=nowMs+startDelayMs. terminate is allowed before that deadline.
- The terminal branch stores endTime=nowIso(), terminal numeric timestamp=nowMs,
  then updatedAtMs=nowMs and updateTime=nowIso(). core.ts nowIso independently
  returns new Date().toISOString(). Automatic materialization uses the same
  numeric-sample/endTime/updateTime sequence. Equality of independent samples
  is therefore not a valid invariant.

v2 permits a future start ONLY for TERMINATED records with integer recorded delay
in [4000,30000], 0 < serverStartAtMs-terminalAtMs <= startDelayMs, and
createdAtMs <= serverStartAtMs-startDelayMs <= terminalAtMs. It records the original
delay and derived command-time evidence; it does not overwrite serverStartAtMs.
ENDED-before-start, missing/out-of-range delay, malformed fields and impossible
creation order remain rejected. Active/current-referenced sessions remain blocked.

For differing endTime/numeric terminal samples, v2 requires strictly parsed times,
terminalAtMs < endTimeMs <= updateTimeMs < cutoff AND updatedAtMs===terminalAtMs.
This is a per-record recorded-sample bound, NOT an arbitrary N-ms grace window.
The old code proves no universal maximum pause between Date.now() and new Date();
the tool does not invent one from the observed 1ms cases. Missing corroborating
metadata, backward time, endTime beyond updateTime, later numeric updates or
non-past upper bounds remain END_TIME_CONFLICT. The exact sample delta and upper
bound are recorded for genuine human review, bound by the original record hash.
Large recorded sample spans must not be mistaken for proof of a fast operation;
they remain visible to the reviewer and never receive automatic approval.

TDD executes the actual old writer functions with a controlled clock and synthetic
state, including independent 1/7/37ms ticks, countdown cancellation, legal later
end, and negative/boundary/missing-field cases. Real PG tests preserve original
countdown and unequal timestamp fields through import, all-field readback,
five-database delivery and pg_dump/restore. No source row is repaired to pass.

The default still rejects playback/course mismatch. The legacy saveSchedule
replaces a schedule's course under the same ID; preview captures courseId into
the playback record and does not rewrite it when that schedule changes. Therefore
equality with the CURRENT schedule is not a universal invariant for historical
terminal playback. This explains a possible mismatch, not the truth of any
specific source record. Source data must never be edited just to pass audit.

New rehearsal inputs may explicitly select `"historyPolicy":"terminal-snapshot-v1"`.
This is NOT automatic approval. The existing exceptionManifestPath must contain
genuine reviewer approvals bound to the exact captured source hash and cutoff.
The read-only source audit lists each mismatch's exact identity:
`{kind,sourceId,sourceRecordSha256,sessionCourseId,scheduleId,scheduleCourseId}`,
where kind is mismatch.playbackSessions.courseId. Only after actual approval may
the reviewer add approvedBy and reason and place that identity in approvals.
No tool populates either field. Existing orphan identities remain kind/sourceId;
65 historical schedules and duplicate package/name groups retain their existing
exact identity/evidence rules. A row with multiple anomalies requires approval
of EVERY anomaly, not just its mismatch. Invalid, duplicate, stale or widened
approvals fail the entire gate. Without opt-in, new mismatch approvals are invalid.

Even approved rows must pass program checks: ENDED/TERMINATED, strict positive
terminal timestamp before the original cutoff, no currentSessionId reference,
no contradictory opposite terminal timestamp, no malformed/conflicting endTime,
and valid chronology for supplied create/start/update timestamps. Scheduled start
may be later than termination (cancelled preview), so it is not used as proof of
an actual start. Missing/invalid or contradictory proof remains blocked.

Approved anomalous terminal rows are copied field-by-field into encrypted
migration_playback_history preservation in the coach database, never coach_sessions.
Typed headers retain source ID/ordinal/state/terminal time/namespace, policy,
anomaly kinds and the original record SHA256. Both mismatched course IDs remain
unchanged in the preserved source/history and schedule. No course, venue, active
session, package binding or command is fabricated. Other source rows are imported
normally. Raw source issue counts stay visible; policy-preserved counts and
remaining issues are reported separately. The receipt binds policy/cutoff/source
and approval-manifest hashes; restart and restore verify the original fields.

These archive rows are maintenance history, not newly exposed through runtime
history APIs. This phase claims lossless storage/readback, not public browse UI.
The added metadata DDL is for NEW empty rehearsal targets, never startup upgrade.
Use a newly built package; 04 cannot perform this policy. Online capture and
production eligibility remain false/blocked even after every reviewed row passes.

## Minimal Upload Bundle

Build with `node tools/migration/postgres-server-bundle.mjs /absolute/new-directory`.
The builder compiles TypeScript then copies only the dependency closure of the
offline adapters/config loader, the required DDL and migration mjs, and pinned
pure-JavaScript pg dependencies. Shared course-script logic is emitted as JS.
No Git, application TS, source maps, storage, snapshots, credentials, test files,
full project tree or tsx is included. Output is directory + tar.gz + printed
SHA256; BUNDLE-MANIFEST.json records every included file. This is not a release.

After uploading/extracting in a new private directory on the server, run:

```sh
node tools/migration/postgres-server.mjs verify-package
node tools/migration/postgres-server.mjs audit /server/private/audit-input.json /server/private/audit-report.json
```

The read-only audit needs no PostgreSQL environment, connection, preservation key
or approval manifest. Its input is `{ "snapshotPath": "/server/read-only/db.json",
"backupDirectory": "/server/read-only/backups", "cutoff": 1796256000000 }`.
backupDirectory is optional (db.*.json backup naming); historicalCoursesPath is
an alternative explicit array of archived courses. Evidence is ID/name/version
matched, never inferred from a course ID alone. Exit 1 means review is required,
exit 2 is invalid input/report error. The report is created exclusively with
0600 permissions; never overwrite earlier audit evidence. Keep it server-local.

ReviewItems enumerate exact duplicate groups/source IDs and each missing-course
schedule with its fingerprint/evidence match. Past orphan playback is also listed.
These are NOT approvals: no approvedBy/reason is generated. The reported 65 old
schedule references and 10 duplicate-name occurrences must be confirmed against
the actual snapshot; fixture tests are not evidence of production counts.
Only genuine reviewer decisions may enter the original exceptionManifest format;
the importer still independently enforces all exceptions, fields and resources.

Once review and resource inputs are valid, run the combined import/verify/restore
pipeline under OS user infini_pg_verify, with explicit environment:

```sh
INFINI_POSTGRES_HOST=/run/infini-pg-verify \
INFINI_POSTGRES_PORT=55439 \
INFINI_POSTGRES_USER=infini_pg_verify \
INFINI_POSTGRES_PASSWORD='' \
INFINI_POSTGRES_DATABASE=postgres \
INFINI_POSTGRES_TEST_ALLOW_CREATE=1 \
node tools/migration/postgres-server.mjs rehearse /server/private/rehearsal-input.json
```

Provide the preservation key/key ID through the approved private environment as
listed below. The OS user needs read-only snapshot/resource access, write access
to its private artifact directory, and isolated PG permission to create roles/DBs.
Do not relax production file permissions merely to make this command succeed.
PG17 pg_dump/pg_restore paths are explicit input fields. Node must support the
ES2022 modules used by the artifact (tested Node major recorded in its manifest).
This command creates then cleans the eleven rehearsal DBs; it does not retain
business databases for service cutover or restore arbitrary production archives.

This tool never downloads source JSON, changes existing business databases,
switches traffic, commits, or publishes. Run it on the authorized server beside a
read-only source snapshot and resource snapshot. Use an isolated PostgreSQL 17
instance and an existing private (0700) artifact directory. It creates random
infini_rehearsal_* staging, five owner and five restore databases, plus random
non-admin roles, then cleans only its own databases/roles in finally. Artifacts
remain private for inspection; they contain sensitive data. Never commit them.

## Inputs

The input JSON contains paths and expected hashes, not credentials:

```json
{
  "snapshotPath": "/authorized/snapshot/db.json",
  "expectedSourceSha256": "SHA256_OF_JSON_STRINGIFY_PARSED_SNAPSHOT",
  "resourceRoot": "/authorized/snapshot/resources",
  "resourceManifestPath": "/authorized/snapshot/resources-manifest.json",
  "artifactDirectory": "/authorized/private-artifacts",
  "pgDump": "/absolute/pg17/bin/pg_dump",
  "pgRestore": "/absolute/pg17/bin/pg_restore",
  "cutoff": 1796256000000
}
```

Optional historicalCoursesPath and exceptionManifestPath supply the explicit
historical-reference audit evidence consumed by postgres-import.mjs. Do not invent
approvals or a venue for old playback. All 14 collections must be represented;
unknown fields, original IDs, ordered grants, credentials and browser/Bearer
sessions are checked by the real domain importers and readback adapters.
Past terminal playback without a venue is encrypted field-by-field in the coach
migration history relation, not inserted as a live session or fabricated venue.
An active/malformed orphan is a blocking audit error.

Resource manifest format (paths relative to resourceRoot, no symlinks):

```json
{
  "schemaVersion": 1,
  "sourceSha256": "SAME_PARSED_SOURCE_SHA256",
  "files": [{
    "path": "media/example.mp4",
    "sizeBytes": 123,
    "sha256": "ACTUAL_FILE_SHA256",
    "pointers": ["/media/0/filename", "/media/0/url"]
  }]
}
```

Every nonempty URL/URI/filename/path/src/thumbnail/cover/avatar/logo/image field
needs an explicit JSON pointer mapping to local bytes. The tool does not fetch
URLs or guess path mappings. It checks SHA256, length, complete pointer coverage,
source asset checksum/size when present, and detects changes during hashing.
Unknown resource formats need an explicit reviewed mapping, not a silent skip.
Source hash encoding is JSON.stringify(parsedSnapshot); it is NOT the raw JSON
file hash used for legacy restore provenance.

## Command

Install the server's locked dependencies first. From the public checkout root:

```sh
node tools/migration/postgres-acceptance.mjs rehearse /authorized/private-input.json
```

Required explicit environment: INFINI_POSTGRES_HOST (Unix socket directory or
127.0.0.1/::1), INFINI_POSTGRES_PORT, INFINI_POSTGRES_USER,
INFINI_POSTGRES_PASSWORD (empty allowed only for the explicitly configured local
test instance), INFINI_POSTGRES_DATABASE, INFINI_POSTGRES_TEST_ALLOW_CREATE=1,
INFINI_PRESERVATION_KEY_HEX (64 hex), INFINI_PRESERVATION_KEY_ID.
Inject secrets through the approved environment/secret file, not command-line
arguments, Git or logs. Preserve the real encryption key separately from dumps;
a new random key is suitable only for synthetic fixtures.

## Evidence And Boundaries

Import runs empty-only in one staging transaction, including all-field readback;
duplicate/nonempty targets are rejected. Durable course reference reservations
are a separate explicit offline phase after import. Owner schemas are delivered
as public into five distinct databases with five non-admin roles, verified using
the actual owner process configuration loader and current DB/role/schema.

Typed SQL business writes commit in each isolated owner database. All five are
locked before exporting backup snapshots, with a shared acknowledged watermark.
PG17 custom dumps restore into five other fresh databases. Every table row and
sequence state is fingerprinted, acknowledged writes are verified, and new
post-restore writes are committed and read on new connections. Resources are
copied to a backup tree and restored to a distinct tree, with full hash checks
including an additional newly written asset. These are explicit SQL probes,
not a claim that authenticated HTTP/application/Broker suites ran here.

The result/report.json uses schemaVersion=1, backend=postgresql,
topology=five-databases, domains=[platform,course,coach,device,asset], plus:
- migration: fullSource/fieldReadback/resourceReadback/referenceClaims,
  serviceConfigurationVerified and distinctDatabases/distinctRoles.
- backupRestore: archives [{owner,path,sizeBytes,sha256}], fullDatabaseFingerprints,
  writeWatermark, acknowledgedBusinessWritesRestored/postRestoreBusinessWritesDurable,
  resourceBackupPath/resourceRestorePath/resourceManifestPath and probeAssetSha256.
- execution and cleanup: both must be passed. Failure cannot become success;
  cleanupRemaining, when present, names only this run's owned resources.

The tool deliberately keeps productionEligible=false, legacyJsonRestorable=false
and production-source-provenance/production-authorization in remainingGates.
It does not prove a production-consistent source snapshot, a legacy JSON restore,
the final artifact's identity, a running service topology, or authorization to
cut over. Operators must freeze/capture the real JSON/resources consistently on
the server and supply those separate gates. No production snapshot was used in
the local tests. Archives and reports are evidence, not a deployment executor.
