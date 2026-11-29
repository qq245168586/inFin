# Application runtime ports

Owner: `lib/application/runtime_ports.dart`, `schedule_codec.dart`, their two
application tests, and this document. No transport/runtime package ownership.

## Composition API

```dart
final identity = await AppRuntimePorts.loadIdentity(store, deviceId);
final adapter = AppRuntimePorts(
  store: store,
  gateway: gateway,
  mediaCache: mediaCache,
  deviceId: deviceId,
  appVersion: appVersion,
  platform: platform,
  clientId: clientId,
  now: DateTime.now,
  onSyncProgress: (completed, total) {},
);
final ports = adapter.ports;
```

`loadIdentity(JsonStore, String)` needs no configured endpoint. It creates a
cryptographically random pairing token only when identity is absent. It uses
`Random.secure()` and `PairingPolicy` to preserve the legacy format: exactly
eight uppercase hexadecimal characters (four random bytes / 32 bits). This is
legacy wire/UI parity, not a claim of high-entropy long-lived authentication.
Existing persisted tokens are retained. The same
store instance serializes identity load/create/save. `currentDeviceIdentity` is
nullable until instance `load()` completes. A single application-owned JsonStore,
MediaCache and adapter must own their respective private directories.

`registerBinding(DeviceBinding)` POSTs BindScreen and returns `HeartbeatResult`;
it does not persist binding. Parent checks authoritative response, then calls
`runtime.rebind(result.binding)` only after an accepted authoritative response.
For example, require `result.binding == requestedBinding` before applying the
requested binding; never apply an absent or different response implicitly.
`sendPresence()` sends an idle heartbeat using
the loaded identity, including while unbound; parent owns polling and lifecycle.
Both pairing methods return data only. Parent must discard results after a
configuration/binding generation changes and avoid overlapping pairing requests.
No production endpoint, credential or update policy is embedded here.

## Payload contract

`CourseRecord.contentChecksum` comes from `ScheduleFields.contentChecksum`.
The current-session field named `bundleChecksum` is this selected schedule's
content hash, not `ScheduleBundle.checksum` (the daily synchronization hash).
Runtime compares like scopes; missing/stale course hashes require a scoped
schedule fetch and matching content before playback. Original schedule JSON
retains this field across offline storage without a storage migration.

Each `CourseRecord.payload` retains original schedule fields (`course`,
`courseName`, `version`, `beginTime`, etc.) and additionally exposes:

- `BundleFields.courseScript`: normalized raw script, listing metadata applied.
- `BundleFields.coursePlan`: optional plan JSON, also attached as script plan.
- `ApplicationFields.payload`: original schedule JSON before normalization.
- `ApplicationFields.localMedia`: original source URL to verified private path.
- `ApplicationFields.mediaResources`: resource descriptors used for revalidation.
- `ApplicationFields.display`: normalized sets/work/rest/switch/port/leader.
- `ApplicationFields.logoUrl`: validated local logo path, otherwise empty.
- `ApplicationFields.startTime/date`: Shanghai wall time/date derived from UTC
  with `CoursePolicy.timeZoneOffsetMinutes`; wall time retains a UTC marker for
  timezone-independent field extraction, and is not a playback clock anchor.

The compiler consumes `courseScript` and substitutes only verified `localMedia`
paths. It must never play raw source URLs or treat an arbitrary local string in
the server script as a trusted filesystem path.

## Safety and lifetime

Runtime requests check `context.isCurrent` after asynchronous work and before
return/progress publication. Stale work throws `StaleRequestException`. Downloads
may finish into the content-addressed cache, but no stale course or media map is
published. Cache clear additionally invalidates/drains adapter media operations.

Call `clearMediaCache()` only after runtime and native playback stop. The method
awaits active adapter media operations before deleting the dedicated media root;
it never deletes identity or preferences. Offline schedules remain and become
not-ready until media is verified/downloaded again. Do not share this media root
with other application data or independent cache writers.

Offline snapshots are keyed and checked by namespace plus screen. Snapshot paths
and persisted readiness flags are ignored. URLs are resolved anew, cache filenames
derived, symlink files rejected, private-root containment checked, and MediaCache
recomputes hash/size. Only verified paths enter the rebuilt map. Screens 2/4 cache
images/logos but skip MP4, even if a caller accidentally asks for cache-required.

## Provenance and tests

Reference: legacy `TvScriptRepositoryCoreApi`, `TvScriptRepositoryAppPackages`,
`TvScriptRepositoryCourseParser` and `TvScriptRepositoryMediaCache`. Root-relative
media URLs resolve at the origin; API requests preserve the configured API prefix.
Listing description/topic/rotation override script fields; script name precedes
listing name. Direct schedule display fields precede direct course fields, then
nested schedule and nested course compatibility containers.

2026-11-19 verification:

- Initial eight tests ran with real behavioral Red (`UnimplementedError`) after
  fixing fake adapter setup. Expanded suite: 15/15 Green.
- Pairing format correction had its own Red (`^[0-9A-F]{8}$` rejected the prior
  Base64 token), followed by 15/15 Green with generated hex policy constants.
- Full root `flutter test --reporter expanded`: 85/85 passed before the isolated
  pairing-format correction; both owned test files reran successfully afterward.
- Scoped `flutter analyze` for the four owned Dart files: no issues.
- Full `flutter analyze`: 13 remaining brace-style infos in `tv_playback`
  codec/compiler/model, outside this adapter's ownership. No adapter findings.

The fake HTTP adapter observes `RequestOptions.uri`, including encoded query
parameters. Observed fixture requests include
`https://fixture.invalid/api/tv/daily-checksum?accountNamespace=venue&deviceId=DEVICE&screenNumber=1&date=2026-11-19&timeZone=Asia%2FShanghai`
and `https://fixture.invalid/api/tv/schedule-bundle?scheduleId=12`. No real HTTP
request, production endpoint or credential was used. Filesystem tests use isolated
IO temporary directories, including tamper, symlink, scope and cache-clear races.
