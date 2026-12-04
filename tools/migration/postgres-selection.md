# PostgreSQL pre-import selection

This is an offline selection step, not an import, runtime JSON store, approval,
or production gate. The clarified selection scope is deleted courses and their
dependent historical schedules/playback, not all 186 sessions. Deleted means
the referenced course ID is absent from `courses`, not a status/name heuristic.
Implementing this tool does not authorize processing a real snapshot or import.
No real snapshot is processed by the unit tests.

## Default dry-run

Create a private input configuration with `snapshotPath` and an explicit fixed
`cutoff` (positive past Unix milliseconds). The snapshot is the existing legacy
JSON object containing all fourteen collections. Input paths resolve from the
working directory; absolute paths are recommended.

```sh
node tools/migration/postgres-selection.mjs /private/input.json /private/new-receipt.json
```

Default policy `preserve-all` keeps every record. The CLI reads the source only,
writes a new receipt with mode 0600, and prints counts only. It does not write
selected source data by default. Receipts contain private IDs, row hashes and
classification evidence: keep them outside Git, public artifacts and CI logs.
Do not put source values or receipts into LLM prompts for per-record review.

## Deleted-course history policy

```js
import { createHash } from 'node:crypto';
import {
  selectPostgresSource,
  DELETED_COURSE_HISTORY_POLICY
} from './postgres-selection.mjs';

const { selectedSource, receipt } = selectPostgresSource(snapshot, {
  policy: DELETED_COURSE_HISTORY_POLICY, // 'exclude-deleted-course-history-v1'
  cutoff: fixedPastUnixMilliseconds,
  expectedSourceSha256: createHash('sha256')
    .update(JSON.stringify(snapshot)).digest('hex')
});
```

The hash must bind the independently checked input; recomputing it from an
unexpected replacement snapshot is not provenance verification. `cutoff` and
the matching hash are mandatory. `exclusions` must be absent or empty: this
policy selects the complete defined scope, not a manual partial list.

- Keep every existing course, including any record with a deletion-like flag.
  Missing courses are already absent; no synthetic course is added or removed.
- Remove schedules referencing absent courses only when strict zoned ISO
  `beginTime` is before midnight of the cutoff's Beijing (UTC+08:00) calendar day.
  Today is never historical, even when its begin time is before cutoff. Invalid,
  today or future orphan schedules reject the entire call. Missing/invalid
  schedule course IDs and ambiguous course/removal IDs also reject it.
- When a schedule has an `endTime` field, it must be strict zoned ISO, at or
  after `beginTime`, and strictly before cutoff. Empty/null/invalid, reversed,
  ongoing or future end times reject the call. An absent field is permitted.
- Remove playback referencing an absent course OR a removed schedule only if
  `terminal-snapshot-v3` classifies it eligible. Active/current-referenced,
  nonterminal or invalid/nonpast evidence rejects the entire call.
- Keep unrelated namespace-only anomalies, unrelated missing-schedule playback,
  and course mismatches where both courses exist. Keep all other collections,
  IDs, fields and array order. Live-course future schedules remain unchanged.

No expected row count is used. Zero matching rows is a valid no-op. Recursive
reference audit examines every retained row, including nested arrays/objects.
Known names are case-insensitive, ignore `_`/`-`, and end in `course`, `schedule`
or `session` plus optional `Id`, `Ids`, `s`, `Ref(s)` or `Reference(s)`. This covers
`currentSessionId`, `playbackSessionId`, `source_course_id`, and nested
`courses: [{ id: ... }]`. Under a recognized reference field, scalar values and
object keys/values are conservatively checked. References to candidate deleted
course IDs, removed schedule IDs or removed playback IDs reject the call with
`RETAINED_REFERENCE_TO_REMOVED_HISTORY`; nothing is rewritten. Unknown naming
and opaque strings are not interpreted, so independent import audits remain
mandatory. References only inside removed records do not block selection.

Receipt `removed` entries, in collection/source ordinal order, have exactly:

```js
{ collection, ordinal, sourceId, sourceRecordSha256, reason }
```

`ordinal` is zero-based in the original collection, `sourceId` retains its JSON
type, and the hash is SHA256 of `JSON.stringify(originalRow)`. Reasons are
`PAST_BEIJING_DAY_DELETED_COURSE`, `TERMINAL_DELETED_COURSE`, or
`TERMINAL_REMOVED_SCHEDULE` (missing-course reason wins when both apply).
The receipt also includes `beijingDayStartMs` and
`referenceAudit: 'passed-known-names-recursive-v1'`. Existing counts, source
hashes, v3 decisions and non-production flags remain available. `decisions`
contains the original playback classification, not schedule decisions; use
`removed` for the exact selection ledger.

## Legacy explicit exclusion

Only after separate human clarification/authorization, supply all of:

- `policy`: `exclude-eligible-terminal-anomalies-v1`.
- `expectedSourceSha256`: the exact original parsed snapshot hash.
- `exclusions`: a nonempty explicit array of `{ ordinal, sourceId,
  sourceRecordSha256 }`, bound to original playback-session array positions,
  original typed IDs and exact record hashes.

There is no wildcard, automatic candidate selection, count-based rule or
approval generator. Eligibility is necessary but is not authorization. The
caller is responsible for obtaining authorization before supplying exclusions.
The tool does not attest that such human authorization occurred.

Classification always reuses `classifyPlaybackHistory` with
`terminal-snapshot-v3`. Only anomalous, eligible historical terminal playback
records can be removed. Active/current-referenced/unqualified records, healthy
terminal records, ambiguous normalized IDs, stale source or row hashes, and
duplicate requests fail closed. One invalid request rejects the whole call.
All unrequested records remain, including unresolved anomalies. This legacy
policy never removes courses or schedules. The recursive retained-reference
audit also applies here. Its removal receipts now include
`collection: 'playbackSessions'` and
`reason: 'EXPLICIT_ELIGIBLE_TERMINAL_ANOMALY'` alongside the original identity.

## Downstream SQL integration

```js
import { selectPostgresSource } from './postgres-selection.mjs';
const { selectedSource, receipt } = selectPostgresSource(snapshot, options);
// Pass selectedSource to a separately authorized SQL import pipeline.
// Retain receipt privately and independently run all import validation gates.
```

The function performs no I/O and returns a detached source object. All remaining
fields, typed IDs, object field order and array order are preserved. Selection
is repeatable for identical valid JSON inputs, fixed past cutoff and options;
the existing classifier checks cutoff against the current clock. The receipt
binds original and selected `SHA256(JSON.stringify(parsedSnapshot))` hashes and
each removed original ordinal/ID/record hash. CLI receipts additionally bind the
raw original file bytes. These hashes are integrity bindings, not signatures or
proof of source authenticity. Original whitespace is not part of the parsed hash.

Only an explicit `--selected-output /private/new-selected.json` argument writes
the selected snapshot (0600, exclusive creation). This is a migration artifact,
not a runtime JSON backend. Existing files and symlinks are never overwritten.
Output paths must differ from source/config paths. If writing optional selected
output fails, the receipt may already exist; do not treat it as an import success.
Failures exit 2; successful selection exits 0, which does not authorize import,
waive other audit issues, or imply production readiness.

## Tests

```sh
node --test tools/migration/postgres-selection.test.mjs
node --test tools/migration/*.test.mjs
```

Tests use synthetic sources and temporary private outputs only. They cover the
default keep-all path, explicit identity binding, deterministic preservation,
atomic refusal, v3 clock evidence, current references, malformed input and CLI
write boundaries. No database is contacted and no production approval is created.
