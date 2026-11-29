# Generated Protocol Definitions

Source: `contracts/tv_define.yaml`. Do not edit.

## Integration Interface

Package: `tv_contracts`, rooted at `contracts/`, with no Flutter, platform or hosted dependencies. Import `package:tv_contracts/tv_contracts.dart`. A sibling package at `packages/tv_core` uses the path dependency `../../contracts`. The public barrel exports `lib/src/tv_define.dart` and `lib/src/api_declarations.dart`. Java generation is retired; this Dart-only migration supersedes the earlier Java shared-core design.

Constant groups remain top-level classes. Endpoint classes retain the `Api` suffix, e.g. `CurrentSessionApi.path`, `.method`, `.queryAccountNamespace`. Public headers use `ApiHeaders.client`; `ApiDeclarations.currentSession` remains a path alias. Enum members retain the `value` prefix, e.g. `MqttMessageType.valueStartCourse`. Enums expose `wireValue` and nullable `fromWire`; unknown and null inputs return null, never START/RUNNING. Numeric declarations are Dart integers and lists are const/unmodifiable. Wire values and public Dart names are unchanged.

Environment declarations expose only `EnvKey` names; validation rules are in the manifest. Runtime injection/validation, topic scope validation, DTO parsing, identity authorization, HTTP/MQTT transport, platform wiring and device tests belong to consuming layers and are not implemented here. Pairing retain remains an observed library default requiring adapter verification. No production endpoints or credentials are included.

## Known Adapter Constraint: API Base Path

Endpoint `.path` values still start with `/`. Resolving one against a configured API base URI can discard a path prefix such as `/infini/api/`. Dart compilation and declaration fixtures do not prove correct HTTP URL construction. The consuming adapter must preserve the configured prefix centrally and test the received path and encoded query parameters with a fake transport/server. No URL builder, runtime or transport is implemented here.

Gate commands: `node tools/define/generate.mjs --check`, `node tools/define/lint.mjs`, `node --test tests/define/define.test.mjs`. Generation writes only `contracts/pubspec.yaml`, `contracts/lib/` and `contracts/generated/`; the YAML source, schema and Pub metadata are preserved. Check mode rejects stale Java/old Dart output, missing package files and content drift. Tests compile and execute a clean path-dependent consumer as a native executable and JavaScript without Java or Flutter.

Production lint includes `packages/*/lib` (one package-directory wildcard), not `packages/*/test`. Generated declarations and the explicitly listed bridge bindings are excluded; an arbitrary production folder named test, fixtures or generated is not exempt. Retiring `native/` Java sources are outside this Dart-core gate and remain coordinator-owned until removal; Android production adapters remain scanned. Lint tokenizes comments/literals but is not a full AST/dataflow proof.

## Lexical Lint Scope and Review Policy

- Detection is catalog-based lexical matching in configured roots/extensions, excluding explicitly registered paths. The scanner is not a complete parser for Java, Kotlin, Dart or JavaScript, and does not resolve types, units, ownership or expression semantics. A passing gate means no matching literals were found in that scanned scope, not that production code contains no magic values.
- False positives: unrelated meanings can share a numeric value. A screen/layout count of 3 may match the HTTP retry-attempt value 3. The reported defineId is a catalog match, not evidence of semantic equivalence; when several definitions share a value, the current map reports the last matching definition. String/key matches can likewise have unrelated meanings.
- False negatives: new unregistered numbers, states, keys or routes are generally not detected (known MQTT/header prefix checks are limited exceptions). Split strings, computed expressions, language-specific literal syntax, meaningful zero/one, excluded files and unconfigured roots/extensions are not exhaustively covered. Source inventory, semantic review and independent behavioral fixtures remain required.
- Never replace a literal with an unrelated generated constant merely to silence lint. For Dart migration, identify the legacy source path/symbol, behavior, unit, owning feature, consumers, compatibility constraints and independent expected value. Reuse a definition only when meaning and ownership agree; otherwise request a distinct source-backed definition even if its value equals another constant. Add its test first and regenerate through the normal gate.
- Do not exempt a whole feature to suppress false positives. A legitimate non-business literal or library-owned constant requires a reviewed disposition. Exclusions match directory prefixes with optional single-directory wildcards, not individual expressions; request a tested lint refinement when a narrow exception cannot be expressed.

## APP-RUNTIME-DEFAULTS-ROUND-TRIP-DIVISOR

```json
{
  "unit": "count",
  "source": "round-trip sampling has two one-way legs",
  "consumers": [
    "SharedDartProtocolAdapters",
    "ContractTests"
  ],
  "compatibility": "Preserve wire values; unknown/missing values must not trigger playback. No credentials or endpoints.",
  "sensitive": false,
  "featureIds": [
    "FEAT-TV-DEFINE"
  ],
  "testIds": [
    "DEFINE-01",
    "DEFINE-02",
    "DEFINE-05"
  ],
  "defineId": "APP-RUNTIME-DEFAULTS-ROUND-TRIP-DIVISOR",
  "symbol": "RuntimeDefaults.roundTripDivisor",
  "kind": "integer",
  "value": 2,
  "description": "round-trip sampling has two one-way legs"
}
```

## APP-CONFIG-API-FALLBACK

```json
{
  "unit": "none",
  "source": "Application connection configuration",
  "consumers": [
    "SharedDartProtocolAdapters",
    "ContractTests"
  ],
  "compatibility": "Preserve wire values; unknown/missing values must not trigger playback. No credentials or endpoints.",
  "sensitive": false,
  "featureIds": [
    "FEAT-TV-DEFINE"
  ],
  "testIds": [
    "DEFINE-01",
    "DEFINE-02",
    "DEFINE-05"
  ],
  "defineId": "APP-CONFIG-API-FALLBACK",
  "symbol": "ApplicationFields.apiFallback",
  "kind": "string",
  "value": "apiFallback",
  "description": "Explicit HTTPS backup origin in private configuration; never guessed"
}
```

## APP-CONFIG-MQTT-FALLBACK

```json
{
  "unit": "none",
  "source": "Application connection configuration",
  "consumers": [
    "SharedDartProtocolAdapters",
    "ContractTests"
  ],
  "compatibility": "Preserve wire values; unknown/missing values must not trigger playback. No credentials or endpoints.",
  "sensitive": false,
  "featureIds": [
    "FEAT-TV-DEFINE"
  ],
  "testIds": [
    "DEFINE-01",
    "DEFINE-02",
    "DEFINE-05"
  ],
  "defineId": "APP-CONFIG-MQTT-FALLBACK",
  "symbol": "ApplicationFields.mqttFallback",
  "kind": "string",
  "value": "mqttFallback",
  "description": "Explicit WSS backup origin in private configuration; never guessed"
}
```

## APP-COURSE-ROTATION-TYPES

```json
{
  "unit": "none",
  "source": "Original Android course script parsing",
  "consumers": [
    "SharedDartProtocolAdapters",
    "ContractTests"
  ],
  "compatibility": "Preserve wire values; unknown/missing values must not trigger playback. No credentials or endpoints.",
  "sensitive": false,
  "featureIds": [
    "FEAT-TV-DEFINE"
  ],
  "testIds": [
    "DEFINE-01",
    "DEFINE-02",
    "DEFINE-05"
  ],
  "defineId": "APP-COURSE-ROTATION-TYPES",
  "symbol": "CoursePolicy.allowedRotationTypes",
  "kind": "stringList",
  "value": [
    "REGION",
    "LANE",
    "SNAKE"
  ],
  "description": "Allowed course rotation modes; preserve current Android compatibility order"
}
```

## APP-DIAGNOSTIC-POLICY-ID-ENTROPY-BYTES

```json
{
  "unit": "count",
  "source": "256-bit random diagnostic id seed",
  "consumers": [
    "SharedDartProtocolAdapters",
    "ContractTests"
  ],
  "compatibility": "Preserve wire values; unknown/missing values must not trigger playback. No credentials or endpoints.",
  "sensitive": false,
  "featureIds": [
    "FEAT-TV-DEFINE"
  ],
  "testIds": [
    "DEFINE-01",
    "DEFINE-02",
    "DEFINE-05"
  ],
  "defineId": "APP-DIAGNOSTIC-POLICY-ID-ENTROPY-BYTES",
  "symbol": "DiagnosticPolicy.idEntropyBytes",
  "kind": "integer",
  "value": 32,
  "description": "256-bit random diagnostic id seed"
}
```

## APP-DIAGNOSTIC-POLICY-BYTE-VALUES

```json
{
  "unit": "count",
  "source": "Diagnostic file identity",
  "consumers": [
    "SharedDartProtocolAdapters",
    "ContractTests"
  ],
  "compatibility": "Preserve wire values; unknown/missing values must not trigger playback. No credentials or endpoints.",
  "sensitive": false,
  "featureIds": [
    "FEAT-TV-DEFINE"
  ],
  "testIds": [
    "DEFINE-01",
    "DEFINE-02",
    "DEFINE-05"
  ],
  "defineId": "APP-DIAGNOSTIC-POLICY-BYTE-VALUES",
  "symbol": "DiagnosticPolicy.byteValueCount",
  "kind": "integer",
  "value": 256,
  "description": "Possible values of each secure random diagnostic ID byte"
}
```

## APP-DIAGNOSTIC-POLICY-FILENAME-ID-GROUP

```json
{
  "unit": "count",
  "source": "NDJSON filename regex capture index for log id",
  "consumers": [
    "SharedDartProtocolAdapters",
    "ContractTests"
  ],
  "compatibility": "Preserve wire values; unknown/missing values must not trigger playback. No credentials or endpoints.",
  "sensitive": false,
  "featureIds": [
    "FEAT-TV-DEFINE"
  ],
  "testIds": [
    "DEFINE-01",
    "DEFINE-02",
    "DEFINE-05"
  ],
  "defineId": "APP-DIAGNOSTIC-POLICY-FILENAME-ID-GROUP",
  "symbol": "DiagnosticPolicy.filenameIdGroup",
  "kind": "integer",
  "value": 2,
  "description": "NDJSON filename regex capture index for log id"
}
```

## APP-PAIRING-POLICY-TOKEN-ENTROPY-BYTES

```json
{
  "unit": "count",
  "source": "legacy readOrCreatePairToken eight uppercase hex digits, Random.secure",
  "consumers": [
    "SharedDartProtocolAdapters",
    "ContractTests"
  ],
  "compatibility": "Preserve wire values; unknown/missing values must not trigger playback. No credentials or endpoints.",
  "sensitive": false,
  "featureIds": [
    "FEAT-TV-DEFINE"
  ],
  "testIds": [
    "DEFINE-01",
    "DEFINE-02",
    "DEFINE-05"
  ],
  "defineId": "APP-PAIRING-POLICY-TOKEN-ENTROPY-BYTES",
  "symbol": "PairingPolicy.tokenEntropyBytes",
  "kind": "integer",
  "value": 4,
  "description": "legacy readOrCreatePairToken eight uppercase hex digits, Random.secure"
}
```

## APP-PAIRING-POLICY-BYTE-VALUE-COUNT

```json
{
  "unit": "count",
  "source": "one random byte values",
  "consumers": [
    "SharedDartProtocolAdapters",
    "ContractTests"
  ],
  "compatibility": "Preserve wire values; unknown/missing values must not trigger playback. No credentials or endpoints.",
  "sensitive": false,
  "featureIds": [
    "FEAT-TV-DEFINE"
  ],
  "testIds": [
    "DEFINE-01",
    "DEFINE-02",
    "DEFINE-05"
  ],
  "defineId": "APP-PAIRING-POLICY-BYTE-VALUE-COUNT",
  "symbol": "PairingPolicy.byteValueCount",
  "kind": "integer",
  "value": 256,
  "description": "one random byte values"
}
```

## APP-PAIRING-POLICY-HEX-RADIX

```json
{
  "unit": "count",
  "source": "hexadecimal pair token",
  "consumers": [
    "SharedDartProtocolAdapters",
    "ContractTests"
  ],
  "compatibility": "Preserve wire values; unknown/missing values must not trigger playback. No credentials or endpoints.",
  "sensitive": false,
  "featureIds": [
    "FEAT-TV-DEFINE"
  ],
  "testIds": [
    "DEFINE-01",
    "DEFINE-02",
    "DEFINE-05"
  ],
  "defineId": "APP-PAIRING-POLICY-HEX-RADIX",
  "symbol": "PairingPolicy.hexRadix",
  "kind": "integer",
  "value": 16,
  "description": "hexadecimal pair token"
}
```

## APP-PAIRING-POLICY-HEX-BYTE-DIGITS

```json
{
  "unit": "count",
  "source": "two hex digits per byte",
  "consumers": [
    "SharedDartProtocolAdapters",
    "ContractTests"
  ],
  "compatibility": "Preserve wire values; unknown/missing values must not trigger playback. No credentials or endpoints.",
  "sensitive": false,
  "featureIds": [
    "FEAT-TV-DEFINE"
  ],
  "testIds": [
    "DEFINE-01",
    "DEFINE-02",
    "DEFINE-05"
  ],
  "defineId": "APP-PAIRING-POLICY-HEX-BYTE-DIGITS",
  "symbol": "PairingPolicy.hexByteDigits",
  "kind": "integer",
  "value": 2,
  "description": "two hex digits per byte"
}
```

## APP-PLAYBACK-POLICY-BINARY-SEARCH-DIVISOR

```json
{
  "unit": "count",
  "source": "upper-mid binary search splits interval in half",
  "consumers": [
    "SharedDartProtocolAdapters",
    "ContractTests"
  ],
  "compatibility": "Preserve wire values; unknown/missing values must not trigger playback. No credentials or endpoints.",
  "sensitive": false,
  "featureIds": [
    "FEAT-TV-DEFINE"
  ],
  "testIds": [
    "DEFINE-01",
    "DEFINE-02",
    "DEFINE-05"
  ],
  "defineId": "APP-PLAYBACK-POLICY-BINARY-SEARCH-DIVISOR",
  "symbol": "PlaybackPolicy.binarySearchDivisor",
  "kind": "integer",
  "value": 2,
  "description": "upper-mid binary search splits interval in half"
}
```

## APP-SCHEDULE-FIELDS-TYPES

```json
{
  "unit": "none",
  "source": "Independent playback plan v1 / TvScriptRepositoryAppPackages display compatibility",
  "consumers": [
    "SharedDartProtocolAdapters",
    "ContractTests"
  ],
  "compatibility": "Preserve wire values; unknown/missing values must not trigger playback. No credentials or endpoints.",
  "sensitive": false,
  "featureIds": [
    "FEAT-TV-DEFINE"
  ],
  "testIds": [
    "DEFINE-01",
    "DEFINE-02",
    "DEFINE-05"
  ],
  "defineId": "APP-SCHEDULE-FIELDS-TYPES",
  "symbol": "ScheduleFields.types",
  "kind": "key",
  "value": "types",
  "description": "ScheduleFields types canonical definition."
}
```

## APP-SCHEDULE-FIELDS-COURSE-TYPES

```json
{
  "unit": "none",
  "source": "Independent playback plan v1 / TvScriptRepositoryAppPackages display compatibility",
  "consumers": [
    "SharedDartProtocolAdapters",
    "ContractTests"
  ],
  "compatibility": "Preserve wire values; unknown/missing values must not trigger playback. No credentials or endpoints.",
  "sensitive": false,
  "featureIds": [
    "FEAT-TV-DEFINE"
  ],
  "testIds": [
    "DEFINE-01",
    "DEFINE-02",
    "DEFINE-05"
  ],
  "defineId": "APP-SCHEDULE-FIELDS-COURSE-TYPES",
  "symbol": "ScheduleFields.courseTypes",
  "kind": "key",
  "value": "courseTypes",
  "description": "ScheduleFields courseTypes canonical definition."
}
```

## APP-SCHEDULE-DISPLAY-ALIASES-SET

```json
{
  "unit": "none",
  "source": "Independent playback plan v1 / TvScriptRepositoryAppPackages display compatibility",
  "consumers": [
    "SharedDartProtocolAdapters",
    "ContractTests"
  ],
  "compatibility": "Preserve wire values; unknown/missing values must not trigger playback. No credentials or endpoints.",
  "sensitive": false,
  "featureIds": [
    "FEAT-TV-DEFINE"
  ],
  "testIds": [
    "DEFINE-01",
    "DEFINE-02",
    "DEFINE-05"
  ],
  "defineId": "APP-SCHEDULE-DISPLAY-ALIASES-SET",
  "symbol": "ScheduleDisplayAliases.set",
  "kind": "stringList",
  "value": [
    "set",
    "Set",
    "setText",
    "SetText",
    "manualSet",
    "scheduleSet"
  ],
  "description": "ScheduleDisplayAliases set canonical definition."
}
```

## APP-SCHEDULE-DISPLAY-ALIASES-WORK

```json
{
  "unit": "none",
  "source": "Independent playback plan v1 / TvScriptRepositoryAppPackages display compatibility",
  "consumers": [
    "SharedDartProtocolAdapters",
    "ContractTests"
  ],
  "compatibility": "Preserve wire values; unknown/missing values must not trigger playback. No credentials or endpoints.",
  "sensitive": false,
  "featureIds": [
    "FEAT-TV-DEFINE"
  ],
  "testIds": [
    "DEFINE-01",
    "DEFINE-02",
    "DEFINE-05"
  ],
  "defineId": "APP-SCHEDULE-DISPLAY-ALIASES-WORK",
  "symbol": "ScheduleDisplayAliases.work",
  "kind": "stringList",
  "value": [
    "work",
    "Work",
    "workText",
    "WorkText",
    "manualWork",
    "scheduleWork"
  ],
  "description": "ScheduleDisplayAliases work canonical definition."
}
```

## APP-SCHEDULE-DISPLAY-ALIASES-REST

```json
{
  "unit": "none",
  "source": "Independent playback plan v1 / TvScriptRepositoryAppPackages display compatibility",
  "consumers": [
    "SharedDartProtocolAdapters",
    "ContractTests"
  ],
  "compatibility": "Preserve wire values; unknown/missing values must not trigger playback. No credentials or endpoints.",
  "sensitive": false,
  "featureIds": [
    "FEAT-TV-DEFINE"
  ],
  "testIds": [
    "DEFINE-01",
    "DEFINE-02",
    "DEFINE-05"
  ],
  "defineId": "APP-SCHEDULE-DISPLAY-ALIASES-REST",
  "symbol": "ScheduleDisplayAliases.rest",
  "kind": "stringList",
  "value": [
    "rest",
    "Rest",
    "restText",
    "RestText",
    "manualRest",
    "scheduleRest"
  ],
  "description": "ScheduleDisplayAliases rest canonical definition."
}
```

## APP-SCHEDULE-DISPLAY-ALIASES-SWITCH-KEY

```json
{
  "unit": "none",
  "source": "Independent playback plan v1 / TvScriptRepositoryAppPackages display compatibility",
  "consumers": [
    "SharedDartProtocolAdapters",
    "ContractTests"
  ],
  "compatibility": "Preserve wire values; unknown/missing values must not trigger playback. No credentials or endpoints.",
  "sensitive": false,
  "featureIds": [
    "FEAT-TV-DEFINE"
  ],
  "testIds": [
    "DEFINE-01",
    "DEFINE-02",
    "DEFINE-05"
  ],
  "defineId": "APP-SCHEDULE-DISPLAY-ALIASES-SWITCH-KEY",
  "symbol": "ScheduleDisplayAliases.switchKey",
  "kind": "stringList",
  "value": [
    "switch",
    "Switch",
    "switchText",
    "SwitchText",
    "manualSwitch",
    "scheduleSwitch"
  ],
  "description": "ScheduleDisplayAliases switchKey canonical definition."
}
```

## APP-SCHEDULE-DISPLAY-ALIASES-PORT

```json
{
  "unit": "none",
  "source": "Independent playback plan v1 / TvScriptRepositoryAppPackages display compatibility",
  "consumers": [
    "SharedDartProtocolAdapters",
    "ContractTests"
  ],
  "compatibility": "Preserve wire values; unknown/missing values must not trigger playback. No credentials or endpoints.",
  "sensitive": false,
  "featureIds": [
    "FEAT-TV-DEFINE"
  ],
  "testIds": [
    "DEFINE-01",
    "DEFINE-02",
    "DEFINE-05"
  ],
  "defineId": "APP-SCHEDULE-DISPLAY-ALIASES-PORT",
  "symbol": "ScheduleDisplayAliases.port",
  "kind": "stringList",
  "value": [
    "port",
    "Port",
    "portText",
    "PortText",
    "manualPort",
    "schedulePort"
  ],
  "description": "ScheduleDisplayAliases port canonical definition."
}
```

## APP-SCHEDULE-DISPLAY-ALIASES-LEADER

```json
{
  "unit": "none",
  "source": "Independent playback plan v1 / TvScriptRepositoryAppPackages display compatibility",
  "consumers": [
    "SharedDartProtocolAdapters",
    "ContractTests"
  ],
  "compatibility": "Preserve wire values; unknown/missing values must not trigger playback. No credentials or endpoints.",
  "sensitive": false,
  "featureIds": [
    "FEAT-TV-DEFINE"
  ],
  "testIds": [
    "DEFINE-01",
    "DEFINE-02",
    "DEFINE-05"
  ],
  "defineId": "APP-SCHEDULE-DISPLAY-ALIASES-LEADER",
  "symbol": "ScheduleDisplayAliases.leader",
  "kind": "stringList",
  "value": [
    "leader",
    "Leader",
    "leaderText",
    "LeaderText",
    "manualLeader",
    "scheduleLeader"
  ],
  "description": "ScheduleDisplayAliases leader canonical definition."
}
```

## APP-PLAN-FIELDS-ACTION-ID

```json
{
  "unit": "none",
  "source": "Independent playback plan v1 / TvScriptRepositoryAppPackages display compatibility",
  "consumers": [
    "SharedDartProtocolAdapters",
    "ContractTests"
  ],
  "compatibility": "Preserve wire values; unknown/missing values must not trigger playback. No credentials or endpoints.",
  "sensitive": false,
  "featureIds": [
    "FEAT-TV-DEFINE"
  ],
  "testIds": [
    "DEFINE-01",
    "DEFINE-02",
    "DEFINE-05"
  ],
  "defineId": "APP-PLAN-FIELDS-ACTION-ID",
  "symbol": "PlanFields.actionId",
  "kind": "key",
  "value": "actionId",
  "description": "PlanFields actionId canonical definition."
}
```

## APP-PLAN-FIELDS-ACTION-NAME

```json
{
  "unit": "none",
  "source": "Independent playback plan v1 / TvScriptRepositoryAppPackages display compatibility",
  "consumers": [
    "SharedDartProtocolAdapters",
    "ContractTests"
  ],
  "compatibility": "Preserve wire values; unknown/missing values must not trigger playback. No credentials or endpoints.",
  "sensitive": false,
  "featureIds": [
    "FEAT-TV-DEFINE"
  ],
  "testIds": [
    "DEFINE-01",
    "DEFINE-02",
    "DEFINE-05"
  ],
  "defineId": "APP-PLAN-FIELDS-ACTION-NAME",
  "symbol": "PlanFields.actionName",
  "kind": "key",
  "value": "actionName",
  "description": "PlanFields actionName canonical definition."
}
```

## APP-PLAN-FIELDS-MEDIA-IDENTITY

```json
{
  "unit": "none",
  "source": "Independent playback plan v1 / TvScriptRepositoryAppPackages display compatibility",
  "consumers": [
    "SharedDartProtocolAdapters",
    "ContractTests"
  ],
  "compatibility": "Preserve wire values; unknown/missing values must not trigger playback. No credentials or endpoints.",
  "sensitive": false,
  "featureIds": [
    "FEAT-TV-DEFINE"
  ],
  "testIds": [
    "DEFINE-01",
    "DEFINE-02",
    "DEFINE-05"
  ],
  "defineId": "APP-PLAN-FIELDS-MEDIA-IDENTITY",
  "symbol": "PlanFields.mediaIdentity",
  "kind": "key",
  "value": "mediaIdentity",
  "description": "PlanFields mediaIdentity canonical definition."
}
```

## APP-PLAN-FIELDS-STATION-LABEL

```json
{
  "unit": "none",
  "source": "Independent playback plan v1 / TvScriptRepositoryAppPackages display compatibility",
  "consumers": [
    "SharedDartProtocolAdapters",
    "ContractTests"
  ],
  "compatibility": "Preserve wire values; unknown/missing values must not trigger playback. No credentials or endpoints.",
  "sensitive": false,
  "featureIds": [
    "FEAT-TV-DEFINE"
  ],
  "testIds": [
    "DEFINE-01",
    "DEFINE-02",
    "DEFINE-05"
  ],
  "defineId": "APP-PLAN-FIELDS-STATION-LABEL",
  "symbol": "PlanFields.stationLabel",
  "kind": "key",
  "value": "stationLabel",
  "description": "PlanFields stationLabel canonical definition."
}
```

## APP-PLAN-FIELDS-REPS

```json
{
  "unit": "none",
  "source": "Independent playback plan v1 / TvScriptRepositoryAppPackages display compatibility",
  "consumers": [
    "SharedDartProtocolAdapters",
    "ContractTests"
  ],
  "compatibility": "Preserve wire values; unknown/missing values must not trigger playback. No credentials or endpoints.",
  "sensitive": false,
  "featureIds": [
    "FEAT-TV-DEFINE"
  ],
  "testIds": [
    "DEFINE-01",
    "DEFINE-02",
    "DEFINE-05"
  ],
  "defineId": "APP-PLAN-FIELDS-REPS",
  "symbol": "PlanFields.reps",
  "kind": "key",
  "value": "reps",
  "description": "PlanFields reps canonical definition."
}
```

## APP-PLAN-FIELDS-CUE-TEXT

```json
{
  "unit": "none",
  "source": "Independent playback plan v1 / TvScriptRepositoryAppPackages display compatibility",
  "consumers": [
    "SharedDartProtocolAdapters",
    "ContractTests"
  ],
  "compatibility": "Preserve wire values; unknown/missing values must not trigger playback. No credentials or endpoints.",
  "sensitive": false,
  "featureIds": [
    "FEAT-TV-DEFINE"
  ],
  "testIds": [
    "DEFINE-01",
    "DEFINE-02",
    "DEFINE-05"
  ],
  "defineId": "APP-PLAN-FIELDS-CUE-TEXT",
  "symbol": "PlanFields.cueText",
  "kind": "key",
  "value": "cueText",
  "description": "PlanFields cueText canonical definition."
}
```

## APP-PLAN-FIELDS-ROW

```json
{
  "unit": "none",
  "source": "Independent playback plan v1 / TvScriptRepositoryAppPackages display compatibility",
  "consumers": [
    "SharedDartProtocolAdapters",
    "ContractTests"
  ],
  "compatibility": "Preserve wire values; unknown/missing values must not trigger playback. No credentials or endpoints.",
  "sensitive": false,
  "featureIds": [
    "FEAT-TV-DEFINE"
  ],
  "testIds": [
    "DEFINE-01",
    "DEFINE-02",
    "DEFINE-05"
  ],
  "defineId": "APP-PLAN-FIELDS-ROW",
  "symbol": "PlanFields.row",
  "kind": "key",
  "value": "row",
  "description": "PlanFields row canonical definition."
}
```

## APP-PLAN-FIELDS-COLUMN

```json
{
  "unit": "none",
  "source": "Independent playback plan v1 / TvScriptRepositoryAppPackages display compatibility",
  "consumers": [
    "SharedDartProtocolAdapters",
    "ContractTests"
  ],
  "compatibility": "Preserve wire values; unknown/missing values must not trigger playback. No credentials or endpoints.",
  "sensitive": false,
  "featureIds": [
    "FEAT-TV-DEFINE"
  ],
  "testIds": [
    "DEFINE-01",
    "DEFINE-02",
    "DEFINE-05"
  ],
  "defineId": "APP-PLAN-FIELDS-COLUMN",
  "symbol": "PlanFields.column",
  "kind": "key",
  "value": "column",
  "description": "PlanFields column canonical definition."
}
```

## APP-PLAN-FIELDS-SOURCE-INDEX

```json
{
  "unit": "none",
  "source": "Independent playback plan v1 / TvScriptRepositoryAppPackages display compatibility",
  "consumers": [
    "SharedDartProtocolAdapters",
    "ContractTests"
  ],
  "compatibility": "Preserve wire values; unknown/missing values must not trigger playback. No credentials or endpoints.",
  "sensitive": false,
  "featureIds": [
    "FEAT-TV-DEFINE"
  ],
  "testIds": [
    "DEFINE-01",
    "DEFINE-02",
    "DEFINE-05"
  ],
  "defineId": "APP-PLAN-FIELDS-SOURCE-INDEX",
  "symbol": "PlanFields.sourceIndex",
  "kind": "key",
  "value": "sourceIndex",
  "description": "PlanFields sourceIndex canonical definition."
}
```

## APP-PLAN-FIELDS-LAYOUT

```json
{
  "unit": "none",
  "source": "Independent playback plan v1 / TvScriptRepositoryAppPackages display compatibility",
  "consumers": [
    "SharedDartProtocolAdapters",
    "ContractTests"
  ],
  "compatibility": "Preserve wire values; unknown/missing values must not trigger playback. No credentials or endpoints.",
  "sensitive": false,
  "featureIds": [
    "FEAT-TV-DEFINE"
  ],
  "testIds": [
    "DEFINE-01",
    "DEFINE-02",
    "DEFINE-05"
  ],
  "defineId": "APP-PLAN-FIELDS-LAYOUT",
  "symbol": "PlanFields.layout",
  "kind": "key",
  "value": "layout",
  "description": "PlanFields layout canonical definition."
}
```

## APP-PLAN-FIELDS-LABEL

```json
{
  "unit": "none",
  "source": "Independent playback plan v1 / TvScriptRepositoryAppPackages display compatibility",
  "consumers": [
    "SharedDartProtocolAdapters",
    "ContractTests"
  ],
  "compatibility": "Preserve wire values; unknown/missing values must not trigger playback. No credentials or endpoints.",
  "sensitive": false,
  "featureIds": [
    "FEAT-TV-DEFINE"
  ],
  "testIds": [
    "DEFINE-01",
    "DEFINE-02",
    "DEFINE-05"
  ],
  "defineId": "APP-PLAN-FIELDS-LABEL",
  "symbol": "PlanFields.label",
  "kind": "key",
  "value": "label",
  "description": "PlanFields label canonical definition."
}
```

## APP-PLAN-FIELDS-STAGE-LABEL

```json
{
  "unit": "none",
  "source": "Independent playback plan v1 / TvScriptRepositoryAppPackages display compatibility",
  "consumers": [
    "SharedDartProtocolAdapters",
    "ContractTests"
  ],
  "compatibility": "Preserve wire values; unknown/missing values must not trigger playback. No credentials or endpoints.",
  "sensitive": false,
  "featureIds": [
    "FEAT-TV-DEFINE"
  ],
  "testIds": [
    "DEFINE-01",
    "DEFINE-02",
    "DEFINE-05"
  ],
  "defineId": "APP-PLAN-FIELDS-STAGE-LABEL",
  "symbol": "PlanFields.stageLabel",
  "kind": "key",
  "value": "stageLabel",
  "description": "PlanFields stageLabel canonical definition."
}
```

## APP-PLAN-FIELDS-SECONDARY-TEXT

```json
{
  "unit": "none",
  "source": "Independent playback plan v1 / TvScriptRepositoryAppPackages display compatibility",
  "consumers": [
    "SharedDartProtocolAdapters",
    "ContractTests"
  ],
  "compatibility": "Preserve wire values; unknown/missing values must not trigger playback. No credentials or endpoints.",
  "sensitive": false,
  "featureIds": [
    "FEAT-TV-DEFINE"
  ],
  "testIds": [
    "DEFINE-01",
    "DEFINE-02",
    "DEFINE-05"
  ],
  "defineId": "APP-PLAN-FIELDS-SECONDARY-TEXT",
  "symbol": "PlanFields.secondaryText",
  "kind": "key",
  "value": "secondaryText",
  "description": "PlanFields secondaryText canonical definition."
}
```

## APP-PLAN-FIELDS-CUE

```json
{
  "unit": "none",
  "source": "Independent playback plan v1 / TvScriptRepositoryAppPackages display compatibility",
  "consumers": [
    "SharedDartProtocolAdapters",
    "ContractTests"
  ],
  "compatibility": "Preserve wire values; unknown/missing values must not trigger playback. No credentials or endpoints.",
  "sensitive": false,
  "featureIds": [
    "FEAT-TV-DEFINE"
  ],
  "testIds": [
    "DEFINE-01",
    "DEFINE-02",
    "DEFINE-05"
  ],
  "defineId": "APP-PLAN-FIELDS-CUE",
  "symbol": "PlanFields.cue",
  "kind": "key",
  "value": "cue",
  "description": "PlanFields cue canonical definition."
}
```

## APP-PLAN-FIELDS-FULL-SCREEN

```json
{
  "unit": "none",
  "source": "Independent playback plan v1 / TvScriptRepositoryAppPackages display compatibility",
  "consumers": [
    "SharedDartProtocolAdapters",
    "ContractTests"
  ],
  "compatibility": "Preserve wire values; unknown/missing values must not trigger playback. No credentials or endpoints.",
  "sensitive": false,
  "featureIds": [
    "FEAT-TV-DEFINE"
  ],
  "testIds": [
    "DEFINE-01",
    "DEFINE-02",
    "DEFINE-05"
  ],
  "defineId": "APP-PLAN-FIELDS-FULL-SCREEN",
  "symbol": "PlanFields.fullScreen",
  "kind": "key",
  "value": "fullScreen",
  "description": "PlanFields fullScreen canonical definition."
}
```

## APP-PLAN-FIELDS-WORK

```json
{
  "unit": "none",
  "source": "Independent playback plan v1 / TvScriptRepositoryAppPackages display compatibility",
  "consumers": [
    "SharedDartProtocolAdapters",
    "ContractTests"
  ],
  "compatibility": "Preserve wire values; unknown/missing values must not trigger playback. No credentials or endpoints.",
  "sensitive": false,
  "featureIds": [
    "FEAT-TV-DEFINE"
  ],
  "testIds": [
    "DEFINE-01",
    "DEFINE-02",
    "DEFINE-05"
  ],
  "defineId": "APP-PLAN-FIELDS-WORK",
  "symbol": "PlanFields.work",
  "kind": "key",
  "value": "work",
  "description": "PlanFields work canonical definition."
}
```

## APP-PLAN-FIELDS-COMPLETED-DOTS

```json
{
  "unit": "none",
  "source": "Independent playback plan v1 / TvScriptRepositoryAppPackages display compatibility",
  "consumers": [
    "SharedDartProtocolAdapters",
    "ContractTests"
  ],
  "compatibility": "Preserve wire values; unknown/missing values must not trigger playback. No credentials or endpoints.",
  "sensitive": false,
  "featureIds": [
    "FEAT-TV-DEFINE"
  ],
  "testIds": [
    "DEFINE-01",
    "DEFINE-02",
    "DEFINE-05"
  ],
  "defineId": "APP-PLAN-FIELDS-COMPLETED-DOTS",
  "symbol": "PlanFields.completedDots",
  "kind": "key",
  "value": "completedDots",
  "description": "PlanFields completedDots canonical definition."
}
```

## APP-PLAN-FIELDS-TOTAL-DOTS

```json
{
  "unit": "none",
  "source": "Independent playback plan v1 / TvScriptRepositoryAppPackages display compatibility",
  "consumers": [
    "SharedDartProtocolAdapters",
    "ContractTests"
  ],
  "compatibility": "Preserve wire values; unknown/missing values must not trigger playback. No credentials or endpoints.",
  "sensitive": false,
  "featureIds": [
    "FEAT-TV-DEFINE"
  ],
  "testIds": [
    "DEFINE-01",
    "DEFINE-02",
    "DEFINE-05"
  ],
  "defineId": "APP-PLAN-FIELDS-TOTAL-DOTS",
  "symbol": "PlanFields.totalDots",
  "kind": "key",
  "value": "totalDots",
  "description": "PlanFields totalDots canonical definition."
}
```

## APP-PLAN-FIELDS-ACTIVE-TILE-INDEX

```json
{
  "unit": "none",
  "source": "Independent playback plan v1 / TvScriptRepositoryAppPackages display compatibility",
  "consumers": [
    "SharedDartProtocolAdapters",
    "ContractTests"
  ],
  "compatibility": "Preserve wire values; unknown/missing values must not trigger playback. No credentials or endpoints.",
  "sensitive": false,
  "featureIds": [
    "FEAT-TV-DEFINE"
  ],
  "testIds": [
    "DEFINE-01",
    "DEFINE-02",
    "DEFINE-05"
  ],
  "defineId": "APP-PLAN-FIELDS-ACTIVE-TILE-INDEX",
  "symbol": "PlanFields.activeTileIndex",
  "kind": "key",
  "value": "activeTileIndex",
  "description": "PlanFields activeTileIndex canonical definition."
}
```

## APP-PLAN-FIELDS-WATERFALL-WINDOW-START

```json
{
  "unit": "none",
  "source": "Independent playback plan v1 / TvScriptRepositoryAppPackages display compatibility",
  "consumers": [
    "SharedDartProtocolAdapters",
    "ContractTests"
  ],
  "compatibility": "Preserve wire values; unknown/missing values must not trigger playback. No credentials or endpoints.",
  "sensitive": false,
  "featureIds": [
    "FEAT-TV-DEFINE"
  ],
  "testIds": [
    "DEFINE-01",
    "DEFINE-02",
    "DEFINE-05"
  ],
  "defineId": "APP-PLAN-FIELDS-WATERFALL-WINDOW-START",
  "symbol": "PlanFields.waterfallWindowStart",
  "kind": "key",
  "value": "waterfallWindowStart",
  "description": "PlanFields waterfallWindowStart canonical definition."
}
```

## APP-PLAN-FIELDS-TILES

```json
{
  "unit": "none",
  "source": "Independent playback plan v1 / TvScriptRepositoryAppPackages display compatibility",
  "consumers": [
    "SharedDartProtocolAdapters",
    "ContractTests"
  ],
  "compatibility": "Preserve wire values; unknown/missing values must not trigger playback. No credentials or endpoints.",
  "sensitive": false,
  "featureIds": [
    "FEAT-TV-DEFINE"
  ],
  "testIds": [
    "DEFINE-01",
    "DEFINE-02",
    "DEFINE-05"
  ],
  "defineId": "APP-PLAN-FIELDS-TILES",
  "symbol": "PlanFields.tiles",
  "kind": "key",
  "value": "tiles",
  "description": "PlanFields tiles canonical definition."
}
```

## APP-PLAN-FIELDS-ROW-LAYOUTS

```json
{
  "unit": "none",
  "source": "Independent playback plan v1 / TvScriptRepositoryAppPackages display compatibility",
  "consumers": [
    "SharedDartProtocolAdapters",
    "ContractTests"
  ],
  "compatibility": "Preserve wire values; unknown/missing values must not trigger playback. No credentials or endpoints.",
  "sensitive": false,
  "featureIds": [
    "FEAT-TV-DEFINE"
  ],
  "testIds": [
    "DEFINE-01",
    "DEFINE-02",
    "DEFINE-05"
  ],
  "defineId": "APP-PLAN-FIELDS-ROW-LAYOUTS",
  "symbol": "PlanFields.rowLayouts",
  "kind": "key",
  "value": "rowLayouts",
  "description": "PlanFields rowLayouts canonical definition."
}
```

## APP-PLAN-FIELDS-ID

```json
{
  "unit": "none",
  "source": "Independent playback plan v1 / TvScriptRepositoryAppPackages display compatibility",
  "consumers": [
    "SharedDartProtocolAdapters",
    "ContractTests"
  ],
  "compatibility": "Preserve wire values; unknown/missing values must not trigger playback. No credentials or endpoints.",
  "sensitive": false,
  "featureIds": [
    "FEAT-TV-DEFINE"
  ],
  "testIds": [
    "DEFINE-01",
    "DEFINE-02",
    "DEFINE-05"
  ],
  "defineId": "APP-PLAN-FIELDS-ID",
  "symbol": "PlanFields.id",
  "kind": "key",
  "value": "id",
  "description": "PlanFields id canonical definition."
}
```

## APP-PLAN-FIELDS-START-MS

```json
{
  "unit": "none",
  "source": "Independent playback plan v1 / TvScriptRepositoryAppPackages display compatibility",
  "consumers": [
    "SharedDartProtocolAdapters",
    "ContractTests"
  ],
  "compatibility": "Preserve wire values; unknown/missing values must not trigger playback. No credentials or endpoints.",
  "sensitive": false,
  "featureIds": [
    "FEAT-TV-DEFINE"
  ],
  "testIds": [
    "DEFINE-01",
    "DEFINE-02",
    "DEFINE-05"
  ],
  "defineId": "APP-PLAN-FIELDS-START-MS",
  "symbol": "PlanFields.startMs",
  "kind": "key",
  "value": "startMs",
  "description": "PlanFields startMs canonical definition."
}
```

## APP-PLAN-FIELDS-DURATION-MS

```json
{
  "unit": "none",
  "source": "Independent playback plan v1 / TvScriptRepositoryAppPackages display compatibility",
  "consumers": [
    "SharedDartProtocolAdapters",
    "ContractTests"
  ],
  "compatibility": "Preserve wire values; unknown/missing values must not trigger playback. No credentials or endpoints.",
  "sensitive": false,
  "featureIds": [
    "FEAT-TV-DEFINE"
  ],
  "testIds": [
    "DEFINE-01",
    "DEFINE-02",
    "DEFINE-05"
  ],
  "defineId": "APP-PLAN-FIELDS-DURATION-MS",
  "symbol": "PlanFields.durationMs",
  "kind": "key",
  "value": "durationMs",
  "description": "PlanFields durationMs canonical definition."
}
```

## APP-PLAN-FIELDS-COUNTDOWN-END-MS

```json
{
  "unit": "none",
  "source": "Independent playback plan v1 / TvScriptRepositoryAppPackages display compatibility",
  "consumers": [
    "SharedDartProtocolAdapters",
    "ContractTests"
  ],
  "compatibility": "Preserve wire values; unknown/missing values must not trigger playback. No credentials or endpoints.",
  "sensitive": false,
  "featureIds": [
    "FEAT-TV-DEFINE"
  ],
  "testIds": [
    "DEFINE-01",
    "DEFINE-02",
    "DEFINE-05"
  ],
  "defineId": "APP-PLAN-FIELDS-COUNTDOWN-END-MS",
  "symbol": "PlanFields.countdownEndMs",
  "kind": "key",
  "value": "countdownEndMs",
  "description": "PlanFields countdownEndMs canonical definition."
}
```

## APP-PLAN-FIELDS-PHASE

```json
{
  "unit": "none",
  "source": "Independent playback plan v1 / TvScriptRepositoryAppPackages display compatibility",
  "consumers": [
    "SharedDartProtocolAdapters",
    "ContractTests"
  ],
  "compatibility": "Preserve wire values; unknown/missing values must not trigger playback. No credentials or endpoints.",
  "sensitive": false,
  "featureIds": [
    "FEAT-TV-DEFINE"
  ],
  "testIds": [
    "DEFINE-01",
    "DEFINE-02",
    "DEFINE-05"
  ],
  "defineId": "APP-PLAN-FIELDS-PHASE",
  "symbol": "PlanFields.phase",
  "kind": "key",
  "value": "phase",
  "description": "PlanFields phase canonical definition."
}
```

## APP-PLAN-FIELDS-POD-INDEX

```json
{
  "unit": "none",
  "source": "Independent playback plan v1 / TvScriptRepositoryAppPackages display compatibility",
  "consumers": [
    "SharedDartProtocolAdapters",
    "ContractTests"
  ],
  "compatibility": "Preserve wire values; unknown/missing values must not trigger playback. No credentials or endpoints.",
  "sensitive": false,
  "featureIds": [
    "FEAT-TV-DEFINE"
  ],
  "testIds": [
    "DEFINE-01",
    "DEFINE-02",
    "DEFINE-05"
  ],
  "defineId": "APP-PLAN-FIELDS-POD-INDEX",
  "symbol": "PlanFields.podIndex",
  "kind": "key",
  "value": "podIndex",
  "description": "PlanFields podIndex canonical definition."
}
```

## APP-PLAN-FIELDS-ROUND-INDEX

```json
{
  "unit": "none",
  "source": "Independent playback plan v1 / TvScriptRepositoryAppPackages display compatibility",
  "consumers": [
    "SharedDartProtocolAdapters",
    "ContractTests"
  ],
  "compatibility": "Preserve wire values; unknown/missing values must not trigger playback. No credentials or endpoints.",
  "sensitive": false,
  "featureIds": [
    "FEAT-TV-DEFINE"
  ],
  "testIds": [
    "DEFINE-01",
    "DEFINE-02",
    "DEFINE-05"
  ],
  "defineId": "APP-PLAN-FIELDS-ROUND-INDEX",
  "symbol": "PlanFields.roundIndex",
  "kind": "key",
  "value": "roundIndex",
  "description": "PlanFields roundIndex canonical definition."
}
```

## APP-PLAN-FIELDS-SET-INDEX

```json
{
  "unit": "none",
  "source": "Independent playback plan v1 / TvScriptRepositoryAppPackages display compatibility",
  "consumers": [
    "SharedDartProtocolAdapters",
    "ContractTests"
  ],
  "compatibility": "Preserve wire values; unknown/missing values must not trigger playback. No credentials or endpoints.",
  "sensitive": false,
  "featureIds": [
    "FEAT-TV-DEFINE"
  ],
  "testIds": [
    "DEFINE-01",
    "DEFINE-02",
    "DEFINE-05"
  ],
  "defineId": "APP-PLAN-FIELDS-SET-INDEX",
  "symbol": "PlanFields.setIndex",
  "kind": "key",
  "value": "setIndex",
  "description": "PlanFields setIndex canonical definition."
}
```

## APP-PLAN-FIELDS-VIEW

```json
{
  "unit": "none",
  "source": "Independent playback plan v1 / TvScriptRepositoryAppPackages display compatibility",
  "consumers": [
    "SharedDartProtocolAdapters",
    "ContractTests"
  ],
  "compatibility": "Preserve wire values; unknown/missing values must not trigger playback. No credentials or endpoints.",
  "sensitive": false,
  "featureIds": [
    "FEAT-TV-DEFINE"
  ],
  "testIds": [
    "DEFINE-01",
    "DEFINE-02",
    "DEFINE-05"
  ],
  "defineId": "APP-PLAN-FIELDS-VIEW",
  "symbol": "PlanFields.view",
  "kind": "key",
  "value": "view",
  "description": "PlanFields view canonical definition."
}
```

## APP-PLAN-FIELDS-TITLE

```json
{
  "unit": "none",
  "source": "Independent playback plan v1 / TvScriptRepositoryAppPackages display compatibility",
  "consumers": [
    "SharedDartProtocolAdapters",
    "ContractTests"
  ],
  "compatibility": "Preserve wire values; unknown/missing values must not trigger playback. No credentials or endpoints.",
  "sensitive": false,
  "featureIds": [
    "FEAT-TV-DEFINE"
  ],
  "testIds": [
    "DEFINE-01",
    "DEFINE-02",
    "DEFINE-05"
  ],
  "defineId": "APP-PLAN-FIELDS-TITLE",
  "symbol": "PlanFields.title",
  "kind": "key",
  "value": "title",
  "description": "PlanFields title canonical definition."
}
```

## APP-PLAN-FIELDS-ITEMS

```json
{
  "unit": "none",
  "source": "Independent playback plan v1 / TvScriptRepositoryAppPackages display compatibility",
  "consumers": [
    "SharedDartProtocolAdapters",
    "ContractTests"
  ],
  "compatibility": "Preserve wire values; unknown/missing values must not trigger playback. No credentials or endpoints.",
  "sensitive": false,
  "featureIds": [
    "FEAT-TV-DEFINE"
  ],
  "testIds": [
    "DEFINE-01",
    "DEFINE-02",
    "DEFINE-05"
  ],
  "defineId": "APP-PLAN-FIELDS-ITEMS",
  "symbol": "PlanFields.items",
  "kind": "key",
  "value": "items",
  "description": "PlanFields items canonical definition."
}
```

## APP-PLAN-FIELDS-SCHEMA-VERSION

```json
{
  "unit": "none",
  "source": "Independent playback plan v1 / TvScriptRepositoryAppPackages display compatibility",
  "consumers": [
    "SharedDartProtocolAdapters",
    "ContractTests"
  ],
  "compatibility": "Preserve wire values; unknown/missing values must not trigger playback. No credentials or endpoints.",
  "sensitive": false,
  "featureIds": [
    "FEAT-TV-DEFINE"
  ],
  "testIds": [
    "DEFINE-01",
    "DEFINE-02",
    "DEFINE-05"
  ],
  "defineId": "APP-PLAN-FIELDS-SCHEMA-VERSION",
  "symbol": "PlanFields.schemaVersion",
  "kind": "key",
  "value": "schemaVersion",
  "description": "PlanFields schemaVersion canonical definition."
}
```

## APP-PLAN-FIELDS-PHYSICAL-SCREEN

```json
{
  "unit": "none",
  "source": "Independent playback plan v1 / TvScriptRepositoryAppPackages display compatibility",
  "consumers": [
    "SharedDartProtocolAdapters",
    "ContractTests"
  ],
  "compatibility": "Preserve wire values; unknown/missing values must not trigger playback. No credentials or endpoints.",
  "sensitive": false,
  "featureIds": [
    "FEAT-TV-DEFINE"
  ],
  "testIds": [
    "DEFINE-01",
    "DEFINE-02",
    "DEFINE-05"
  ],
  "defineId": "APP-PLAN-FIELDS-PHYSICAL-SCREEN",
  "symbol": "PlanFields.physicalScreen",
  "kind": "key",
  "value": "physicalScreen",
  "description": "PlanFields physicalScreen canonical definition."
}
```

## APP-PLAN-FIELDS-LOGICAL-SCREEN

```json
{
  "unit": "none",
  "source": "Independent playback plan v1 / TvScriptRepositoryAppPackages display compatibility",
  "consumers": [
    "SharedDartProtocolAdapters",
    "ContractTests"
  ],
  "compatibility": "Preserve wire values; unknown/missing values must not trigger playback. No credentials or endpoints.",
  "sensitive": false,
  "featureIds": [
    "FEAT-TV-DEFINE"
  ],
  "testIds": [
    "DEFINE-01",
    "DEFINE-02",
    "DEFINE-05"
  ],
  "defineId": "APP-PLAN-FIELDS-LOGICAL-SCREEN",
  "symbol": "PlanFields.logicalScreen",
  "kind": "key",
  "value": "logicalScreen",
  "description": "PlanFields logicalScreen canonical definition."
}
```

## APP-PLAN-FIELDS-INFORMATION-ONLY

```json
{
  "unit": "none",
  "source": "Independent playback plan v1 / TvScriptRepositoryAppPackages display compatibility",
  "consumers": [
    "SharedDartProtocolAdapters",
    "ContractTests"
  ],
  "compatibility": "Preserve wire values; unknown/missing values must not trigger playback. No credentials or endpoints.",
  "sensitive": false,
  "featureIds": [
    "FEAT-TV-DEFINE"
  ],
  "testIds": [
    "DEFINE-01",
    "DEFINE-02",
    "DEFINE-05"
  ],
  "defineId": "APP-PLAN-FIELDS-INFORMATION-ONLY",
  "symbol": "PlanFields.informationOnly",
  "kind": "key",
  "value": "informationOnly",
  "description": "PlanFields informationOnly canonical definition."
}
```

## APP-PLAN-FIELDS-COURSE-ID

```json
{
  "unit": "none",
  "source": "Independent playback plan v1 / TvScriptRepositoryAppPackages display compatibility",
  "consumers": [
    "SharedDartProtocolAdapters",
    "ContractTests"
  ],
  "compatibility": "Preserve wire values; unknown/missing values must not trigger playback. No credentials or endpoints.",
  "sensitive": false,
  "featureIds": [
    "FEAT-TV-DEFINE"
  ],
  "testIds": [
    "DEFINE-01",
    "DEFINE-02",
    "DEFINE-05"
  ],
  "defineId": "APP-PLAN-FIELDS-COURSE-ID",
  "symbol": "PlanFields.courseId",
  "kind": "key",
  "value": "courseId",
  "description": "PlanFields courseId canonical definition."
}
```

## APP-PLAN-FIELDS-COURSE-NAME

```json
{
  "unit": "none",
  "source": "Independent playback plan v1 / TvScriptRepositoryAppPackages display compatibility",
  "consumers": [
    "SharedDartProtocolAdapters",
    "ContractTests"
  ],
  "compatibility": "Preserve wire values; unknown/missing values must not trigger playback. No credentials or endpoints.",
  "sensitive": false,
  "featureIds": [
    "FEAT-TV-DEFINE"
  ],
  "testIds": [
    "DEFINE-01",
    "DEFINE-02",
    "DEFINE-05"
  ],
  "defineId": "APP-PLAN-FIELDS-COURSE-NAME",
  "symbol": "PlanFields.courseName",
  "kind": "key",
  "value": "courseName",
  "description": "PlanFields courseName canonical definition."
}
```

## APP-PLAN-FIELDS-COURSE-VERSION

```json
{
  "unit": "none",
  "source": "Independent playback plan v1 / TvScriptRepositoryAppPackages display compatibility",
  "consumers": [
    "SharedDartProtocolAdapters",
    "ContractTests"
  ],
  "compatibility": "Preserve wire values; unknown/missing values must not trigger playback. No credentials or endpoints.",
  "sensitive": false,
  "featureIds": [
    "FEAT-TV-DEFINE"
  ],
  "testIds": [
    "DEFINE-01",
    "DEFINE-02",
    "DEFINE-05"
  ],
  "defineId": "APP-PLAN-FIELDS-COURSE-VERSION",
  "symbol": "PlanFields.courseVersion",
  "kind": "key",
  "value": "courseVersion",
  "description": "PlanFields courseVersion canonical definition."
}
```

## APP-PLAN-FIELDS-TOTAL-MS

```json
{
  "unit": "none",
  "source": "Independent playback plan v1 / TvScriptRepositoryAppPackages display compatibility",
  "consumers": [
    "SharedDartProtocolAdapters",
    "ContractTests"
  ],
  "compatibility": "Preserve wire values; unknown/missing values must not trigger playback. No credentials or endpoints.",
  "sensitive": false,
  "featureIds": [
    "FEAT-TV-DEFINE"
  ],
  "testIds": [
    "DEFINE-01",
    "DEFINE-02",
    "DEFINE-05"
  ],
  "defineId": "APP-PLAN-FIELDS-TOTAL-MS",
  "symbol": "PlanFields.totalMs",
  "kind": "key",
  "value": "totalMs",
  "description": "PlanFields totalMs canonical definition."
}
```

## APP-PLAN-FIELDS-TRAINING-START-MS

```json
{
  "unit": "none",
  "source": "Independent playback plan v1 / TvScriptRepositoryAppPackages display compatibility",
  "consumers": [
    "SharedDartProtocolAdapters",
    "ContractTests"
  ],
  "compatibility": "Preserve wire values; unknown/missing values must not trigger playback. No credentials or endpoints.",
  "sensitive": false,
  "featureIds": [
    "FEAT-TV-DEFINE"
  ],
  "testIds": [
    "DEFINE-01",
    "DEFINE-02",
    "DEFINE-05"
  ],
  "defineId": "APP-PLAN-FIELDS-TRAINING-START-MS",
  "symbol": "PlanFields.trainingStartMs",
  "kind": "key",
  "value": "trainingStartMs",
  "description": "PlanFields trainingStartMs canonical definition."
}
```

## APP-PLAN-FIELDS-TRAINING-TOTAL-MS

```json
{
  "unit": "none",
  "source": "Independent playback plan v1 / TvScriptRepositoryAppPackages display compatibility",
  "consumers": [
    "SharedDartProtocolAdapters",
    "ContractTests"
  ],
  "compatibility": "Preserve wire values; unknown/missing values must not trigger playback. No credentials or endpoints.",
  "sensitive": false,
  "featureIds": [
    "FEAT-TV-DEFINE"
  ],
  "testIds": [
    "DEFINE-01",
    "DEFINE-02",
    "DEFINE-05"
  ],
  "defineId": "APP-PLAN-FIELDS-TRAINING-TOTAL-MS",
  "symbol": "PlanFields.trainingTotalMs",
  "kind": "key",
  "value": "trainingTotalMs",
  "description": "PlanFields trainingTotalMs canonical definition."
}
```

## APP-PLAN-FIELDS-STAGES

```json
{
  "unit": "none",
  "source": "Independent playback plan v1 / TvScriptRepositoryAppPackages display compatibility",
  "consumers": [
    "SharedDartProtocolAdapters",
    "ContractTests"
  ],
  "compatibility": "Preserve wire values; unknown/missing values must not trigger playback. No credentials or endpoints.",
  "sensitive": false,
  "featureIds": [
    "FEAT-TV-DEFINE"
  ],
  "testIds": [
    "DEFINE-01",
    "DEFINE-02",
    "DEFINE-05"
  ],
  "defineId": "APP-PLAN-FIELDS-STAGES",
  "symbol": "PlanFields.stages",
  "kind": "key",
  "value": "stages",
  "description": "PlanFields stages canonical definition."
}
```

## APP-PLAN-FIELDS-PREVIEW

```json
{
  "unit": "none",
  "source": "Independent playback plan v1 / TvScriptRepositoryAppPackages display compatibility",
  "consumers": [
    "SharedDartProtocolAdapters",
    "ContractTests"
  ],
  "compatibility": "Preserve wire values; unknown/missing values must not trigger playback. No credentials or endpoints.",
  "sensitive": false,
  "featureIds": [
    "FEAT-TV-DEFINE"
  ],
  "testIds": [
    "DEFINE-01",
    "DEFINE-02",
    "DEFINE-05"
  ],
  "defineId": "APP-PLAN-FIELDS-PREVIEW",
  "symbol": "PlanFields.preview",
  "kind": "key",
  "value": "preview",
  "description": "PlanFields preview canonical definition."
}
```

## APP-PLAN-FIELDS-PREVIEW-REMAINING-MS

```json
{
  "unit": "none",
  "source": "Independent playback plan v1 / TvScriptRepositoryAppPackages display compatibility",
  "consumers": [
    "SharedDartProtocolAdapters",
    "ContractTests"
  ],
  "compatibility": "Preserve wire values; unknown/missing values must not trigger playback. No credentials or endpoints.",
  "sensitive": false,
  "featureIds": [
    "FEAT-TV-DEFINE"
  ],
  "testIds": [
    "DEFINE-01",
    "DEFINE-02",
    "DEFINE-05"
  ],
  "defineId": "APP-PLAN-FIELDS-PREVIEW-REMAINING-MS",
  "symbol": "PlanFields.previewRemainingMs",
  "kind": "key",
  "value": "previewRemainingMs",
  "description": "PlanFields previewRemainingMs canonical definition."
}
```

## APP-PLAN-FIELDS-COURSE-PLAN

```json
{
  "unit": "none",
  "source": "Independent playback plan v1 / TvScriptRepositoryAppPackages display compatibility",
  "consumers": [
    "SharedDartProtocolAdapters",
    "ContractTests"
  ],
  "compatibility": "Preserve wire values; unknown/missing values must not trigger playback. No credentials or endpoints.",
  "sensitive": false,
  "featureIds": [
    "FEAT-TV-DEFINE"
  ],
  "testIds": [
    "DEFINE-01",
    "DEFINE-02",
    "DEFINE-05"
  ],
  "defineId": "APP-PLAN-FIELDS-COURSE-PLAN",
  "symbol": "PlanFields.coursePlan",
  "kind": "key",
  "value": "coursePlan",
  "description": "PlanFields coursePlan canonical definition."
}
```

## APP-PLAN-FIELDS-WARNINGS

```json
{
  "unit": "none",
  "source": "Independent playback plan v1 / TvScriptRepositoryAppPackages display compatibility",
  "consumers": [
    "SharedDartProtocolAdapters",
    "ContractTests"
  ],
  "compatibility": "Preserve wire values; unknown/missing values must not trigger playback. No credentials or endpoints.",
  "sensitive": false,
  "featureIds": [
    "FEAT-TV-DEFINE"
  ],
  "testIds": [
    "DEFINE-01",
    "DEFINE-02",
    "DEFINE-05"
  ],
  "defineId": "APP-PLAN-FIELDS-WARNINGS",
  "symbol": "PlanFields.warnings",
  "kind": "key",
  "value": "warnings",
  "description": "PlanFields warnings canonical definition."
}
```

## APP-SCHEDULE-FIELDS-COURSE

```json
{
  "unit": "none",
  "source": "TvScriptRepository schedule and media parser; application integration v1",
  "consumers": [
    "SharedDartProtocolAdapters",
    "ContractTests"
  ],
  "compatibility": "Preserve wire values; unknown/missing values must not trigger playback. No credentials or endpoints.",
  "sensitive": false,
  "featureIds": [
    "FEAT-TV-DEFINE"
  ],
  "testIds": [
    "DEFINE-01",
    "DEFINE-02",
    "DEFINE-05"
  ],
  "defineId": "APP-SCHEDULE-FIELDS-COURSE",
  "symbol": "ScheduleFields.course",
  "kind": "key",
  "value": "course",
  "description": "ScheduleFields course used by application adapters; centrally maintained."
}
```

## APP-SCHEDULE-FIELDS-SCRIPT

```json
{
  "unit": "none",
  "source": "TvScriptRepository schedule and media parser; application integration v1",
  "consumers": [
    "SharedDartProtocolAdapters",
    "ContractTests"
  ],
  "compatibility": "Preserve wire values; unknown/missing values must not trigger playback. No credentials or endpoints.",
  "sensitive": false,
  "featureIds": [
    "FEAT-TV-DEFINE"
  ],
  "testIds": [
    "DEFINE-01",
    "DEFINE-02",
    "DEFINE-05"
  ],
  "defineId": "APP-SCHEDULE-FIELDS-SCRIPT",
  "symbol": "ScheduleFields.script",
  "kind": "key",
  "value": "script",
  "description": "ScheduleFields script used by application adapters; centrally maintained."
}
```

## APP-SCHEDULE-FIELDS-BEGIN-TIME

```json
{
  "unit": "none",
  "source": "TvScriptRepository schedule and media parser; application integration v1",
  "consumers": [
    "SharedDartProtocolAdapters",
    "ContractTests"
  ],
  "compatibility": "Preserve wire values; unknown/missing values must not trigger playback. No credentials or endpoints.",
  "sensitive": false,
  "featureIds": [
    "FEAT-TV-DEFINE"
  ],
  "testIds": [
    "DEFINE-01",
    "DEFINE-02",
    "DEFINE-05"
  ],
  "defineId": "APP-SCHEDULE-FIELDS-BEGIN-TIME",
  "symbol": "ScheduleFields.beginTime",
  "kind": "key",
  "value": "beginTime",
  "description": "ScheduleFields beginTime used by application adapters; centrally maintained."
}
```

## APP-SCHEDULE-FIELDS-DURATION

```json
{
  "unit": "none",
  "source": "TvScriptRepository schedule and media parser; application integration v1",
  "consumers": [
    "SharedDartProtocolAdapters",
    "ContractTests"
  ],
  "compatibility": "Preserve wire values; unknown/missing values must not trigger playback. No credentials or endpoints.",
  "sensitive": false,
  "featureIds": [
    "FEAT-TV-DEFINE"
  ],
  "testIds": [
    "DEFINE-01",
    "DEFINE-02",
    "DEFINE-05"
  ],
  "defineId": "APP-SCHEDULE-FIELDS-DURATION",
  "symbol": "ScheduleFields.duration",
  "kind": "key",
  "value": "duration",
  "description": "ScheduleFields duration used by application adapters; centrally maintained."
}
```

## APP-SCHEDULE-FIELDS-COURSE-NAME

```json
{
  "unit": "none",
  "source": "TvScriptRepository schedule and media parser; application integration v1",
  "consumers": [
    "SharedDartProtocolAdapters",
    "ContractTests"
  ],
  "compatibility": "Preserve wire values; unknown/missing values must not trigger playback. No credentials or endpoints.",
  "sensitive": false,
  "featureIds": [
    "FEAT-TV-DEFINE"
  ],
  "testIds": [
    "DEFINE-01",
    "DEFINE-02",
    "DEFINE-05"
  ],
  "defineId": "APP-SCHEDULE-FIELDS-COURSE-NAME",
  "symbol": "ScheduleFields.courseName",
  "kind": "key",
  "value": "courseName",
  "description": "ScheduleFields courseName used by application adapters; centrally maintained."
}
```

## APP-SCHEDULE-FIELDS-LOGO-MEDIA

```json
{
  "unit": "none",
  "source": "TvScriptRepository schedule and media parser; application integration v1",
  "consumers": [
    "SharedDartProtocolAdapters",
    "ContractTests"
  ],
  "compatibility": "Preserve wire values; unknown/missing values must not trigger playback. No credentials or endpoints.",
  "sensitive": false,
  "featureIds": [
    "FEAT-TV-DEFINE"
  ],
  "testIds": [
    "DEFINE-01",
    "DEFINE-02",
    "DEFINE-05"
  ],
  "defineId": "APP-SCHEDULE-FIELDS-LOGO-MEDIA",
  "symbol": "ScheduleFields.logoMedia",
  "kind": "key",
  "value": "logoMedia",
  "description": "ScheduleFields logoMedia used by application adapters; centrally maintained."
}
```

## APP-SCHEDULE-FIELDS-SET

```json
{
  "unit": "none",
  "source": "TvScriptRepository schedule and media parser; application integration v1",
  "consumers": [
    "SharedDartProtocolAdapters",
    "ContractTests"
  ],
  "compatibility": "Preserve wire values; unknown/missing values must not trigger playback. No credentials or endpoints.",
  "sensitive": false,
  "featureIds": [
    "FEAT-TV-DEFINE"
  ],
  "testIds": [
    "DEFINE-01",
    "DEFINE-02",
    "DEFINE-05"
  ],
  "defineId": "APP-SCHEDULE-FIELDS-SET",
  "symbol": "ScheduleFields.set",
  "kind": "key",
  "value": "set",
  "description": "ScheduleFields set used by application adapters; centrally maintained."
}
```

## APP-SCHEDULE-FIELDS-WORK

```json
{
  "unit": "none",
  "source": "TvScriptRepository schedule and media parser; application integration v1",
  "consumers": [
    "SharedDartProtocolAdapters",
    "ContractTests"
  ],
  "compatibility": "Preserve wire values; unknown/missing values must not trigger playback. No credentials or endpoints.",
  "sensitive": false,
  "featureIds": [
    "FEAT-TV-DEFINE"
  ],
  "testIds": [
    "DEFINE-01",
    "DEFINE-02",
    "DEFINE-05"
  ],
  "defineId": "APP-SCHEDULE-FIELDS-WORK",
  "symbol": "ScheduleFields.work",
  "kind": "key",
  "value": "work",
  "description": "ScheduleFields work used by application adapters; centrally maintained."
}
```

## APP-SCHEDULE-FIELDS-REST

```json
{
  "unit": "none",
  "source": "TvScriptRepository schedule and media parser; application integration v1",
  "consumers": [
    "SharedDartProtocolAdapters",
    "ContractTests"
  ],
  "compatibility": "Preserve wire values; unknown/missing values must not trigger playback. No credentials or endpoints.",
  "sensitive": false,
  "featureIds": [
    "FEAT-TV-DEFINE"
  ],
  "testIds": [
    "DEFINE-01",
    "DEFINE-02",
    "DEFINE-05"
  ],
  "defineId": "APP-SCHEDULE-FIELDS-REST",
  "symbol": "ScheduleFields.rest",
  "kind": "key",
  "value": "rest",
  "description": "ScheduleFields rest used by application adapters; centrally maintained."
}
```

## APP-SCHEDULE-FIELDS-SWITCH-KEY

```json
{
  "unit": "none",
  "source": "TvScriptRepository schedule and media parser; application integration v1",
  "consumers": [
    "SharedDartProtocolAdapters",
    "ContractTests"
  ],
  "compatibility": "Preserve wire values; unknown/missing values must not trigger playback. No credentials or endpoints.",
  "sensitive": false,
  "featureIds": [
    "FEAT-TV-DEFINE"
  ],
  "testIds": [
    "DEFINE-01",
    "DEFINE-02",
    "DEFINE-05"
  ],
  "defineId": "APP-SCHEDULE-FIELDS-SWITCH-KEY",
  "symbol": "ScheduleFields.switchKey",
  "kind": "key",
  "value": "switch",
  "description": "ScheduleFields switchKey used by application adapters; centrally maintained."
}
```

## APP-SCHEDULE-FIELDS-PORT

```json
{
  "unit": "none",
  "source": "TvScriptRepository schedule and media parser; application integration v1",
  "consumers": [
    "SharedDartProtocolAdapters",
    "ContractTests"
  ],
  "compatibility": "Preserve wire values; unknown/missing values must not trigger playback. No credentials or endpoints.",
  "sensitive": false,
  "featureIds": [
    "FEAT-TV-DEFINE"
  ],
  "testIds": [
    "DEFINE-01",
    "DEFINE-02",
    "DEFINE-05"
  ],
  "defineId": "APP-SCHEDULE-FIELDS-PORT",
  "symbol": "ScheduleFields.port",
  "kind": "key",
  "value": "port",
  "description": "ScheduleFields port used by application adapters; centrally maintained."
}
```

## APP-SCHEDULE-FIELDS-LEADER

```json
{
  "unit": "none",
  "source": "TvScriptRepository schedule and media parser; application integration v1",
  "consumers": [
    "SharedDartProtocolAdapters",
    "ContractTests"
  ],
  "compatibility": "Preserve wire values; unknown/missing values must not trigger playback. No credentials or endpoints.",
  "sensitive": false,
  "featureIds": [
    "FEAT-TV-DEFINE"
  ],
  "testIds": [
    "DEFINE-01",
    "DEFINE-02",
    "DEFINE-05"
  ],
  "defineId": "APP-SCHEDULE-FIELDS-LEADER",
  "symbol": "ScheduleFields.leader",
  "kind": "key",
  "value": "leader",
  "description": "ScheduleFields leader used by application adapters; centrally maintained."
}
```

## APP-SCHEDULE-FIELDS-SCHEDULE-DISPLAY

```json
{
  "unit": "none",
  "source": "TvScriptRepository schedule and media parser; application integration v1",
  "consumers": [
    "SharedDartProtocolAdapters",
    "ContractTests"
  ],
  "compatibility": "Preserve wire values; unknown/missing values must not trigger playback. No credentials or endpoints.",
  "sensitive": false,
  "featureIds": [
    "FEAT-TV-DEFINE"
  ],
  "testIds": [
    "DEFINE-01",
    "DEFINE-02",
    "DEFINE-05"
  ],
  "defineId": "APP-SCHEDULE-FIELDS-SCHEDULE-DISPLAY",
  "symbol": "ScheduleFields.scheduleDisplay",
  "kind": "key",
  "value": "scheduleDisplay",
  "description": "ScheduleFields scheduleDisplay used by application adapters; centrally maintained."
}
```

## APP-SCHEDULE-FIELDS-DISPLAY-FIELDS

```json
{
  "unit": "none",
  "source": "TvScriptRepository schedule and media parser; application integration v1",
  "consumers": [
    "SharedDartProtocolAdapters",
    "ContractTests"
  ],
  "compatibility": "Preserve wire values; unknown/missing values must not trigger playback. No credentials or endpoints.",
  "sensitive": false,
  "featureIds": [
    "FEAT-TV-DEFINE"
  ],
  "testIds": [
    "DEFINE-01",
    "DEFINE-02",
    "DEFINE-05"
  ],
  "defineId": "APP-SCHEDULE-FIELDS-DISPLAY-FIELDS",
  "symbol": "ScheduleFields.displayFields",
  "kind": "key",
  "value": "displayFields",
  "description": "ScheduleFields displayFields used by application adapters; centrally maintained."
}
```

## APP-SCHEDULE-FIELDS-SITE-RULES

```json
{
  "unit": "none",
  "source": "TvScriptRepository schedule and media parser; application integration v1",
  "consumers": [
    "SharedDartProtocolAdapters",
    "ContractTests"
  ],
  "compatibility": "Preserve wire values; unknown/missing values must not trigger playback. No credentials or endpoints.",
  "sensitive": false,
  "featureIds": [
    "FEAT-TV-DEFINE"
  ],
  "testIds": [
    "DEFINE-01",
    "DEFINE-02",
    "DEFINE-05"
  ],
  "defineId": "APP-SCHEDULE-FIELDS-SITE-RULES",
  "symbol": "ScheduleFields.siteRules",
  "kind": "key",
  "value": "siteRules",
  "description": "ScheduleFields siteRules used by application adapters; centrally maintained."
}
```

## APP-SCHEDULE-FIELDS-TV-DISPLAY

```json
{
  "unit": "none",
  "source": "TvScriptRepository schedule and media parser; application integration v1",
  "consumers": [
    "SharedDartProtocolAdapters",
    "ContractTests"
  ],
  "compatibility": "Preserve wire values; unknown/missing values must not trigger playback. No credentials or endpoints.",
  "sensitive": false,
  "featureIds": [
    "FEAT-TV-DEFINE"
  ],
  "testIds": [
    "DEFINE-01",
    "DEFINE-02",
    "DEFINE-05"
  ],
  "defineId": "APP-SCHEDULE-FIELDS-TV-DISPLAY",
  "symbol": "ScheduleFields.tvDisplay",
  "kind": "key",
  "value": "tvDisplay",
  "description": "ScheduleFields tvDisplay used by application adapters; centrally maintained."
}
```

## APP-SCHEDULE-FIELDS-TV-SCHEDULE

```json
{
  "unit": "none",
  "source": "TvScriptRepository schedule and media parser; application integration v1",
  "consumers": [
    "SharedDartProtocolAdapters",
    "ContractTests"
  ],
  "compatibility": "Preserve wire values; unknown/missing values must not trigger playback. No credentials or endpoints.",
  "sensitive": false,
  "featureIds": [
    "FEAT-TV-DEFINE"
  ],
  "testIds": [
    "DEFINE-01",
    "DEFINE-02",
    "DEFINE-05"
  ],
  "defineId": "APP-SCHEDULE-FIELDS-TV-SCHEDULE",
  "symbol": "ScheduleFields.tvSchedule",
  "kind": "key",
  "value": "tvSchedule",
  "description": "ScheduleFields tvSchedule used by application adapters; centrally maintained."
}
```

## APP-SCHEDULE-FIELDS-CONTENT-CHECKSUM

```json
{
  "unit": "none",
  "source": "TvScriptRepository schedule and media parser; application integration v1",
  "consumers": [
    "SharedDartProtocolAdapters",
    "ContractTests"
  ],
  "compatibility": "Preserve wire values; unknown/missing values must not trigger playback. No credentials or endpoints.",
  "sensitive": false,
  "featureIds": [
    "FEAT-TV-DEFINE"
  ],
  "testIds": [
    "DEFINE-01",
    "DEFINE-02",
    "DEFINE-05"
  ],
  "defineId": "APP-SCHEDULE-FIELDS-CONTENT-CHECKSUM",
  "symbol": "ScheduleFields.contentChecksum",
  "kind": "key",
  "value": "contentChecksum",
  "description": "ScheduleFields contentChecksum used by application adapters; centrally maintained."
}
```

## APP-COURSE-POLICY-TIME-ZONE-OFFSET-MINUTES

```json
{
  "unit": "minutes",
  "source": "TvScriptRepository schedule and media parser; application integration v1",
  "consumers": [
    "SharedDartProtocolAdapters",
    "ContractTests"
  ],
  "compatibility": "Preserve wire values; unknown/missing values must not trigger playback. No credentials or endpoints.",
  "sensitive": false,
  "featureIds": [
    "FEAT-TV-DEFINE"
  ],
  "testIds": [
    "DEFINE-01",
    "DEFINE-02",
    "DEFINE-05"
  ],
  "defineId": "APP-COURSE-POLICY-TIME-ZONE-OFFSET-MINUTES",
  "symbol": "CoursePolicy.timeZoneOffsetMinutes",
  "kind": "integer",
  "value": 480,
  "description": "CoursePolicy timeZoneOffsetMinutes used by application adapters; centrally maintained."
}
```

## APP-DIAGNOSTIC-POLICY-MAX-STRING-LENGTH

```json
{
  "unit": "characters",
  "source": "TvScriptRepository schedule and media parser; application integration v1",
  "consumers": [
    "SharedDartProtocolAdapters",
    "ContractTests"
  ],
  "compatibility": "Preserve wire values; unknown/missing values must not trigger playback. No credentials or endpoints.",
  "sensitive": false,
  "featureIds": [
    "FEAT-TV-DEFINE"
  ],
  "testIds": [
    "DEFINE-01",
    "DEFINE-02",
    "DEFINE-05"
  ],
  "defineId": "APP-DIAGNOSTIC-POLICY-MAX-STRING-LENGTH",
  "symbol": "DiagnosticPolicy.maxStringLength",
  "kind": "integer",
  "value": 1024,
  "description": "DiagnosticPolicy maxStringLength used by application adapters; centrally maintained."
}
```

## APP-DIAGNOSTIC-POLICY-MAX-DEPTH

```json
{
  "unit": "count",
  "source": "TvScriptRepository schedule and media parser; application integration v1",
  "consumers": [
    "SharedDartProtocolAdapters",
    "ContractTests"
  ],
  "compatibility": "Preserve wire values; unknown/missing values must not trigger playback. No credentials or endpoints.",
  "sensitive": false,
  "featureIds": [
    "FEAT-TV-DEFINE"
  ],
  "testIds": [
    "DEFINE-01",
    "DEFINE-02",
    "DEFINE-05"
  ],
  "defineId": "APP-DIAGNOSTIC-POLICY-MAX-DEPTH",
  "symbol": "DiagnosticPolicy.maxDepth",
  "kind": "integer",
  "value": 6,
  "description": "DiagnosticPolicy maxDepth used by application adapters; centrally maintained."
}
```

## APP-DIAGNOSTIC-POLICY-MAX-COLLECTION-ENTRIES

```json
{
  "unit": "count",
  "source": "TvScriptRepository schedule and media parser; application integration v1",
  "consumers": [
    "SharedDartProtocolAdapters",
    "ContractTests"
  ],
  "compatibility": "Preserve wire values; unknown/missing values must not trigger playback. No credentials or endpoints.",
  "sensitive": false,
  "featureIds": [
    "FEAT-TV-DEFINE"
  ],
  "testIds": [
    "DEFINE-01",
    "DEFINE-02",
    "DEFINE-05"
  ],
  "defineId": "APP-DIAGNOSTIC-POLICY-MAX-COLLECTION-ENTRIES",
  "symbol": "DiagnosticPolicy.maxCollectionEntries",
  "kind": "integer",
  "value": 32,
  "description": "DiagnosticPolicy maxCollectionEntries used by application adapters; centrally maintained."
}
```

## APP-APPLICATION-FIELDS-MEDIA-RESOURCES

```json
{
  "unit": "none",
  "source": "TvScriptRepository schedule and media parser; application integration v1",
  "consumers": [
    "SharedDartProtocolAdapters",
    "ContractTests"
  ],
  "compatibility": "Preserve wire values; unknown/missing values must not trigger playback. No credentials or endpoints.",
  "sensitive": false,
  "featureIds": [
    "FEAT-TV-DEFINE"
  ],
  "testIds": [
    "DEFINE-01",
    "DEFINE-02",
    "DEFINE-05"
  ],
  "defineId": "APP-APPLICATION-FIELDS-MEDIA-RESOURCES",
  "symbol": "ApplicationFields.mediaResources",
  "kind": "key",
  "value": "mediaResources",
  "description": "ApplicationFields mediaResources used by application adapters; centrally maintained."
}
```

## APP-APPLICATION-FIELDS-UPDATE-FEED

```json
{
  "unit": "none",
  "source": "TvScriptRepository schedule and media parser; application integration v1",
  "consumers": [
    "SharedDartProtocolAdapters",
    "ContractTests"
  ],
  "compatibility": "Preserve wire values; unknown/missing values must not trigger playback. No credentials or endpoints.",
  "sensitive": false,
  "featureIds": [
    "FEAT-TV-DEFINE"
  ],
  "testIds": [
    "DEFINE-01",
    "DEFINE-02",
    "DEFINE-05"
  ],
  "defineId": "APP-APPLICATION-FIELDS-UPDATE-FEED",
  "symbol": "ApplicationFields.updateFeed",
  "kind": "key",
  "value": "updateFeed",
  "description": "ApplicationFields updateFeed used by application adapters; centrally maintained."
}
```

## APP-APPLICATION-FIELDS-PAIRING-SCHEME

```json
{
  "unit": "none",
  "source": "TvScriptRepository schedule and media parser; application integration v1",
  "consumers": [
    "SharedDartProtocolAdapters",
    "ContractTests"
  ],
  "compatibility": "Preserve wire values; unknown/missing values must not trigger playback. No credentials or endpoints.",
  "sensitive": false,
  "featureIds": [
    "FEAT-TV-DEFINE"
  ],
  "testIds": [
    "DEFINE-01",
    "DEFINE-02",
    "DEFINE-05"
  ],
  "defineId": "APP-APPLICATION-FIELDS-PAIRING-SCHEME",
  "symbol": "ApplicationFields.pairingScheme",
  "kind": "string",
  "value": "infini-tv",
  "description": "ApplicationFields pairingScheme used by application adapters; centrally maintained."
}
```

## APP-APPLICATION-FIELDS-PAIRING-HOST

```json
{
  "unit": "none",
  "source": "TvScriptRepository schedule and media parser; application integration v1",
  "consumers": [
    "SharedDartProtocolAdapters",
    "ContractTests"
  ],
  "compatibility": "Preserve wire values; unknown/missing values must not trigger playback. No credentials or endpoints.",
  "sensitive": false,
  "featureIds": [
    "FEAT-TV-DEFINE"
  ],
  "testIds": [
    "DEFINE-01",
    "DEFINE-02",
    "DEFINE-05"
  ],
  "defineId": "APP-APPLICATION-FIELDS-PAIRING-HOST",
  "symbol": "ApplicationFields.pairingHost",
  "kind": "string",
  "value": "pair",
  "description": "ApplicationFields pairingHost used by application adapters; centrally maintained."
}
```

## APP-RUNTIME-DEFAULTS-HEARTBEAT-INTERVAL-MS

```json
{
  "unit": "milliseconds",
  "source": "MainActivityBase polling and ScreenPlaybackController updateSessionClock",
  "consumers": [
    "SharedDartProtocolAdapters",
    "ContractTests"
  ],
  "compatibility": "Preserve wire values; unknown/missing values must not trigger playback. No credentials or endpoints.",
  "sensitive": false,
  "featureIds": [
    "FEAT-TV-DEFINE"
  ],
  "testIds": [
    "DEFINE-01",
    "DEFINE-02",
    "DEFINE-05"
  ],
  "defineId": "APP-RUNTIME-DEFAULTS-HEARTBEAT-INTERVAL-MS",
  "symbol": "RuntimeDefaults.heartbeatIntervalMs",
  "kind": "integer",
  "value": 15000,
  "description": "RuntimeDefaults heartbeatIntervalMs; centralized application integration declaration."
}
```

## APP-RUNTIME-DEFAULTS-CHECKSUM-INTERVAL-MS

```json
{
  "unit": "milliseconds",
  "source": "MainActivityBase polling and ScreenPlaybackController updateSessionClock",
  "consumers": [
    "SharedDartProtocolAdapters",
    "ContractTests"
  ],
  "compatibility": "Preserve wire values; unknown/missing values must not trigger playback. No credentials or endpoints.",
  "sensitive": false,
  "featureIds": [
    "FEAT-TV-DEFINE"
  ],
  "testIds": [
    "DEFINE-01",
    "DEFINE-02",
    "DEFINE-05"
  ],
  "defineId": "APP-RUNTIME-DEFAULTS-CHECKSUM-INTERVAL-MS",
  "symbol": "RuntimeDefaults.checksumIntervalMs",
  "kind": "integer",
  "value": 300000,
  "description": "RuntimeDefaults checksumIntervalMs; centralized application integration declaration."
}
```

## APP-RUNTIME-DEFAULTS-PAIRING-INTERVAL-MS

```json
{
  "unit": "milliseconds",
  "source": "MainActivityBase polling and ScreenPlaybackController updateSessionClock",
  "consumers": [
    "SharedDartProtocolAdapters",
    "ContractTests"
  ],
  "compatibility": "Preserve wire values; unknown/missing values must not trigger playback. No credentials or endpoints.",
  "sensitive": false,
  "featureIds": [
    "FEAT-TV-DEFINE"
  ],
  "testIds": [
    "DEFINE-01",
    "DEFINE-02",
    "DEFINE-05"
  ],
  "defineId": "APP-RUNTIME-DEFAULTS-PAIRING-INTERVAL-MS",
  "symbol": "RuntimeDefaults.pairingIntervalMs",
  "kind": "integer",
  "value": 10000,
  "description": "RuntimeDefaults pairingIntervalMs; centralized application integration declaration."
}
```

## APP-RUNTIME-DEFAULTS-MAX-HALF-RTT-MS

```json
{
  "unit": "milliseconds",
  "source": "MainActivityBase polling and ScreenPlaybackController updateSessionClock",
  "consumers": [
    "SharedDartProtocolAdapters",
    "ContractTests"
  ],
  "compatibility": "Preserve wire values; unknown/missing values must not trigger playback. No credentials or endpoints.",
  "sensitive": false,
  "featureIds": [
    "FEAT-TV-DEFINE"
  ],
  "testIds": [
    "DEFINE-01",
    "DEFINE-02",
    "DEFINE-05"
  ],
  "defineId": "APP-RUNTIME-DEFAULTS-MAX-HALF-RTT-MS",
  "symbol": "RuntimeDefaults.maxHalfRttMs",
  "kind": "integer",
  "value": 750,
  "description": "RuntimeDefaults maxHalfRttMs; centralized application integration declaration."
}
```

## APP-RUNTIME-DEFAULTS-FINISH-RETURN-MS

```json
{
  "unit": "milliseconds",
  "source": "MainActivityBase polling and ScreenPlaybackController updateSessionClock",
  "consumers": [
    "SharedDartProtocolAdapters",
    "ContractTests"
  ],
  "compatibility": "Preserve wire values; unknown/missing values must not trigger playback. No credentials or endpoints.",
  "sensitive": false,
  "featureIds": [
    "FEAT-TV-DEFINE"
  ],
  "testIds": [
    "DEFINE-01",
    "DEFINE-02",
    "DEFINE-05"
  ],
  "defineId": "APP-RUNTIME-DEFAULTS-FINISH-RETURN-MS",
  "symbol": "RuntimeDefaults.finishReturnMs",
  "kind": "integer",
  "value": 30000,
  "description": "RuntimeDefaults finishReturnMs; centralized application integration declaration."
}
```

## APP-PLAYBACK-POLICY-PLAN-SCHEMA-VERSION

```json
{
  "unit": "count",
  "source": "MainActivityBase ready values; WaterfallPlaybackController window; TrainingTimelineController transition fraction",
  "consumers": [
    "SharedDartProtocolAdapters",
    "ContractTests"
  ],
  "compatibility": "Preserve wire values; unknown/missing values must not trigger playback. No credentials or endpoints.",
  "sensitive": false,
  "featureIds": [
    "FEAT-TV-DEFINE"
  ],
  "testIds": [
    "DEFINE-01",
    "DEFINE-02",
    "DEFINE-05"
  ],
  "defineId": "APP-PLAYBACK-POLICY-PLAN-SCHEMA-VERSION",
  "symbol": "PlaybackPolicy.planSchemaVersion",
  "kind": "integer",
  "value": 1,
  "description": "PlaybackPolicy planSchemaVersion; centralized application integration declaration."
}
```

## APP-PLAYBACK-POLICY-WARMUP-READY-SECONDS

```json
{
  "unit": "seconds",
  "source": "MainActivityBase ready values; WaterfallPlaybackController window; TrainingTimelineController transition fraction",
  "consumers": [
    "SharedDartProtocolAdapters",
    "ContractTests"
  ],
  "compatibility": "Preserve wire values; unknown/missing values must not trigger playback. No credentials or endpoints.",
  "sensitive": false,
  "featureIds": [
    "FEAT-TV-DEFINE"
  ],
  "testIds": [
    "DEFINE-01",
    "DEFINE-02",
    "DEFINE-05"
  ],
  "defineId": "APP-PLAYBACK-POLICY-WARMUP-READY-SECONDS",
  "symbol": "PlaybackPolicy.warmupReadySeconds",
  "kind": "integer",
  "value": 15,
  "description": "PlaybackPolicy warmupReadySeconds; centralized application integration declaration."
}
```

## APP-PLAYBACK-POLICY-WORKOUT-READY-SECONDS

```json
{
  "unit": "seconds",
  "source": "MainActivityBase ready values; WaterfallPlaybackController window; TrainingTimelineController transition fraction",
  "consumers": [
    "SharedDartProtocolAdapters",
    "ContractTests"
  ],
  "compatibility": "Preserve wire values; unknown/missing values must not trigger playback. No credentials or endpoints.",
  "sensitive": false,
  "featureIds": [
    "FEAT-TV-DEFINE"
  ],
  "testIds": [
    "DEFINE-01",
    "DEFINE-02",
    "DEFINE-05"
  ],
  "defineId": "APP-PLAYBACK-POLICY-WORKOUT-READY-SECONDS",
  "symbol": "PlaybackPolicy.workoutReadySeconds",
  "kind": "integer",
  "value": 15,
  "description": "PlaybackPolicy workoutReadySeconds; centralized application integration declaration."
}
```

## APP-PLAYBACK-POLICY-COOLDOWN-READY-SECONDS

```json
{
  "unit": "seconds",
  "source": "MainActivityBase ready values; WaterfallPlaybackController window; TrainingTimelineController transition fraction",
  "consumers": [
    "SharedDartProtocolAdapters",
    "ContractTests"
  ],
  "compatibility": "Preserve wire values; unknown/missing values must not trigger playback. No credentials or endpoints.",
  "sensitive": false,
  "featureIds": [
    "FEAT-TV-DEFINE"
  ],
  "testIds": [
    "DEFINE-01",
    "DEFINE-02",
    "DEFINE-05"
  ],
  "defineId": "APP-PLAYBACK-POLICY-COOLDOWN-READY-SECONDS",
  "symbol": "PlaybackPolicy.cooldownReadySeconds",
  "kind": "integer",
  "value": 10,
  "description": "PlaybackPolicy cooldownReadySeconds; centralized application integration declaration."
}
```

## APP-PLAYBACK-POLICY-WATERFALL-WINDOW-SIZE

```json
{
  "unit": "count",
  "source": "MainActivityBase ready values; WaterfallPlaybackController window; TrainingTimelineController transition fraction",
  "consumers": [
    "SharedDartProtocolAdapters",
    "ContractTests"
  ],
  "compatibility": "Preserve wire values; unknown/missing values must not trigger playback. No credentials or endpoints.",
  "sensitive": false,
  "featureIds": [
    "FEAT-TV-DEFINE"
  ],
  "testIds": [
    "DEFINE-01",
    "DEFINE-02",
    "DEFINE-05"
  ],
  "defineId": "APP-PLAYBACK-POLICY-WATERFALL-WINDOW-SIZE",
  "symbol": "PlaybackPolicy.waterfallWindowSize",
  "kind": "integer",
  "value": 3,
  "description": "PlaybackPolicy waterfallWindowSize; centralized application integration declaration."
}
```

## APP-PLAYBACK-POLICY-TRANSITION-RETAINED-NUMERATOR

```json
{
  "unit": "count",
  "source": "MainActivityBase ready values; WaterfallPlaybackController window; TrainingTimelineController transition fraction",
  "consumers": [
    "SharedDartProtocolAdapters",
    "ContractTests"
  ],
  "compatibility": "Preserve wire values; unknown/missing values must not trigger playback. No credentials or endpoints.",
  "sensitive": false,
  "featureIds": [
    "FEAT-TV-DEFINE"
  ],
  "testIds": [
    "DEFINE-01",
    "DEFINE-02",
    "DEFINE-05"
  ],
  "defineId": "APP-PLAYBACK-POLICY-TRANSITION-RETAINED-NUMERATOR",
  "symbol": "PlaybackPolicy.transitionRetainedNumerator",
  "kind": "integer",
  "value": 2,
  "description": "PlaybackPolicy transitionRetainedNumerator; centralized application integration declaration."
}
```

## APP-PLAYBACK-POLICY-TRANSITION-RETAINED-DENOMINATOR

```json
{
  "unit": "count",
  "source": "MainActivityBase ready values; WaterfallPlaybackController window; TrainingTimelineController transition fraction",
  "consumers": [
    "SharedDartProtocolAdapters",
    "ContractTests"
  ],
  "compatibility": "Preserve wire values; unknown/missing values must not trigger playback. No credentials or endpoints.",
  "sensitive": false,
  "featureIds": [
    "FEAT-TV-DEFINE"
  ],
  "testIds": [
    "DEFINE-01",
    "DEFINE-02",
    "DEFINE-05"
  ],
  "defineId": "APP-PLAYBACK-POLICY-TRANSITION-RETAINED-DENOMINATOR",
  "symbol": "PlaybackPolicy.transitionRetainedDenominator",
  "kind": "integer",
  "value": 3,
  "description": "PlaybackPolicy transitionRetainedDenominator; centralized application integration declaration."
}
```

## APP-TRANSPORT-POLICY-CONNECT-TIMEOUT-MS

```json
{
  "unit": "milliseconds",
  "source": "TvScriptRepositoryCoreApi timeout baseline; new bounded Dart queue and payload guards",
  "consumers": [
    "SharedDartProtocolAdapters",
    "ContractTests"
  ],
  "compatibility": "Preserve wire values; unknown/missing values must not trigger playback. No credentials or endpoints.",
  "sensitive": false,
  "featureIds": [
    "FEAT-TV-DEFINE"
  ],
  "testIds": [
    "DEFINE-01",
    "DEFINE-02",
    "DEFINE-05"
  ],
  "defineId": "APP-TRANSPORT-POLICY-CONNECT-TIMEOUT-MS",
  "symbol": "TransportPolicy.connectTimeoutMs",
  "kind": "integer",
  "value": 8000,
  "description": "TransportPolicy connectTimeoutMs; centralized application integration declaration."
}
```

## APP-TRANSPORT-POLICY-SEND-TIMEOUT-MS

```json
{
  "unit": "milliseconds",
  "source": "TvScriptRepositoryCoreApi timeout baseline; new bounded Dart queue and payload guards",
  "consumers": [
    "SharedDartProtocolAdapters",
    "ContractTests"
  ],
  "compatibility": "Preserve wire values; unknown/missing values must not trigger playback. No credentials or endpoints.",
  "sensitive": false,
  "featureIds": [
    "FEAT-TV-DEFINE"
  ],
  "testIds": [
    "DEFINE-01",
    "DEFINE-02",
    "DEFINE-05"
  ],
  "defineId": "APP-TRANSPORT-POLICY-SEND-TIMEOUT-MS",
  "symbol": "TransportPolicy.sendTimeoutMs",
  "kind": "integer",
  "value": 20000,
  "description": "TransportPolicy sendTimeoutMs; centralized application integration declaration."
}
```

## APP-TRANSPORT-POLICY-RECEIVE-TIMEOUT-MS

```json
{
  "unit": "milliseconds",
  "source": "TvScriptRepositoryCoreApi timeout baseline; new bounded Dart queue and payload guards",
  "consumers": [
    "SharedDartProtocolAdapters",
    "ContractTests"
  ],
  "compatibility": "Preserve wire values; unknown/missing values must not trigger playback. No credentials or endpoints.",
  "sensitive": false,
  "featureIds": [
    "FEAT-TV-DEFINE"
  ],
  "testIds": [
    "DEFINE-01",
    "DEFINE-02",
    "DEFINE-05"
  ],
  "defineId": "APP-TRANSPORT-POLICY-RECEIVE-TIMEOUT-MS",
  "symbol": "TransportPolicy.receiveTimeoutMs",
  "kind": "integer",
  "value": 20000,
  "description": "TransportPolicy receiveTimeoutMs; centralized application integration declaration."
}
```

## APP-TRANSPORT-POLICY-DOWNLOAD-TIMEOUT-MS

```json
{
  "unit": "milliseconds",
  "source": "TvScriptRepositoryCoreApi timeout baseline; new bounded Dart queue and payload guards",
  "consumers": [
    "SharedDartProtocolAdapters",
    "ContractTests"
  ],
  "compatibility": "Preserve wire values; unknown/missing values must not trigger playback. No credentials or endpoints.",
  "sensitive": false,
  "featureIds": [
    "FEAT-TV-DEFINE"
  ],
  "testIds": [
    "DEFINE-01",
    "DEFINE-02",
    "DEFINE-05"
  ],
  "defineId": "APP-TRANSPORT-POLICY-DOWNLOAD-TIMEOUT-MS",
  "symbol": "TransportPolicy.downloadTimeoutMs",
  "kind": "integer",
  "value": 60000,
  "description": "TransportPolicy downloadTimeoutMs; centralized application integration declaration."
}
```

## APP-TRANSPORT-POLICY-GET-MAX-ATTEMPTS

```json
{
  "unit": "count",
  "source": "TvScriptRepositoryCoreApi timeout baseline; new bounded Dart queue and payload guards",
  "consumers": [
    "SharedDartProtocolAdapters",
    "ContractTests"
  ],
  "compatibility": "Preserve wire values; unknown/missing values must not trigger playback. No credentials or endpoints.",
  "sensitive": false,
  "featureIds": [
    "FEAT-TV-DEFINE"
  ],
  "testIds": [
    "DEFINE-01",
    "DEFINE-02",
    "DEFINE-05"
  ],
  "defineId": "APP-TRANSPORT-POLICY-GET-MAX-ATTEMPTS",
  "symbol": "TransportPolicy.getMaxAttempts",
  "kind": "integer",
  "value": 3,
  "description": "TransportPolicy getMaxAttempts; centralized application integration declaration."
}
```

## APP-TRANSPORT-POLICY-GET-RETRY-DELAY-MS

```json
{
  "unit": "milliseconds",
  "source": "TvScriptRepositoryCoreApi timeout baseline; new bounded Dart queue and payload guards",
  "consumers": [
    "SharedDartProtocolAdapters",
    "ContractTests"
  ],
  "compatibility": "Preserve wire values; unknown/missing values must not trigger playback. No credentials or endpoints.",
  "sensitive": false,
  "featureIds": [
    "FEAT-TV-DEFINE"
  ],
  "testIds": [
    "DEFINE-01",
    "DEFINE-02",
    "DEFINE-05"
  ],
  "defineId": "APP-TRANSPORT-POLICY-GET-RETRY-DELAY-MS",
  "symbol": "TransportPolicy.getRetryDelayMs",
  "kind": "integer",
  "value": 1000,
  "description": "TransportPolicy getRetryDelayMs; centralized application integration declaration."
}
```

## APP-TRANSPORT-POLICY-MAX-PENDING-MEDIA

```json
{
  "unit": "count",
  "source": "TvScriptRepositoryCoreApi timeout baseline; new bounded Dart queue and payload guards",
  "consumers": [
    "SharedDartProtocolAdapters",
    "ContractTests"
  ],
  "compatibility": "Preserve wire values; unknown/missing values must not trigger playback. No credentials or endpoints.",
  "sensitive": false,
  "featureIds": [
    "FEAT-TV-DEFINE"
  ],
  "testIds": [
    "DEFINE-01",
    "DEFINE-02",
    "DEFINE-05"
  ],
  "defineId": "APP-TRANSPORT-POLICY-MAX-PENDING-MEDIA",
  "symbol": "TransportPolicy.maxPendingMedia",
  "kind": "integer",
  "value": 32,
  "description": "TransportPolicy maxPendingMedia; centralized application integration declaration."
}
```

## APP-TRANSPORT-POLICY-MAX-MQTT-PAYLOAD-BYTES

```json
{
  "unit": "bytes",
  "source": "TvScriptRepositoryCoreApi timeout baseline; new bounded Dart queue and payload guards",
  "consumers": [
    "SharedDartProtocolAdapters",
    "ContractTests"
  ],
  "compatibility": "Preserve wire values; unknown/missing values must not trigger playback. No credentials or endpoints.",
  "sensitive": false,
  "featureIds": [
    "FEAT-TV-DEFINE"
  ],
  "testIds": [
    "DEFINE-01",
    "DEFINE-02",
    "DEFINE-05"
  ],
  "defineId": "APP-TRANSPORT-POLICY-MAX-MQTT-PAYLOAD-BYTES",
  "symbol": "TransportPolicy.maxMqttPayloadBytes",
  "kind": "integer",
  "value": 262144,
  "description": "TransportPolicy maxMqttPayloadBytes; centralized application integration declaration."
}
```

## APP-COURSE-FIELDS-SECTIONS

```json
{
  "unit": "none",
  "source": "TvScriptRepositoryCourseParser/TrainingParser field names",
  "consumers": [
    "SharedDartProtocolAdapters",
    "ContractTests"
  ],
  "compatibility": "Preserve wire values; unknown/missing values must not trigger playback. No credentials or endpoints.",
  "sensitive": false,
  "featureIds": [
    "FEAT-TV-DEFINE"
  ],
  "testIds": [
    "DEFINE-01",
    "DEFINE-02",
    "DEFINE-05"
  ],
  "defineId": "APP-COURSE-FIELDS-SECTIONS",
  "symbol": "CourseFields.sections",
  "kind": "key",
  "value": "sections",
  "description": "CourseFields sections; centralized application integration declaration."
}
```

## APP-COURSE-FIELDS-WARMUP

```json
{
  "unit": "none",
  "source": "TvScriptRepositoryCourseParser/TrainingParser field names",
  "consumers": [
    "SharedDartProtocolAdapters",
    "ContractTests"
  ],
  "compatibility": "Preserve wire values; unknown/missing values must not trigger playback. No credentials or endpoints.",
  "sensitive": false,
  "featureIds": [
    "FEAT-TV-DEFINE"
  ],
  "testIds": [
    "DEFINE-01",
    "DEFINE-02",
    "DEFINE-05"
  ],
  "defineId": "APP-COURSE-FIELDS-WARMUP",
  "symbol": "CourseFields.warmup",
  "kind": "key",
  "value": "warmup",
  "description": "CourseFields warmup; centralized application integration declaration."
}
```

## APP-COURSE-FIELDS-COOLDOWN

```json
{
  "unit": "none",
  "source": "TvScriptRepositoryCourseParser/TrainingParser field names",
  "consumers": [
    "SharedDartProtocolAdapters",
    "ContractTests"
  ],
  "compatibility": "Preserve wire values; unknown/missing values must not trigger playback. No credentials or endpoints.",
  "sensitive": false,
  "featureIds": [
    "FEAT-TV-DEFINE"
  ],
  "testIds": [
    "DEFINE-01",
    "DEFINE-02",
    "DEFINE-05"
  ],
  "defineId": "APP-COURSE-FIELDS-COOLDOWN",
  "symbol": "CourseFields.cooldown",
  "kind": "key",
  "value": "cooldown",
  "description": "CourseFields cooldown; centralized application integration declaration."
}
```

## APP-COURSE-FIELDS-PLAN

```json
{
  "unit": "none",
  "source": "TvScriptRepositoryCourseParser/TrainingParser field names",
  "consumers": [
    "SharedDartProtocolAdapters",
    "ContractTests"
  ],
  "compatibility": "Preserve wire values; unknown/missing values must not trigger playback. No credentials or endpoints.",
  "sensitive": false,
  "featureIds": [
    "FEAT-TV-DEFINE"
  ],
  "testIds": [
    "DEFINE-01",
    "DEFINE-02",
    "DEFINE-05"
  ],
  "defineId": "APP-COURSE-FIELDS-PLAN",
  "symbol": "CourseFields.plan",
  "kind": "key",
  "value": "plan",
  "description": "CourseFields plan; centralized application integration declaration."
}
```

## APP-COURSE-FIELDS-TRAINING-PANEL

```json
{
  "unit": "none",
  "source": "TvScriptRepositoryCourseParser/TrainingParser field names",
  "consumers": [
    "SharedDartProtocolAdapters",
    "ContractTests"
  ],
  "compatibility": "Preserve wire values; unknown/missing values must not trigger playback. No credentials or endpoints.",
  "sensitive": false,
  "featureIds": [
    "FEAT-TV-DEFINE"
  ],
  "testIds": [
    "DEFINE-01",
    "DEFINE-02",
    "DEFINE-05"
  ],
  "defineId": "APP-COURSE-FIELDS-TRAINING-PANEL",
  "symbol": "CourseFields.trainingPanel",
  "kind": "key",
  "value": "trainingPanel",
  "description": "CourseFields trainingPanel; centralized application integration declaration."
}
```

## APP-COURSE-FIELDS-READY-DURATIONS

```json
{
  "unit": "none",
  "source": "TvScriptRepositoryCourseParser/TrainingParser field names",
  "consumers": [
    "SharedDartProtocolAdapters",
    "ContractTests"
  ],
  "compatibility": "Preserve wire values; unknown/missing values must not trigger playback. No credentials or endpoints.",
  "sensitive": false,
  "featureIds": [
    "FEAT-TV-DEFINE"
  ],
  "testIds": [
    "DEFINE-01",
    "DEFINE-02",
    "DEFINE-05"
  ],
  "defineId": "APP-COURSE-FIELDS-READY-DURATIONS",
  "symbol": "CourseFields.readyDurations",
  "kind": "key",
  "value": "readyDurations",
  "description": "CourseFields readyDurations; centralized application integration declaration."
}
```

## APP-COURSE-FIELDS-WARMUP-SECONDS

```json
{
  "unit": "none",
  "source": "TvScriptRepositoryCourseParser/TrainingParser field names",
  "consumers": [
    "SharedDartProtocolAdapters",
    "ContractTests"
  ],
  "compatibility": "Preserve wire values; unknown/missing values must not trigger playback. No credentials or endpoints.",
  "sensitive": false,
  "featureIds": [
    "FEAT-TV-DEFINE"
  ],
  "testIds": [
    "DEFINE-01",
    "DEFINE-02",
    "DEFINE-05"
  ],
  "defineId": "APP-COURSE-FIELDS-WARMUP-SECONDS",
  "symbol": "CourseFields.warmupSeconds",
  "kind": "key",
  "value": "warmupSeconds",
  "description": "CourseFields warmupSeconds; centralized application integration declaration."
}
```

## APP-COURSE-FIELDS-WORKOUT-SECONDS

```json
{
  "unit": "none",
  "source": "TvScriptRepositoryCourseParser/TrainingParser field names",
  "consumers": [
    "SharedDartProtocolAdapters",
    "ContractTests"
  ],
  "compatibility": "Preserve wire values; unknown/missing values must not trigger playback. No credentials or endpoints.",
  "sensitive": false,
  "featureIds": [
    "FEAT-TV-DEFINE"
  ],
  "testIds": [
    "DEFINE-01",
    "DEFINE-02",
    "DEFINE-05"
  ],
  "defineId": "APP-COURSE-FIELDS-WORKOUT-SECONDS",
  "symbol": "CourseFields.workoutSeconds",
  "kind": "key",
  "value": "workoutSeconds",
  "description": "CourseFields workoutSeconds; centralized application integration declaration."
}
```

## APP-COURSE-FIELDS-COOLDOWN-SECONDS

```json
{
  "unit": "none",
  "source": "TvScriptRepositoryCourseParser/TrainingParser field names",
  "consumers": [
    "SharedDartProtocolAdapters",
    "ContractTests"
  ],
  "compatibility": "Preserve wire values; unknown/missing values must not trigger playback. No credentials or endpoints.",
  "sensitive": false,
  "featureIds": [
    "FEAT-TV-DEFINE"
  ],
  "testIds": [
    "DEFINE-01",
    "DEFINE-02",
    "DEFINE-05"
  ],
  "defineId": "APP-COURSE-FIELDS-COOLDOWN-SECONDS",
  "symbol": "CourseFields.cooldownSeconds",
  "kind": "key",
  "value": "cooldownSeconds",
  "description": "CourseFields cooldownSeconds; centralized application integration declaration."
}
```

## APP-COURSE-FIELDS-ID

```json
{
  "unit": "none",
  "source": "TvScriptRepositoryCourseParser/TrainingParser field names",
  "consumers": [
    "SharedDartProtocolAdapters",
    "ContractTests"
  ],
  "compatibility": "Preserve wire values; unknown/missing values must not trigger playback. No credentials or endpoints.",
  "sensitive": false,
  "featureIds": [
    "FEAT-TV-DEFINE"
  ],
  "testIds": [
    "DEFINE-01",
    "DEFINE-02",
    "DEFINE-05"
  ],
  "defineId": "APP-COURSE-FIELDS-ID",
  "symbol": "CourseFields.id",
  "kind": "key",
  "value": "id",
  "description": "CourseFields id; centralized application integration declaration."
}
```

## APP-COURSE-FIELDS-NAME

```json
{
  "unit": "none",
  "source": "TvScriptRepositoryCourseParser/TrainingParser field names",
  "consumers": [
    "SharedDartProtocolAdapters",
    "ContractTests"
  ],
  "compatibility": "Preserve wire values; unknown/missing values must not trigger playback. No credentials or endpoints.",
  "sensitive": false,
  "featureIds": [
    "FEAT-TV-DEFINE"
  ],
  "testIds": [
    "DEFINE-01",
    "DEFINE-02",
    "DEFINE-05"
  ],
  "defineId": "APP-COURSE-FIELDS-NAME",
  "symbol": "CourseFields.nameKey",
  "kind": "key",
  "value": "name",
  "description": "CourseFields name; centralized application integration declaration."
}
```

## APP-COURSE-FIELDS-VERSION

```json
{
  "unit": "none",
  "source": "TvScriptRepositoryCourseParser/TrainingParser field names",
  "consumers": [
    "SharedDartProtocolAdapters",
    "ContractTests"
  ],
  "compatibility": "Preserve wire values; unknown/missing values must not trigger playback. No credentials or endpoints.",
  "sensitive": false,
  "featureIds": [
    "FEAT-TV-DEFINE"
  ],
  "testIds": [
    "DEFINE-01",
    "DEFINE-02",
    "DEFINE-05"
  ],
  "defineId": "APP-COURSE-FIELDS-VERSION",
  "symbol": "CourseFields.version",
  "kind": "key",
  "value": "version",
  "description": "CourseFields version; centralized application integration declaration."
}
```

## APP-COURSE-FIELDS-CREATOR

```json
{
  "unit": "none",
  "source": "TvScriptRepositoryCourseParser/TrainingParser field names",
  "consumers": [
    "SharedDartProtocolAdapters",
    "ContractTests"
  ],
  "compatibility": "Preserve wire values; unknown/missing values must not trigger playback. No credentials or endpoints.",
  "sensitive": false,
  "featureIds": [
    "FEAT-TV-DEFINE"
  ],
  "testIds": [
    "DEFINE-01",
    "DEFINE-02",
    "DEFINE-05"
  ],
  "defineId": "APP-COURSE-FIELDS-CREATOR",
  "symbol": "CourseFields.creator",
  "kind": "key",
  "value": "creator",
  "description": "CourseFields creator; centralized application integration declaration."
}
```

## APP-COURSE-FIELDS-DESCRIPTION

```json
{
  "unit": "none",
  "source": "TvScriptRepositoryCourseParser/TrainingParser field names",
  "consumers": [
    "SharedDartProtocolAdapters",
    "ContractTests"
  ],
  "compatibility": "Preserve wire values; unknown/missing values must not trigger playback. No credentials or endpoints.",
  "sensitive": false,
  "featureIds": [
    "FEAT-TV-DEFINE"
  ],
  "testIds": [
    "DEFINE-01",
    "DEFINE-02",
    "DEFINE-05"
  ],
  "defineId": "APP-COURSE-FIELDS-DESCRIPTION",
  "symbol": "CourseFields.description",
  "kind": "key",
  "value": "description",
  "description": "CourseFields description; centralized application integration declaration."
}
```

## APP-COURSE-FIELDS-TOPIC

```json
{
  "unit": "none",
  "source": "TvScriptRepositoryCourseParser/TrainingParser field names",
  "consumers": [
    "SharedDartProtocolAdapters",
    "ContractTests"
  ],
  "compatibility": "Preserve wire values; unknown/missing values must not trigger playback. No credentials or endpoints.",
  "sensitive": false,
  "featureIds": [
    "FEAT-TV-DEFINE"
  ],
  "testIds": [
    "DEFINE-01",
    "DEFINE-02",
    "DEFINE-05"
  ],
  "defineId": "APP-COURSE-FIELDS-TOPIC",
  "symbol": "CourseFields.topic",
  "kind": "key",
  "value": "topic",
  "description": "CourseFields topic; centralized application integration declaration."
}
```

## APP-COURSE-FIELDS-SET-COUNT

```json
{
  "unit": "none",
  "source": "TvScriptRepositoryCourseParser/TrainingParser field names",
  "consumers": [
    "SharedDartProtocolAdapters",
    "ContractTests"
  ],
  "compatibility": "Preserve wire values; unknown/missing values must not trigger playback. No credentials or endpoints.",
  "sensitive": false,
  "featureIds": [
    "FEAT-TV-DEFINE"
  ],
  "testIds": [
    "DEFINE-01",
    "DEFINE-02",
    "DEFINE-05"
  ],
  "defineId": "APP-COURSE-FIELDS-SET-COUNT",
  "symbol": "CourseFields.setCount",
  "kind": "key",
  "value": "setCount",
  "description": "CourseFields setCount; centralized application integration declaration."
}
```

## APP-COURSE-FIELDS-BREAK-COUNT

```json
{
  "unit": "none",
  "source": "TvScriptRepositoryCourseParser/TrainingParser field names",
  "consumers": [
    "SharedDartProtocolAdapters",
    "ContractTests"
  ],
  "compatibility": "Preserve wire values; unknown/missing values must not trigger playback. No credentials or endpoints.",
  "sensitive": false,
  "featureIds": [
    "FEAT-TV-DEFINE"
  ],
  "testIds": [
    "DEFINE-01",
    "DEFINE-02",
    "DEFINE-05"
  ],
  "defineId": "APP-COURSE-FIELDS-BREAK-COUNT",
  "symbol": "CourseFields.breakCount",
  "kind": "key",
  "value": "breakCount",
  "description": "CourseFields breakCount; centralized application integration declaration."
}
```

## APP-COURSE-FIELDS-TITLE

```json
{
  "unit": "none",
  "source": "TvScriptRepositoryCourseParser/TrainingParser field names",
  "consumers": [
    "SharedDartProtocolAdapters",
    "ContractTests"
  ],
  "compatibility": "Preserve wire values; unknown/missing values must not trigger playback. No credentials or endpoints.",
  "sensitive": false,
  "featureIds": [
    "FEAT-TV-DEFINE"
  ],
  "testIds": [
    "DEFINE-01",
    "DEFINE-02",
    "DEFINE-05"
  ],
  "defineId": "APP-COURSE-FIELDS-TITLE",
  "symbol": "CourseFields.title",
  "kind": "key",
  "value": "title",
  "description": "CourseFields title; centralized application integration declaration."
}
```

## APP-COURSE-FIELDS-ITEMS

```json
{
  "unit": "none",
  "source": "TvScriptRepositoryCourseParser/TrainingParser field names",
  "consumers": [
    "SharedDartProtocolAdapters",
    "ContractTests"
  ],
  "compatibility": "Preserve wire values; unknown/missing values must not trigger playback. No credentials or endpoints.",
  "sensitive": false,
  "featureIds": [
    "FEAT-TV-DEFINE"
  ],
  "testIds": [
    "DEFINE-01",
    "DEFINE-02",
    "DEFINE-05"
  ],
  "defineId": "APP-COURSE-FIELDS-ITEMS",
  "symbol": "CourseFields.items",
  "kind": "key",
  "value": "items",
  "description": "CourseFields items; centralized application integration declaration."
}
```

## APP-COURSE-FIELDS-ACTION-ID

```json
{
  "unit": "none",
  "source": "TvScriptRepositoryCourseParser/TrainingParser field names",
  "consumers": [
    "SharedDartProtocolAdapters",
    "ContractTests"
  ],
  "compatibility": "Preserve wire values; unknown/missing values must not trigger playback. No credentials or endpoints.",
  "sensitive": false,
  "featureIds": [
    "FEAT-TV-DEFINE"
  ],
  "testIds": [
    "DEFINE-01",
    "DEFINE-02",
    "DEFINE-05"
  ],
  "defineId": "APP-COURSE-FIELDS-ACTION-ID",
  "symbol": "CourseFields.actionId",
  "kind": "key",
  "value": "actionId",
  "description": "CourseFields actionId; centralized application integration declaration."
}
```

## APP-COURSE-FIELDS-ACTION-NAME

```json
{
  "unit": "none",
  "source": "TvScriptRepositoryCourseParser/TrainingParser field names",
  "consumers": [
    "SharedDartProtocolAdapters",
    "ContractTests"
  ],
  "compatibility": "Preserve wire values; unknown/missing values must not trigger playback. No credentials or endpoints.",
  "sensitive": false,
  "featureIds": [
    "FEAT-TV-DEFINE"
  ],
  "testIds": [
    "DEFINE-01",
    "DEFINE-02",
    "DEFINE-05"
  ],
  "defineId": "APP-COURSE-FIELDS-ACTION-NAME",
  "symbol": "CourseFields.actionName",
  "kind": "key",
  "value": "actionName",
  "description": "CourseFields actionName; centralized application integration declaration."
}
```

## APP-COURSE-FIELDS-MEDIA-URL

```json
{
  "unit": "none",
  "source": "TvScriptRepositoryCourseParser/TrainingParser field names",
  "consumers": [
    "SharedDartProtocolAdapters",
    "ContractTests"
  ],
  "compatibility": "Preserve wire values; unknown/missing values must not trigger playback. No credentials or endpoints.",
  "sensitive": false,
  "featureIds": [
    "FEAT-TV-DEFINE"
  ],
  "testIds": [
    "DEFINE-01",
    "DEFINE-02",
    "DEFINE-05"
  ],
  "defineId": "APP-COURSE-FIELDS-MEDIA-URL",
  "symbol": "CourseFields.mediaUrl",
  "kind": "key",
  "value": "mediaUrl",
  "description": "CourseFields mediaUrl; centralized application integration declaration."
}
```

## APP-COURSE-FIELDS-SECONDS

```json
{
  "unit": "none",
  "source": "TvScriptRepositoryCourseParser/TrainingParser field names",
  "consumers": [
    "SharedDartProtocolAdapters",
    "ContractTests"
  ],
  "compatibility": "Preserve wire values; unknown/missing values must not trigger playback. No credentials or endpoints.",
  "sensitive": false,
  "featureIds": [
    "FEAT-TV-DEFINE"
  ],
  "testIds": [
    "DEFINE-01",
    "DEFINE-02",
    "DEFINE-05"
  ],
  "defineId": "APP-COURSE-FIELDS-SECONDS",
  "symbol": "CourseFields.seconds",
  "kind": "key",
  "value": "seconds",
  "description": "CourseFields seconds; centralized application integration declaration."
}
```

## APP-COURSE-FIELDS-CUE

```json
{
  "unit": "none",
  "source": "TvScriptRepositoryCourseParser/TrainingParser field names",
  "consumers": [
    "SharedDartProtocolAdapters",
    "ContractTests"
  ],
  "compatibility": "Preserve wire values; unknown/missing values must not trigger playback. No credentials or endpoints.",
  "sensitive": false,
  "featureIds": [
    "FEAT-TV-DEFINE"
  ],
  "testIds": [
    "DEFINE-01",
    "DEFINE-02",
    "DEFINE-05"
  ],
  "defineId": "APP-COURSE-FIELDS-CUE",
  "symbol": "CourseFields.cue",
  "kind": "key",
  "value": "cue",
  "description": "CourseFields cue; centralized application integration declaration."
}
```

## APP-COURSE-FIELDS-VIDEO-GROUPS

```json
{
  "unit": "none",
  "source": "TvScriptRepositoryCourseParser/TrainingParser field names",
  "consumers": [
    "SharedDartProtocolAdapters",
    "ContractTests"
  ],
  "compatibility": "Preserve wire values; unknown/missing values must not trigger playback. No credentials or endpoints.",
  "sensitive": false,
  "featureIds": [
    "FEAT-TV-DEFINE"
  ],
  "testIds": [
    "DEFINE-01",
    "DEFINE-02",
    "DEFINE-05"
  ],
  "defineId": "APP-COURSE-FIELDS-VIDEO-GROUPS",
  "symbol": "CourseFields.videoGroups",
  "kind": "key",
  "value": "videoGroups",
  "description": "CourseFields videoGroups; centralized application integration declaration."
}
```

## APP-COURSE-FIELDS-SCREEN-COUNT

```json
{
  "unit": "none",
  "source": "TvScriptRepositoryCourseParser/TrainingParser field names",
  "consumers": [
    "SharedDartProtocolAdapters",
    "ContractTests"
  ],
  "compatibility": "Preserve wire values; unknown/missing values must not trigger playback. No credentials or endpoints.",
  "sensitive": false,
  "featureIds": [
    "FEAT-TV-DEFINE"
  ],
  "testIds": [
    "DEFINE-01",
    "DEFINE-02",
    "DEFINE-05"
  ],
  "defineId": "APP-COURSE-FIELDS-SCREEN-COUNT",
  "symbol": "CourseFields.screenCount",
  "kind": "key",
  "value": "screenCount",
  "description": "CourseFields screenCount; centralized application integration declaration."
}
```

## APP-COURSE-FIELDS-SCREENS

```json
{
  "unit": "none",
  "source": "TvScriptRepositoryCourseParser/TrainingParser field names",
  "consumers": [
    "SharedDartProtocolAdapters",
    "ContractTests"
  ],
  "compatibility": "Preserve wire values; unknown/missing values must not trigger playback. No credentials or endpoints.",
  "sensitive": false,
  "featureIds": [
    "FEAT-TV-DEFINE"
  ],
  "testIds": [
    "DEFINE-01",
    "DEFINE-02",
    "DEFINE-05"
  ],
  "defineId": "APP-COURSE-FIELDS-SCREENS",
  "symbol": "CourseFields.screens",
  "kind": "key",
  "value": "screens",
  "description": "CourseFields screens; centralized application integration declaration."
}
```

## APP-COURSE-FIELDS-STATION-LABEL

```json
{
  "unit": "none",
  "source": "TvScriptRepositoryCourseParser/TrainingParser field names",
  "consumers": [
    "SharedDartProtocolAdapters",
    "ContractTests"
  ],
  "compatibility": "Preserve wire values; unknown/missing values must not trigger playback. No credentials or endpoints.",
  "sensitive": false,
  "featureIds": [
    "FEAT-TV-DEFINE"
  ],
  "testIds": [
    "DEFINE-01",
    "DEFINE-02",
    "DEFINE-05"
  ],
  "defineId": "APP-COURSE-FIELDS-STATION-LABEL",
  "symbol": "CourseFields.stationLabel",
  "kind": "key",
  "value": "stationLabel",
  "description": "CourseFields stationLabel; centralized application integration declaration."
}
```

## APP-COURSE-FIELDS-STATION-NUMBER

```json
{
  "unit": "none",
  "source": "TvScriptRepositoryCourseParser/TrainingParser field names",
  "consumers": [
    "SharedDartProtocolAdapters",
    "ContractTests"
  ],
  "compatibility": "Preserve wire values; unknown/missing values must not trigger playback. No credentials or endpoints.",
  "sensitive": false,
  "featureIds": [
    "FEAT-TV-DEFINE"
  ],
  "testIds": [
    "DEFINE-01",
    "DEFINE-02",
    "DEFINE-05"
  ],
  "defineId": "APP-COURSE-FIELDS-STATION-NUMBER",
  "symbol": "CourseFields.stationNumber",
  "kind": "key",
  "value": "stationNumber",
  "description": "CourseFields stationNumber; centralized application integration declaration."
}
```

## APP-COURSE-FIELDS-TARGET

```json
{
  "unit": "none",
  "source": "TvScriptRepositoryCourseParser/TrainingParser field names",
  "consumers": [
    "SharedDartProtocolAdapters",
    "ContractTests"
  ],
  "compatibility": "Preserve wire values; unknown/missing values must not trigger playback. No credentials or endpoints.",
  "sensitive": false,
  "featureIds": [
    "FEAT-TV-DEFINE"
  ],
  "testIds": [
    "DEFINE-01",
    "DEFINE-02",
    "DEFINE-05"
  ],
  "defineId": "APP-COURSE-FIELDS-TARGET",
  "symbol": "CourseFields.target",
  "kind": "key",
  "value": "target",
  "description": "CourseFields target; centralized application integration declaration."
}
```

## APP-COURSE-FIELDS-TEXT

```json
{
  "unit": "none",
  "source": "TvScriptRepositoryCourseParser/TrainingParser field names",
  "consumers": [
    "SharedDartProtocolAdapters",
    "ContractTests"
  ],
  "compatibility": "Preserve wire values; unknown/missing values must not trigger playback. No credentials or endpoints.",
  "sensitive": false,
  "featureIds": [
    "FEAT-TV-DEFINE"
  ],
  "testIds": [
    "DEFINE-01",
    "DEFINE-02",
    "DEFINE-05"
  ],
  "defineId": "APP-COURSE-FIELDS-TEXT",
  "symbol": "CourseFields.text",
  "kind": "key",
  "value": "text",
  "description": "CourseFields text; centralized application integration declaration."
}
```

## APP-COURSE-FIELDS-LABEL

```json
{
  "unit": "none",
  "source": "TvScriptRepositoryCourseParser/TrainingParser field names",
  "consumers": [
    "SharedDartProtocolAdapters",
    "ContractTests"
  ],
  "compatibility": "Preserve wire values; unknown/missing values must not trigger playback. No credentials or endpoints.",
  "sensitive": false,
  "featureIds": [
    "FEAT-TV-DEFINE"
  ],
  "testIds": [
    "DEFINE-01",
    "DEFINE-02",
    "DEFINE-05"
  ],
  "defineId": "APP-COURSE-FIELDS-LABEL",
  "symbol": "CourseFields.label",
  "kind": "key",
  "value": "label",
  "description": "CourseFields label; centralized application integration declaration."
}
```

## APP-COURSE-FIELDS-DISPLAY

```json
{
  "unit": "none",
  "source": "TvScriptRepositoryCourseParser/TrainingParser field names",
  "consumers": [
    "SharedDartProtocolAdapters",
    "ContractTests"
  ],
  "compatibility": "Preserve wire values; unknown/missing values must not trigger playback. No credentials or endpoints.",
  "sensitive": false,
  "featureIds": [
    "FEAT-TV-DEFINE"
  ],
  "testIds": [
    "DEFINE-01",
    "DEFINE-02",
    "DEFINE-05"
  ],
  "defineId": "APP-COURSE-FIELDS-DISPLAY",
  "symbol": "CourseFields.display",
  "kind": "key",
  "value": "display",
  "description": "CourseFields display; centralized application integration declaration."
}
```

## APP-COURSE-FIELDS-DISPLAY-TEXT

```json
{
  "unit": "none",
  "source": "TvScriptRepositoryCourseParser/TrainingParser field names",
  "consumers": [
    "SharedDartProtocolAdapters",
    "ContractTests"
  ],
  "compatibility": "Preserve wire values; unknown/missing values must not trigger playback. No credentials or endpoints.",
  "sensitive": false,
  "featureIds": [
    "FEAT-TV-DEFINE"
  ],
  "testIds": [
    "DEFINE-01",
    "DEFINE-02",
    "DEFINE-05"
  ],
  "defineId": "APP-COURSE-FIELDS-DISPLAY-TEXT",
  "symbol": "CourseFields.displayText",
  "kind": "key",
  "value": "displayText",
  "description": "CourseFields displayText; centralized application integration declaration."
}
```

## APP-COURSE-FIELDS-VALUE

```json
{
  "unit": "none",
  "source": "TvScriptRepositoryCourseParser/TrainingParser field names",
  "consumers": [
    "SharedDartProtocolAdapters",
    "ContractTests"
  ],
  "compatibility": "Preserve wire values; unknown/missing values must not trigger playback. No credentials or endpoints.",
  "sensitive": false,
  "featureIds": [
    "FEAT-TV-DEFINE"
  ],
  "testIds": [
    "DEFINE-01",
    "DEFINE-02",
    "DEFINE-05"
  ],
  "defineId": "APP-COURSE-FIELDS-VALUE",
  "symbol": "CourseFields.value",
  "kind": "key",
  "value": "value",
  "description": "CourseFields value; centralized application integration declaration."
}
```

## APP-COURSE-FIELDS-UNIT

```json
{
  "unit": "none",
  "source": "TvScriptRepositoryCourseParser/TrainingParser field names",
  "consumers": [
    "SharedDartProtocolAdapters",
    "ContractTests"
  ],
  "compatibility": "Preserve wire values; unknown/missing values must not trigger playback. No credentials or endpoints.",
  "sensitive": false,
  "featureIds": [
    "FEAT-TV-DEFINE"
  ],
  "testIds": [
    "DEFINE-01",
    "DEFINE-02",
    "DEFINE-05"
  ],
  "defineId": "APP-COURSE-FIELDS-UNIT",
  "symbol": "CourseFields.unit",
  "kind": "key",
  "value": "unit",
  "description": "CourseFields unit; centralized application integration declaration."
}
```

## APP-COURSE-FIELDS-VIDEO-GROUP-ID

```json
{
  "unit": "none",
  "source": "TvScriptRepositoryCourseParser/TrainingParser field names",
  "consumers": [
    "SharedDartProtocolAdapters",
    "ContractTests"
  ],
  "compatibility": "Preserve wire values; unknown/missing values must not trigger playback. No credentials or endpoints.",
  "sensitive": false,
  "featureIds": [
    "FEAT-TV-DEFINE"
  ],
  "testIds": [
    "DEFINE-01",
    "DEFINE-02",
    "DEFINE-05"
  ],
  "defineId": "APP-COURSE-FIELDS-VIDEO-GROUP-ID",
  "symbol": "CourseFields.videoGroupId",
  "kind": "key",
  "value": "videoGroupId",
  "description": "CourseFields videoGroupId; centralized application integration declaration."
}
```

## APP-COURSE-FIELDS-SET-CONFIGS

```json
{
  "unit": "none",
  "source": "TvScriptRepositoryCourseParser/TrainingParser field names",
  "consumers": [
    "SharedDartProtocolAdapters",
    "ContractTests"
  ],
  "compatibility": "Preserve wire values; unknown/missing values must not trigger playback. No credentials or endpoints.",
  "sensitive": false,
  "featureIds": [
    "FEAT-TV-DEFINE"
  ],
  "testIds": [
    "DEFINE-01",
    "DEFINE-02",
    "DEFINE-05"
  ],
  "defineId": "APP-COURSE-FIELDS-SET-CONFIGS",
  "symbol": "CourseFields.setConfigs",
  "kind": "key",
  "value": "setConfigs",
  "description": "CourseFields setConfigs; centralized application integration declaration."
}
```

## APP-APPLICATION-FIELDS-IDENTITY

```json
{
  "unit": "none",
  "source": "Independent Flutter persisted schema v1 and API schedule projection; no legacy private data reuse",
  "consumers": [
    "SharedDartProtocolAdapters",
    "ContractTests"
  ],
  "compatibility": "Preserve wire values; unknown/missing values must not trigger playback. No credentials or endpoints.",
  "sensitive": false,
  "featureIds": [
    "FEAT-TV-DEFINE"
  ],
  "testIds": [
    "DEFINE-01",
    "DEFINE-02",
    "DEFINE-05"
  ],
  "defineId": "APP-APPLICATION-FIELDS-IDENTITY",
  "symbol": "ApplicationFields.identity",
  "kind": "key",
  "value": "device_identity",
  "description": "ApplicationFields identity; centralized application integration declaration."
}
```

## APP-APPLICATION-FIELDS-CONFIGURATION

```json
{
  "unit": "none",
  "source": "Independent Flutter persisted schema v1 and API schedule projection; no legacy private data reuse",
  "consumers": [
    "SharedDartProtocolAdapters",
    "ContractTests"
  ],
  "compatibility": "Preserve wire values; unknown/missing values must not trigger playback. No credentials or endpoints.",
  "sensitive": false,
  "featureIds": [
    "FEAT-TV-DEFINE"
  ],
  "testIds": [
    "DEFINE-01",
    "DEFINE-02",
    "DEFINE-05"
  ],
  "defineId": "APP-APPLICATION-FIELDS-CONFIGURATION",
  "symbol": "ApplicationFields.configuration",
  "kind": "key",
  "value": "connection_configuration",
  "description": "ApplicationFields configuration; centralized application integration declaration."
}
```

## APP-APPLICATION-FIELDS-OFFLINE-PREFIX

```json
{
  "unit": "none",
  "source": "Independent Flutter persisted schema v1 and API schedule projection; no legacy private data reuse",
  "consumers": [
    "SharedDartProtocolAdapters",
    "ContractTests"
  ],
  "compatibility": "Preserve wire values; unknown/missing values must not trigger playback. No credentials or endpoints.",
  "sensitive": false,
  "featureIds": [
    "FEAT-TV-DEFINE"
  ],
  "testIds": [
    "DEFINE-01",
    "DEFINE-02",
    "DEFINE-05"
  ],
  "defineId": "APP-APPLICATION-FIELDS-OFFLINE-PREFIX",
  "symbol": "ApplicationFields.offlinePrefix",
  "kind": "key",
  "value": "offline_bundle",
  "description": "ApplicationFields offlinePrefix; centralized application integration declaration."
}
```

## APP-APPLICATION-FIELDS-LOCALE

```json
{
  "unit": "none",
  "source": "Independent Flutter persisted schema v1 and API schedule projection; no legacy private data reuse",
  "consumers": [
    "SharedDartProtocolAdapters",
    "ContractTests"
  ],
  "compatibility": "Preserve wire values; unknown/missing values must not trigger playback. No credentials or endpoints.",
  "sensitive": false,
  "featureIds": [
    "FEAT-TV-DEFINE"
  ],
  "testIds": [
    "DEFINE-01",
    "DEFINE-02",
    "DEFINE-05"
  ],
  "defineId": "APP-APPLICATION-FIELDS-LOCALE",
  "symbol": "ApplicationFields.locale",
  "kind": "key",
  "value": "locale",
  "description": "ApplicationFields locale; centralized application integration declaration."
}
```

## APP-APPLICATION-FIELDS-NAMESPACE

```json
{
  "unit": "none",
  "source": "Independent Flutter persisted schema v1 and API schedule projection; no legacy private data reuse",
  "consumers": [
    "SharedDartProtocolAdapters",
    "ContractTests"
  ],
  "compatibility": "Preserve wire values; unknown/missing values must not trigger playback. No credentials or endpoints.",
  "sensitive": false,
  "featureIds": [
    "FEAT-TV-DEFINE"
  ],
  "testIds": [
    "DEFINE-01",
    "DEFINE-02",
    "DEFINE-05"
  ],
  "defineId": "APP-APPLICATION-FIELDS-NAMESPACE",
  "symbol": "ApplicationFields.namespace",
  "kind": "key",
  "value": "namespace",
  "description": "ApplicationFields namespace; centralized application integration declaration."
}
```

## APP-APPLICATION-FIELDS-SCREEN

```json
{
  "unit": "none",
  "source": "Independent Flutter persisted schema v1 and API schedule projection; no legacy private data reuse",
  "consumers": [
    "SharedDartProtocolAdapters",
    "ContractTests"
  ],
  "compatibility": "Preserve wire values; unknown/missing values must not trigger playback. No credentials or endpoints.",
  "sensitive": false,
  "featureIds": [
    "FEAT-TV-DEFINE"
  ],
  "testIds": [
    "DEFINE-01",
    "DEFINE-02",
    "DEFINE-05"
  ],
  "defineId": "APP-APPLICATION-FIELDS-SCREEN",
  "symbol": "ApplicationFields.screen",
  "kind": "key",
  "value": "screen",
  "description": "ApplicationFields screen; centralized application integration declaration."
}
```

## APP-APPLICATION-FIELDS-DEVICE-ID

```json
{
  "unit": "none",
  "source": "Independent Flutter persisted schema v1 and API schedule projection; no legacy private data reuse",
  "consumers": [
    "SharedDartProtocolAdapters",
    "ContractTests"
  ],
  "compatibility": "Preserve wire values; unknown/missing values must not trigger playback. No credentials or endpoints.",
  "sensitive": false,
  "featureIds": [
    "FEAT-TV-DEFINE"
  ],
  "testIds": [
    "DEFINE-01",
    "DEFINE-02",
    "DEFINE-05"
  ],
  "defineId": "APP-APPLICATION-FIELDS-DEVICE-ID",
  "symbol": "ApplicationFields.deviceId",
  "kind": "key",
  "value": "deviceId",
  "description": "ApplicationFields deviceId; centralized application integration declaration."
}
```

## APP-APPLICATION-FIELDS-PAIR-TOKEN

```json
{
  "unit": "none",
  "source": "Independent Flutter persisted schema v1 and API schedule projection; no legacy private data reuse",
  "consumers": [
    "SharedDartProtocolAdapters",
    "ContractTests"
  ],
  "compatibility": "Preserve wire values; unknown/missing values must not trigger playback. No credentials or endpoints.",
  "sensitive": false,
  "featureIds": [
    "FEAT-TV-DEFINE"
  ],
  "testIds": [
    "DEFINE-01",
    "DEFINE-02",
    "DEFINE-05"
  ],
  "defineId": "APP-APPLICATION-FIELDS-PAIR-TOKEN",
  "symbol": "ApplicationFields.pairToken",
  "kind": "key",
  "value": "pairToken",
  "description": "ApplicationFields pairToken; centralized application integration declaration."
}
```

## APP-APPLICATION-FIELDS-API-BASE

```json
{
  "unit": "none",
  "source": "Independent Flutter persisted schema v1 and API schedule projection; no legacy private data reuse",
  "consumers": [
    "SharedDartProtocolAdapters",
    "ContractTests"
  ],
  "compatibility": "Preserve wire values; unknown/missing values must not trigger playback. No credentials or endpoints.",
  "sensitive": false,
  "featureIds": [
    "FEAT-TV-DEFINE"
  ],
  "testIds": [
    "DEFINE-01",
    "DEFINE-02",
    "DEFINE-05"
  ],
  "defineId": "APP-APPLICATION-FIELDS-API-BASE",
  "symbol": "ApplicationFields.apiBase",
  "kind": "key",
  "value": "apiBase",
  "description": "ApplicationFields apiBase; centralized application integration declaration."
}
```

## APP-APPLICATION-FIELDS-MQTT-BROKER

```json
{
  "unit": "none",
  "source": "Independent Flutter persisted schema v1 and API schedule projection; no legacy private data reuse",
  "consumers": [
    "SharedDartProtocolAdapters",
    "ContractTests"
  ],
  "compatibility": "Preserve wire values; unknown/missing values must not trigger playback. No credentials or endpoints.",
  "sensitive": false,
  "featureIds": [
    "FEAT-TV-DEFINE"
  ],
  "testIds": [
    "DEFINE-01",
    "DEFINE-02",
    "DEFINE-05"
  ],
  "defineId": "APP-APPLICATION-FIELDS-MQTT-BROKER",
  "symbol": "ApplicationFields.mqttBroker",
  "kind": "key",
  "value": "mqttBroker",
  "description": "ApplicationFields mqttBroker; centralized application integration declaration."
}
```

## APP-APPLICATION-FIELDS-MQTT-USERNAME

```json
{
  "unit": "none",
  "source": "Independent Flutter persisted schema v1 and API schedule projection; no legacy private data reuse",
  "consumers": [
    "SharedDartProtocolAdapters",
    "ContractTests"
  ],
  "compatibility": "Preserve wire values; unknown/missing values must not trigger playback. No credentials or endpoints.",
  "sensitive": false,
  "featureIds": [
    "FEAT-TV-DEFINE"
  ],
  "testIds": [
    "DEFINE-01",
    "DEFINE-02",
    "DEFINE-05"
  ],
  "defineId": "APP-APPLICATION-FIELDS-MQTT-USERNAME",
  "symbol": "ApplicationFields.mqttUsername",
  "kind": "key",
  "value": "mqttUsername",
  "description": "ApplicationFields mqttUsername; centralized application integration declaration."
}
```

## APP-APPLICATION-FIELDS-MQTT-PASSWORD

```json
{
  "unit": "none",
  "source": "Independent Flutter persisted schema v1 and API schedule projection; no legacy private data reuse",
  "consumers": [
    "SharedDartProtocolAdapters",
    "ContractTests"
  ],
  "compatibility": "Preserve wire values; unknown/missing values must not trigger playback. No credentials or endpoints.",
  "sensitive": false,
  "featureIds": [
    "FEAT-TV-DEFINE"
  ],
  "testIds": [
    "DEFINE-01",
    "DEFINE-02",
    "DEFINE-05"
  ],
  "defineId": "APP-APPLICATION-FIELDS-MQTT-PASSWORD",
  "symbol": "ApplicationFields.mqttPassword",
  "kind": "key",
  "value": "mqttPassword",
  "description": "ApplicationFields mqttPassword; centralized application integration declaration."
}
```

## APP-APPLICATION-FIELDS-LOCAL-MEDIA

```json
{
  "unit": "none",
  "source": "Independent Flutter persisted schema v1 and API schedule projection; no legacy private data reuse",
  "consumers": [
    "SharedDartProtocolAdapters",
    "ContractTests"
  ],
  "compatibility": "Preserve wire values; unknown/missing values must not trigger playback. No credentials or endpoints.",
  "sensitive": false,
  "featureIds": [
    "FEAT-TV-DEFINE"
  ],
  "testIds": [
    "DEFINE-01",
    "DEFINE-02",
    "DEFINE-05"
  ],
  "defineId": "APP-APPLICATION-FIELDS-LOCAL-MEDIA",
  "symbol": "ApplicationFields.localMedia",
  "kind": "key",
  "value": "localMedia",
  "description": "ApplicationFields localMedia; centralized application integration declaration."
}
```

## APP-APPLICATION-FIELDS-MEDIA-READY

```json
{
  "unit": "none",
  "source": "Independent Flutter persisted schema v1 and API schedule projection; no legacy private data reuse",
  "consumers": [
    "SharedDartProtocolAdapters",
    "ContractTests"
  ],
  "compatibility": "Preserve wire values; unknown/missing values must not trigger playback. No credentials or endpoints.",
  "sensitive": false,
  "featureIds": [
    "FEAT-TV-DEFINE"
  ],
  "testIds": [
    "DEFINE-01",
    "DEFINE-02",
    "DEFINE-05"
  ],
  "defineId": "APP-APPLICATION-FIELDS-MEDIA-READY",
  "symbol": "ApplicationFields.mediaReady",
  "kind": "key",
  "value": "mediaReady",
  "description": "ApplicationFields mediaReady; centralized application integration declaration."
}
```

## APP-APPLICATION-FIELDS-COURSES

```json
{
  "unit": "none",
  "source": "Independent Flutter persisted schema v1 and API schedule projection; no legacy private data reuse",
  "consumers": [
    "SharedDartProtocolAdapters",
    "ContractTests"
  ],
  "compatibility": "Preserve wire values; unknown/missing values must not trigger playback. No credentials or endpoints.",
  "sensitive": false,
  "featureIds": [
    "FEAT-TV-DEFINE"
  ],
  "testIds": [
    "DEFINE-01",
    "DEFINE-02",
    "DEFINE-05"
  ],
  "defineId": "APP-APPLICATION-FIELDS-COURSES",
  "symbol": "ApplicationFields.courses",
  "kind": "key",
  "value": "courses",
  "description": "ApplicationFields courses; centralized application integration declaration."
}
```

## APP-APPLICATION-FIELDS-PAYLOAD

```json
{
  "unit": "none",
  "source": "Independent Flutter persisted schema v1 and API schedule projection; no legacy private data reuse",
  "consumers": [
    "SharedDartProtocolAdapters",
    "ContractTests"
  ],
  "compatibility": "Preserve wire values; unknown/missing values must not trigger playback. No credentials or endpoints.",
  "sensitive": false,
  "featureIds": [
    "FEAT-TV-DEFINE"
  ],
  "testIds": [
    "DEFINE-01",
    "DEFINE-02",
    "DEFINE-05"
  ],
  "defineId": "APP-APPLICATION-FIELDS-PAYLOAD",
  "symbol": "ApplicationFields.payload",
  "kind": "key",
  "value": "payload",
  "description": "ApplicationFields payload; centralized application integration declaration."
}
```

## APP-APPLICATION-FIELDS-SCHEDULE-ID

```json
{
  "unit": "none",
  "source": "Independent Flutter persisted schema v1 and API schedule projection; no legacy private data reuse",
  "consumers": [
    "SharedDartProtocolAdapters",
    "ContractTests"
  ],
  "compatibility": "Preserve wire values; unknown/missing values must not trigger playback. No credentials or endpoints.",
  "sensitive": false,
  "featureIds": [
    "FEAT-TV-DEFINE"
  ],
  "testIds": [
    "DEFINE-01",
    "DEFINE-02",
    "DEFINE-05"
  ],
  "defineId": "APP-APPLICATION-FIELDS-SCHEDULE-ID",
  "symbol": "ApplicationFields.scheduleId",
  "kind": "key",
  "value": "scheduleId",
  "description": "ApplicationFields scheduleId; centralized application integration declaration."
}
```

## APP-APPLICATION-FIELDS-COURSE-ID

```json
{
  "unit": "none",
  "source": "Independent Flutter persisted schema v1 and API schedule projection; no legacy private data reuse",
  "consumers": [
    "SharedDartProtocolAdapters",
    "ContractTests"
  ],
  "compatibility": "Preserve wire values; unknown/missing values must not trigger playback. No credentials or endpoints.",
  "sensitive": false,
  "featureIds": [
    "FEAT-TV-DEFINE"
  ],
  "testIds": [
    "DEFINE-01",
    "DEFINE-02",
    "DEFINE-05"
  ],
  "defineId": "APP-APPLICATION-FIELDS-COURSE-ID",
  "symbol": "ApplicationFields.courseId",
  "kind": "key",
  "value": "courseId",
  "description": "ApplicationFields courseId; centralized application integration declaration."
}
```

## APP-APPLICATION-FIELDS-DATE

```json
{
  "unit": "none",
  "source": "Independent Flutter persisted schema v1 and API schedule projection; no legacy private data reuse",
  "consumers": [
    "SharedDartProtocolAdapters",
    "ContractTests"
  ],
  "compatibility": "Preserve wire values; unknown/missing values must not trigger playback. No credentials or endpoints.",
  "sensitive": false,
  "featureIds": [
    "FEAT-TV-DEFINE"
  ],
  "testIds": [
    "DEFINE-01",
    "DEFINE-02",
    "DEFINE-05"
  ],
  "defineId": "APP-APPLICATION-FIELDS-DATE",
  "symbol": "ApplicationFields.date",
  "kind": "key",
  "value": "date",
  "description": "ApplicationFields date; centralized application integration declaration."
}
```

## APP-APPLICATION-FIELDS-START-TIME

```json
{
  "unit": "none",
  "source": "Independent Flutter persisted schema v1 and API schedule projection; no legacy private data reuse",
  "consumers": [
    "SharedDartProtocolAdapters",
    "ContractTests"
  ],
  "compatibility": "Preserve wire values; unknown/missing values must not trigger playback. No credentials or endpoints.",
  "sensitive": false,
  "featureIds": [
    "FEAT-TV-DEFINE"
  ],
  "testIds": [
    "DEFINE-01",
    "DEFINE-02",
    "DEFINE-05"
  ],
  "defineId": "APP-APPLICATION-FIELDS-START-TIME",
  "symbol": "ApplicationFields.startTime",
  "kind": "key",
  "value": "startTime",
  "description": "ApplicationFields startTime; centralized application integration declaration."
}
```

## APP-APPLICATION-FIELDS-DISPLAY

```json
{
  "unit": "none",
  "source": "Independent Flutter persisted schema v1 and API schedule projection; no legacy private data reuse",
  "consumers": [
    "SharedDartProtocolAdapters",
    "ContractTests"
  ],
  "compatibility": "Preserve wire values; unknown/missing values must not trigger playback. No credentials or endpoints.",
  "sensitive": false,
  "featureIds": [
    "FEAT-TV-DEFINE"
  ],
  "testIds": [
    "DEFINE-01",
    "DEFINE-02",
    "DEFINE-05"
  ],
  "defineId": "APP-APPLICATION-FIELDS-DISPLAY",
  "symbol": "ApplicationFields.display",
  "kind": "key",
  "value": "display",
  "description": "ApplicationFields display; centralized application integration declaration."
}
```

## APP-APPLICATION-FIELDS-LOGO-URL

```json
{
  "unit": "none",
  "source": "Independent Flutter persisted schema v1 and API schedule projection; no legacy private data reuse",
  "consumers": [
    "SharedDartProtocolAdapters",
    "ContractTests"
  ],
  "compatibility": "Preserve wire values; unknown/missing values must not trigger playback. No credentials or endpoints.",
  "sensitive": false,
  "featureIds": [
    "FEAT-TV-DEFINE"
  ],
  "testIds": [
    "DEFINE-01",
    "DEFINE-02",
    "DEFINE-05"
  ],
  "defineId": "APP-APPLICATION-FIELDS-LOGO-URL",
  "symbol": "ApplicationFields.logoUrl",
  "kind": "key",
  "value": "logoUrl",
  "description": "ApplicationFields logoUrl; centralized application integration declaration."
}
```

## APP-APPLICATION-FIELDS-NUMBER

```json
{
  "unit": "none",
  "source": "Independent Flutter persisted schema v1 and API schedule projection; no legacy private data reuse",
  "consumers": [
    "SharedDartProtocolAdapters",
    "ContractTests"
  ],
  "compatibility": "Preserve wire values; unknown/missing values must not trigger playback. No credentials or endpoints.",
  "sensitive": false,
  "featureIds": [
    "FEAT-TV-DEFINE"
  ],
  "testIds": [
    "DEFINE-01",
    "DEFINE-02",
    "DEFINE-05"
  ],
  "defineId": "APP-APPLICATION-FIELDS-NUMBER",
  "symbol": "ApplicationFields.number",
  "kind": "key",
  "value": "number",
  "description": "ApplicationFields number; centralized application integration declaration."
}
```

## APP-APPLICATION-FIELDS-SETS

```json
{
  "unit": "none",
  "source": "Independent Flutter persisted schema v1 and API schedule projection; no legacy private data reuse",
  "consumers": [
    "SharedDartProtocolAdapters",
    "ContractTests"
  ],
  "compatibility": "Preserve wire values; unknown/missing values must not trigger playback. No credentials or endpoints.",
  "sensitive": false,
  "featureIds": [
    "FEAT-TV-DEFINE"
  ],
  "testIds": [
    "DEFINE-01",
    "DEFINE-02",
    "DEFINE-05"
  ],
  "defineId": "APP-APPLICATION-FIELDS-SETS",
  "symbol": "ApplicationFields.sets",
  "kind": "key",
  "value": "sets",
  "description": "ApplicationFields sets; centralized application integration declaration."
}
```

## APP-APPLICATION-FIELDS-WORK

```json
{
  "unit": "none",
  "source": "Independent Flutter persisted schema v1 and API schedule projection; no legacy private data reuse",
  "consumers": [
    "SharedDartProtocolAdapters",
    "ContractTests"
  ],
  "compatibility": "Preserve wire values; unknown/missing values must not trigger playback. No credentials or endpoints.",
  "sensitive": false,
  "featureIds": [
    "FEAT-TV-DEFINE"
  ],
  "testIds": [
    "DEFINE-01",
    "DEFINE-02",
    "DEFINE-05"
  ],
  "defineId": "APP-APPLICATION-FIELDS-WORK",
  "symbol": "ApplicationFields.work",
  "kind": "key",
  "value": "work",
  "description": "ApplicationFields work; centralized application integration declaration."
}
```

## APP-APPLICATION-FIELDS-REST

```json
{
  "unit": "none",
  "source": "Independent Flutter persisted schema v1 and API schedule projection; no legacy private data reuse",
  "consumers": [
    "SharedDartProtocolAdapters",
    "ContractTests"
  ],
  "compatibility": "Preserve wire values; unknown/missing values must not trigger playback. No credentials or endpoints.",
  "sensitive": false,
  "featureIds": [
    "FEAT-TV-DEFINE"
  ],
  "testIds": [
    "DEFINE-01",
    "DEFINE-02",
    "DEFINE-05"
  ],
  "defineId": "APP-APPLICATION-FIELDS-REST",
  "symbol": "ApplicationFields.rest",
  "kind": "key",
  "value": "rest",
  "description": "ApplicationFields rest; centralized application integration declaration."
}
```

## APP-APPLICATION-FIELDS-SWITCH-TEXT

```json
{
  "unit": "none",
  "source": "Independent Flutter persisted schema v1 and API schedule projection; no legacy private data reuse",
  "consumers": [
    "SharedDartProtocolAdapters",
    "ContractTests"
  ],
  "compatibility": "Preserve wire values; unknown/missing values must not trigger playback. No credentials or endpoints.",
  "sensitive": false,
  "featureIds": [
    "FEAT-TV-DEFINE"
  ],
  "testIds": [
    "DEFINE-01",
    "DEFINE-02",
    "DEFINE-05"
  ],
  "defineId": "APP-APPLICATION-FIELDS-SWITCH-TEXT",
  "symbol": "ApplicationFields.switchText",
  "kind": "key",
  "value": "switch",
  "description": "ApplicationFields switchText; centralized application integration declaration."
}
```

## APP-APPLICATION-FIELDS-CHECKSUM

```json
{
  "unit": "none",
  "source": "Independent Flutter persisted schema v1 and API schedule projection; no legacy private data reuse",
  "consumers": [
    "SharedDartProtocolAdapters",
    "ContractTests"
  ],
  "compatibility": "Preserve wire values; unknown/missing values must not trigger playback. No credentials or endpoints.",
  "sensitive": false,
  "featureIds": [
    "FEAT-TV-DEFINE"
  ],
  "testIds": [
    "DEFINE-01",
    "DEFINE-02",
    "DEFINE-05"
  ],
  "defineId": "APP-APPLICATION-FIELDS-CHECKSUM",
  "symbol": "ApplicationFields.checksum",
  "kind": "key",
  "value": "checksum",
  "description": "ApplicationFields checksum; centralized application integration declaration."
}
```

## APP-APPLICATION-FIELDS-LANGUAGE

```json
{
  "unit": "none",
  "source": "Independent Flutter persisted schema v1 and API schedule projection; no legacy private data reuse",
  "consumers": [
    "SharedDartProtocolAdapters",
    "ContractTests"
  ],
  "compatibility": "Preserve wire values; unknown/missing values must not trigger playback. No credentials or endpoints.",
  "sensitive": false,
  "featureIds": [
    "FEAT-TV-DEFINE"
  ],
  "testIds": [
    "DEFINE-01",
    "DEFINE-02",
    "DEFINE-05"
  ],
  "defineId": "APP-APPLICATION-FIELDS-LANGUAGE",
  "symbol": "ApplicationFields.language",
  "kind": "key",
  "value": "language",
  "description": "ApplicationFields language; centralized application integration declaration."
}
```

## POLICY-INTEGER-COMPATIBILITY-SIGNED-INT-BITS

```json
{
  "unit": "bits",
  "source": "apps/tv-android/app/src/main/java/com/infini/tv/repository/MediaDownloadRetryPolicy.java:delayMs(int failedAttempt), failedAttempt - 1",
  "consumers": [
    "MediaDownloadRetryPolicy"
  ],
  "compatibility": "Explicit legacy retry numeric conversion only; not a text-trimming threshold or a global arithmetic limit. Normal course time accumulation remains wider by the documented migration choice. No existing public or wire values change.",
  "sensitive": false,
  "featureIds": [
    "FEAT-TV-CACHE"
  ],
  "testIds": [
    "DEFINE-05",
    "LEG-RETRY-002",
    "G1-RETRY-001"
  ],
  "defineId": "POLICY-INTEGER-COMPATIBILITY-SIGNED-INT-BITS",
  "symbol": "IntegerCompatibilityPolicy.signedIntBits",
  "kind": "integer",
  "value": 32,
  "description": "Signed Java int width for explicit legacy retry failedAttempt subtraction/conversion only; preserve the characterized two's-complement wrap before exponent clamping."
}
```

## POLICY-INTEGER-COMPATIBILITY-SIGNED-LONG-BITS

```json
{
  "unit": "bits",
  "source": "apps/tv-android/app/src/main/java/com/infini/tv/repository/MediaDownloadRetryPolicy.java:parseRetryAfterSeconds, Long.parseLong and multiplication by 1000L",
  "consumers": [
    "MediaDownloadRetryPolicy"
  ],
  "compatibility": "Explicit legacy retry numeric conversion only; not a text-trimming threshold or a global arithmetic limit. Normal course time accumulation remains wider by the documented migration choice. Preserve legacy retry overflow behavior without approving it as a future policy. No existing public or wire values change.",
  "sensitive": false,
  "featureIds": [
    "FEAT-TV-CACHE"
  ],
  "testIds": [
    "DEFINE-05",
    "LEG-RETRY-002",
    "G1-RETRY-001"
  ],
  "defineId": "POLICY-INTEGER-COMPATIBILITY-SIGNED-LONG-BITS",
  "symbol": "IntegerCompatibilityPolicy.signedLongBits",
  "kind": "integer",
  "value": 64,
  "description": "Signed Java long width for explicit legacy retry decimal parsing and millisecond multiplication/conversion only; derive the sign magnitude shift from signedLongBits - 1."
}
```

## POLICY-TEXT-COMPATIBILITY-MAX-TRIMMED-CODE-UNIT

```json
{
  "unit": "utf16CodeUnit",
  "source": "Java String.trim() UTF-16 <= U+0020 semantics; apps/tv-android/app/src/main/java/com/infini/tv/EffectivePodScreen.java:hasText; model/CourseScript.java:Metadata and VideoCard",
  "consumers": [
    "SharedDartTextCompatibility",
    "EffectivePodScreen",
    "CourseScript",
    "TvScheduleItem",
    "TrainingProgressCalculator"
  ],
  "compatibility": "Language compatibility only, not a network policy or Unicode whitespace definition. Trim NUL at the edges; retain NBSP, EM SPACE, BOM and surrogate code units. Preserve legacy blankness, card validity and calculated timing; no existing public or wire values change.",
  "sensitive": false,
  "featureIds": [
    "FEAT-TV-TIMELINE",
    "FEAT-TV-PROGRESS"
  ],
  "testIds": [
    "DEFINE-05",
    "G1-MODEL-001",
    "LEG-TIMELINE-001",
    "LEG-PROGRESS-001"
  ],
  "defineId": "POLICY-TEXT-COMPATIBILITY-MAX-TRIMMED-CODE-UNIT",
  "symbol": "TextCompatibilityPolicy.maxTrimmedCodeUnit",
  "kind": "integer",
  "value": 32,
  "description": "Inclusive upper bound for leading and trailing UTF-16 code units removed by legacy Java String.trim(); remove U+0000 through U+0020 only, preserving interior code units."
}
```

## POLICY-TIME-DISPLAY-CLOCK-FIELD-MIN-DIGITS

```json
{
  "unit": "digits",
  "source": "apps/tv-android/app/src/main/java/com/infini/tv/util/TimeDisplayFormatter.java:formatCountdownSeconds and formatClockCountdown (%02d)",
  "consumers": [
    "TimeDisplayFormatter"
  ],
  "compatibility": "Preserve the legacy %02d minimum-width formatting requirement; not a pair, screen, retry or layout count. No wire protocol change.",
  "sensitive": false,
  "featureIds": [
    "FEAT-TV-PROGRESS"
  ],
  "testIds": [
    "DEFINE-05",
    "LEG-FORMAT-002",
    "LEG-FORMAT-003"
  ],
  "defineId": "POLICY-TIME-DISPLAY-CLOCK-FIELD-MIN-DIGITS",
  "symbol": "TimeDisplayPolicy.clockFieldMinDigits",
  "kind": "integer",
  "value": 2,
  "description": "Minimum decimal digits for padded minute/second clock fields; zero-pad short fields without truncating longer values. Compact sub-minute countdowns remain unpadded."
}
```

## COURSE-DEFAULT-ROTATION-TYPE

```json
{
  "unit": "none",
  "source": "apps/tv-android/app/src/main/java/com/infini/tv/model/CourseScript.java:Metadata constructor",
  "consumers": [
    "CourseScript.Metadata"
  ],
  "compatibility": "Source-backed Gate 1 extraction only; preserve legacy behavior and keep independent semantics even when values coincide.",
  "sensitive": false,
  "featureIds": [
    "FEAT-TV-TIMELINE"
  ],
  "testIds": [
    "DEFINE-05",
    "LEG-TIMELINE-001",
    "LEG-TIMELINE-002",
    "LEG-TIMELINE-003",
    "LEG-TIMELINE-004",
    "LEG-TIMELINE-005",
    "LEG-TIMELINE-006",
    "LEG-PROGRESS-001",
    "LEG-PROGRESS-002",
    "LEG-PROGRESS-003",
    "LEG-PROGRESS-004",
    "LEG-PROGRESS-005",
    "LEG-PROGRESS-006",
    "LEG-PROGRESS-007",
    "G1-MODEL-001"
  ],
  "defineId": "COURSE-DEFAULT-ROTATION-TYPE",
  "symbol": "CoursePolicy.defaultRotationType",
  "kind": "string",
  "value": "REGION",
  "description": "Default rotation only for absent or blank metadata; explicit rotation values are preserved."
}
```

## MEDIA-RETRY-MAX-BACKOFF-EXPONENT

```json
{
  "unit": "exponent",
  "source": "apps/tv-android/app/src/main/java/com/infini/tv/repository/MediaDownloadRetryPolicy.java:delayMs",
  "consumers": [
    "MediaDownloadRetryPolicy"
  ],
  "compatibility": "Source-backed Gate 1 extraction only; preserve legacy behavior and keep independent semantics even when values coincide.",
  "sensitive": false,
  "featureIds": [
    "FEAT-TV-CACHE"
  ],
  "testIds": [
    "DEFINE-05",
    "LEG-RETRY-002",
    "G1-RETRY-001"
  ],
  "defineId": "MEDIA-RETRY-MAX-BACKOFF-EXPONENT",
  "symbol": "MediaRetryPolicy.maxBackoffExponent",
  "kind": "integer",
  "value": 4,
  "description": "Caps the legacy shift exponent; without Retry-After the 1000ms base reaches 16000ms, distinct from the 30000ms overall ceiling."
}
```

## LAYOUT-VIDEO-ASPECT-WIDTH

```json
{
  "unit": "ratioPart",
  "source": "apps/tv-android/app/src/main/java/com/infini/tv/util/TrainingLayoutCalculator.java:calculateWideRowHeight/calculateGridRowHeight",
  "consumers": [
    "TrainingLayoutCalculator"
  ],
  "compatibility": "Source-backed Gate 1 extraction only; preserve legacy behavior and keep independent semantics even when values coincide.",
  "sensitive": false,
  "featureIds": [
    "FEAT-TV-LAYOUT"
  ],
  "testIds": [
    "DEFINE-05",
    "LEG-LAYOUT-003"
  ],
  "defineId": "LAYOUT-VIDEO-ASPECT-WIDTH",
  "symbol": "TrainingLayoutPolicy.videoAspectWidth",
  "kind": "integer",
  "value": 16,
  "description": "Width component of the 16:9 video aspect ratio; preserve floating-point ratio arithmetic before rounding."
}
```

## LAYOUT-VIDEO-ASPECT-HEIGHT

```json
{
  "unit": "ratioPart",
  "source": "apps/tv-android/app/src/main/java/com/infini/tv/util/TrainingLayoutCalculator.java:calculateWideRowHeight/calculateGridRowHeight",
  "consumers": [
    "TrainingLayoutCalculator"
  ],
  "compatibility": "Source-backed Gate 1 extraction only; preserve legacy behavior and keep independent semantics even when values coincide.",
  "sensitive": false,
  "featureIds": [
    "FEAT-TV-LAYOUT"
  ],
  "testIds": [
    "DEFINE-05",
    "LEG-LAYOUT-003"
  ],
  "defineId": "LAYOUT-VIDEO-ASPECT-HEIGHT",
  "symbol": "TrainingLayoutPolicy.videoAspectHeight",
  "kind": "integer",
  "value": 9,
  "description": "Height component of the 16:9 video aspect ratio; preserve floating-point ratio arithmetic before rounding."
}
```

## LAYOUT-COMPACT-ROW-THRESHOLD

```json
{
  "unit": "rows",
  "source": "apps/tv-android/app/src/main/java/com/infini/tv/util/TrainingLayoutCalculator.java:calculateRowGap",
  "consumers": [
    "TrainingLayoutCalculator"
  ],
  "compatibility": "Source-backed Gate 1 extraction only; preserve legacy behavior and keep independent semantics even when values coincide.",
  "sensitive": false,
  "featureIds": [
    "FEAT-TV-LAYOUT"
  ],
  "testIds": [
    "DEFINE-05",
    "LEG-LAYOUT-005"
  ],
  "defineId": "LAYOUT-COMPACT-ROW-THRESHOLD",
  "symbol": "TrainingLayoutPolicy.compactRowThreshold",
  "kind": "integer",
  "value": 5,
  "description": "At or above this row count use compact spacing; not a maximum row count."
}
```

## LAYOUT-MEDIUM-ROW-THRESHOLD

```json
{
  "unit": "rows",
  "source": "apps/tv-android/app/src/main/java/com/infini/tv/util/TrainingLayoutCalculator.java:calculateRowGap",
  "consumers": [
    "TrainingLayoutCalculator"
  ],
  "compatibility": "Source-backed Gate 1 extraction only; preserve legacy behavior and keep independent semantics even when values coincide.",
  "sensitive": false,
  "featureIds": [
    "FEAT-TV-LAYOUT"
  ],
  "testIds": [
    "DEFINE-05",
    "LEG-LAYOUT-005"
  ],
  "defineId": "LAYOUT-MEDIUM-ROW-THRESHOLD",
  "symbol": "TrainingLayoutPolicy.mediumRowThreshold",
  "kind": "integer",
  "value": 3,
  "description": "At or above this row count use medium spacing unless the compact threshold applies."
}
```

## LAYOUT-LEGACY-SINGLE-COLUMN-CARD-COUNT

```json
{
  "unit": "cards",
  "source": "apps/tv-android/app/src/main/java/com/infini/tv/util/TrainingLayoutCalculator.java:normalizeRowLayouts",
  "consumers": [
    "TrainingLayoutCalculator"
  ],
  "compatibility": "Source-backed Gate 1 extraction only; preserve legacy behavior and keep independent semantics even when values coincide.",
  "sensitive": false,
  "featureIds": [
    "FEAT-TV-LAYOUT"
  ],
  "testIds": [
    "DEFINE-05",
    "LEG-LAYOUT-001"
  ],
  "defineId": "LAYOUT-LEGACY-SINGLE-COLUMN-CARD-COUNT",
  "symbol": "TrainingLayoutPolicy.legacySingleColumnCardCount",
  "kind": "integer",
  "value": 3,
  "description": "Legacy absent-layout fallback for exactly three cards uses one column; distinct from spacing thresholds and HTTP retry attempts."
}
```

## LAYOUT-DOUBLE-COLUMN-COUNT

```json
{
  "unit": "columns",
  "source": "apps/tv-android/app/src/main/java/com/infini/tv/util/TrainingLayoutCalculator.java:normalizeRowLayouts/calculateGridRowHeight",
  "consumers": [
    "TrainingLayoutCalculator"
  ],
  "compatibility": "Source-backed Gate 1 extraction only; preserve legacy behavior and keep independent semantics even when values coincide.",
  "sensitive": false,
  "featureIds": [
    "FEAT-TV-LAYOUT"
  ],
  "testIds": [
    "DEFINE-05",
    "LEG-LAYOUT-002",
    "LEG-LAYOUT-003"
  ],
  "defineId": "LAYOUT-DOUBLE-COLUMN-COUNT",
  "symbol": "TrainingLayoutPolicy.doubleColumnCount",
  "kind": "integer",
  "value": 2,
  "description": "Explicit double-column row width and grid split; not SWITCH pair width."
}
```

## TIMELINE-SWITCH-PAIR-CARD-COUNT

```json
{
  "unit": "cardsPerPair",
  "source": "apps/tv-android/app/src/main/java/com/infini/tv/util/SwitchPodSequence.java:getPairCount; player/TimelinePlanner.java; util/TrainingProgressCalculator.java",
  "consumers": [
    "SwitchPodSequence",
    "TimelinePlanner",
    "TrainingProgressCalculator"
  ],
  "compatibility": "Source-backed Gate 1 extraction only; preserve legacy behavior and keep independent semantics even when values coincide.",
  "sensitive": false,
  "featureIds": [
    "FEAT-TV-SWITCH",
    "FEAT-TV-TIMELINE",
    "FEAT-TV-PROGRESS"
  ],
  "testIds": [
    "DEFINE-05",
    "LEG-TIMELINE-005",
    "LEG-TIMELINE-006",
    "LEG-PROGRESS-005",
    "LEG-PROGRESS-006",
    "LEG-PROGRESS-007"
  ],
  "defineId": "TIMELINE-SWITCH-PAIR-CARD-COUNT",
  "symbol": "TimelinePolicy.switchPairCardCount",
  "kind": "integer",
  "value": 2,
  "description": "Two cards form an AB pair; loopCount remains a round count, not the number of pairs or layout columns."
}
```

## MQTT-TOPIC-CONTROL

```json
{
  "unit": "none",
  "source": "REQ-20261119-tv-flutter-contract-feature-catalog sections C-D; legacy source baseline 503ce5ae",
  "consumers": [
    "SharedDartProtocolAdapters",
    "ContractTests"
  ],
  "compatibility": "Preserve wire values; unknown/missing values must not trigger playback. No credentials or endpoints.",
  "sensitive": false,
  "featureIds": [
    "FEAT-TV-DEFINE"
  ],
  "testIds": [
    "DEFINE-01",
    "DEFINE-02",
    "DEFINE-05"
  ],
  "defineId": "MQTT-TOPIC-CONTROL",
  "symbol": "MqttTopics.Control",
  "kind": "topicTemplate",
  "value": "infini/tv/control/{namespace}",
  "description": "Venue control subscription; namespace is normalized by adapter."
}
```

## MQTT-TOPIC-SESSION

```json
{
  "unit": "none",
  "source": "REQ-20261119-tv-flutter-contract-feature-catalog sections C-D; legacy source baseline 503ce5ae",
  "consumers": [
    "SharedDartProtocolAdapters",
    "ContractTests"
  ],
  "compatibility": "Preserve wire values; unknown/missing values must not trigger playback. No credentials or endpoints.",
  "sensitive": false,
  "featureIds": [
    "FEAT-TV-DEFINE"
  ],
  "testIds": [
    "DEFINE-01",
    "DEFINE-02",
    "DEFINE-05"
  ],
  "defineId": "MQTT-TOPIC-SESSION",
  "symbol": "MqttTopics.Session",
  "kind": "topicTemplate",
  "value": "infini/tv/session/{namespace}",
  "description": "Session notification subscription; fetch current for authority."
}
```

## MQTT-TOPIC-PAIRING

```json
{
  "unit": "none",
  "source": "REQ-20261119-tv-flutter-contract-feature-catalog sections C-D; legacy source baseline 503ce5ae",
  "consumers": [
    "SharedDartProtocolAdapters",
    "ContractTests"
  ],
  "compatibility": "Preserve wire values; unknown/missing values must not trigger playback. No credentials or endpoints.",
  "sensitive": false,
  "featureIds": [
    "FEAT-TV-DEFINE"
  ],
  "testIds": [
    "DEFINE-01",
    "DEFINE-02",
    "DEFINE-05"
  ],
  "defineId": "MQTT-TOPIC-PAIRING",
  "symbol": "MqttTopics.Pairing",
  "kind": "topicTemplate",
  "value": "infini/tv/pairing",
  "description": "TV publication only, never subscribe."
}
```

## MQTT-UNBOUND

```json
{
  "unit": "none",
  "source": "REQ-20261119-tv-flutter-contract-feature-catalog sections C-D; legacy source baseline 503ce5ae",
  "consumers": [
    "SharedDartProtocolAdapters",
    "ContractTests"
  ],
  "compatibility": "Preserve wire values; unknown/missing values must not trigger playback. No credentials or endpoints.",
  "sensitive": false,
  "featureIds": [
    "FEAT-TV-DEFINE"
  ],
  "testIds": [
    "DEFINE-01",
    "DEFINE-02",
    "DEFINE-05"
  ],
  "defineId": "MQTT-UNBOUND",
  "symbol": "MqttTopics.UnboundNamespace",
  "kind": "string",
  "value": "__unbound__",
  "description": "Unbound scope placeholder, not an authorized venue."
}
```

## MQTT-TOPIC-CONTROL-UNBOUND

```json
{
  "unit": "none",
  "source": "REQ-20261119-tv-flutter-contract-feature-catalog sections C-D; legacy source baseline 503ce5ae",
  "consumers": [
    "SharedDartProtocolAdapters",
    "ContractTests"
  ],
  "compatibility": "Preserve wire values; unknown/missing values must not trigger playback. No credentials or endpoints.",
  "sensitive": false,
  "featureIds": [
    "FEAT-TV-DEFINE"
  ],
  "testIds": [
    "DEFINE-01",
    "DEFINE-02",
    "DEFINE-05"
  ],
  "defineId": "MQTT-TOPIC-CONTROL-UNBOUND",
  "symbol": "MqttTopics.ControlUnbound",
  "kind": "derived",
  "description": "Unbound exact subscription derived from template.",
  "templateRef": "MQTT-TOPIC-CONTROL",
  "argumentRef": "MQTT-UNBOUND"
}
```

## MQTT-TOPIC-SESSION-UNBOUND

```json
{
  "unit": "none",
  "source": "REQ-20261119-tv-flutter-contract-feature-catalog sections C-D; legacy source baseline 503ce5ae",
  "consumers": [
    "SharedDartProtocolAdapters",
    "ContractTests"
  ],
  "compatibility": "Preserve wire values; unknown/missing values must not trigger playback. No credentials or endpoints.",
  "sensitive": false,
  "featureIds": [
    "FEAT-TV-DEFINE"
  ],
  "testIds": [
    "DEFINE-01",
    "DEFINE-02",
    "DEFINE-05"
  ],
  "defineId": "MQTT-TOPIC-SESSION-UNBOUND",
  "symbol": "MqttTopics.SessionUnbound",
  "kind": "derived",
  "description": "Unbound exact subscription derived from template.",
  "templateRef": "MQTT-TOPIC-SESSION",
  "argumentRef": "MQTT-UNBOUND"
}
```

## POLICY-MQTT-POLICY-CONNECT-TIMEOUT-SECONDS

```json
{
  "unit": "seconds",
  "source": "REQ-20261119-tv-flutter-contract-feature-catalog sections C-D; legacy source baseline 503ce5ae",
  "consumers": [
    "SharedDartProtocolAdapters",
    "ContractTests"
  ],
  "compatibility": "Preserve wire values; unknown/missing values must not trigger playback. No credentials or endpoints.",
  "sensitive": false,
  "featureIds": [
    "FEAT-TV-DEFINE"
  ],
  "testIds": [
    "DEFINE-01",
    "DEFINE-02",
    "DEFINE-05"
  ],
  "defineId": "POLICY-MQTT-POLICY-CONNECT-TIMEOUT-SECONDS",
  "symbol": "MqttPolicy.connectTimeoutSeconds",
  "kind": "integer",
  "value": 8,
  "description": "MQTT connection timeout, not milliseconds."
}
```

## POLICY-MQTT-POLICY-KEEP-ALIVE-SECONDS

```json
{
  "unit": "seconds",
  "source": "REQ-20261119-tv-flutter-contract-feature-catalog sections C-D; legacy source baseline 503ce5ae",
  "consumers": [
    "SharedDartProtocolAdapters",
    "ContractTests"
  ],
  "compatibility": "Preserve wire values; unknown/missing values must not trigger playback. No credentials or endpoints.",
  "sensitive": false,
  "featureIds": [
    "FEAT-TV-DEFINE"
  ],
  "testIds": [
    "DEFINE-01",
    "DEFINE-02",
    "DEFINE-05"
  ],
  "defineId": "POLICY-MQTT-POLICY-KEEP-ALIVE-SECONDS",
  "symbol": "MqttPolicy.keepAliveSeconds",
  "kind": "integer",
  "value": 60,
  "description": "MQTT keepalive, distinct from application heartbeat."
}
```

## POLICY-MQTT-POLICY-CLEAN-SESSION

```json
{
  "unit": "none",
  "source": "REQ-20261119-tv-flutter-contract-feature-catalog sections C-D; legacy source baseline 503ce5ae",
  "consumers": [
    "SharedDartProtocolAdapters",
    "ContractTests"
  ],
  "compatibility": "Preserve wire values; unknown/missing values must not trigger playback. No credentials or endpoints.",
  "sensitive": false,
  "featureIds": [
    "FEAT-TV-DEFINE"
  ],
  "testIds": [
    "DEFINE-01",
    "DEFINE-02",
    "DEFINE-05"
  ],
  "defineId": "POLICY-MQTT-POLICY-CLEAN-SESSION",
  "symbol": "MqttPolicy.cleanSession",
  "kind": "boolean",
  "value": true,
  "description": "Preserve clean-session connection behavior."
}
```

## POLICY-MQTT-POLICY-AUTOMATIC-RECONNECT

```json
{
  "unit": "none",
  "source": "REQ-20261119-tv-flutter-contract-feature-catalog sections C-D; legacy source baseline 503ce5ae",
  "consumers": [
    "SharedDartProtocolAdapters",
    "ContractTests"
  ],
  "compatibility": "Preserve wire values; unknown/missing values must not trigger playback. No credentials or endpoints.",
  "sensitive": false,
  "featureIds": [
    "FEAT-TV-DEFINE"
  ],
  "testIds": [
    "DEFINE-01",
    "DEFINE-02",
    "DEFINE-05"
  ],
  "defineId": "POLICY-MQTT-POLICY-AUTOMATIC-RECONNECT",
  "symbol": "MqttPolicy.automaticReconnect",
  "kind": "boolean",
  "value": true,
  "description": "Library reconnect enabled; no second unbounded retry loop."
}
```

## POLICY-MQTT-POLICY-SUBSCRIPTION-QOS

```json
{
  "unit": "qos",
  "source": "REQ-20261119-tv-flutter-contract-feature-catalog sections C-D; legacy source baseline 503ce5ae",
  "consumers": [
    "SharedDartProtocolAdapters",
    "ContractTests"
  ],
  "compatibility": "Preserve wire values; unknown/missing values must not trigger playback. No credentials or endpoints.",
  "sensitive": false,
  "featureIds": [
    "FEAT-TV-DEFINE"
  ],
  "testIds": [
    "DEFINE-01",
    "DEFINE-02",
    "DEFINE-05"
  ],
  "defineId": "POLICY-MQTT-POLICY-SUBSCRIPTION-QOS",
  "symbol": "MqttPolicy.subscriptionQos",
  "kind": "integer",
  "value": 1,
  "description": "TV requests QoS 1 on both scoped topics."
}
```

## POLICY-MQTT-POLICY-CONTROL-PUBLISH-QOS

```json
{
  "unit": "qos",
  "source": "REQ-20261119-tv-flutter-contract-feature-catalog sections C-D; legacy source baseline 503ce5ae",
  "consumers": [
    "SharedDartProtocolAdapters",
    "ContractTests"
  ],
  "compatibility": "Preserve wire values; unknown/missing values must not trigger playback. No credentials or endpoints.",
  "sensitive": false,
  "featureIds": [
    "FEAT-TV-DEFINE"
  ],
  "testIds": [
    "DEFINE-01",
    "DEFINE-02",
    "DEFINE-05"
  ],
  "defineId": "POLICY-MQTT-POLICY-CONTROL-PUBLISH-QOS",
  "symbol": "MqttPolicy.controlPublishQos",
  "kind": "integer",
  "value": 0,
  "description": "Server control notification publication QoS, distinct from subscription."
}
```

## POLICY-MQTT-POLICY-SESSION-PUBLISH-QOS

```json
{
  "unit": "qos",
  "source": "REQ-20261119-tv-flutter-contract-feature-catalog sections C-D; legacy source baseline 503ce5ae",
  "consumers": [
    "SharedDartProtocolAdapters",
    "ContractTests"
  ],
  "compatibility": "Preserve wire values; unknown/missing values must not trigger playback. No credentials or endpoints.",
  "sensitive": false,
  "featureIds": [
    "FEAT-TV-DEFINE"
  ],
  "testIds": [
    "DEFINE-01",
    "DEFINE-02",
    "DEFINE-05"
  ],
  "defineId": "POLICY-MQTT-POLICY-SESSION-PUBLISH-QOS",
  "symbol": "MqttPolicy.sessionPublishQos",
  "kind": "integer",
  "value": 1,
  "description": "Server session publication QoS."
}
```

## POLICY-MQTT-POLICY-PAIRING-PUBLISH-QOS

```json
{
  "unit": "qos",
  "source": "REQ-20261119-tv-flutter-contract-feature-catalog sections C-D; legacy source baseline 503ce5ae",
  "consumers": [
    "SharedDartProtocolAdapters",
    "ContractTests"
  ],
  "compatibility": "Preserve wire values; unknown/missing values must not trigger playback. No credentials or endpoints.",
  "sensitive": false,
  "featureIds": [
    "FEAT-TV-DEFINE"
  ],
  "testIds": [
    "DEFINE-01",
    "DEFINE-02",
    "DEFINE-05"
  ],
  "defineId": "POLICY-MQTT-POLICY-PAIRING-PUBLISH-QOS",
  "symbol": "MqttPolicy.pairingPublishQos",
  "kind": "integer",
  "value": 0,
  "description": "TV presence and unbound publication QoS."
}
```

## POLICY-MQTT-POLICY-PUBLISH-RETAIN

```json
{
  "unit": "none",
  "source": "REQ-20261119-tv-flutter-contract-feature-catalog sections C-D; legacy source baseline 503ce5ae",
  "consumers": [
    "SharedDartProtocolAdapters",
    "ContractTests"
  ],
  "compatibility": "Preserve wire values; unknown/missing values must not trigger playback. No credentials or endpoints.",
  "sensitive": false,
  "featureIds": [
    "FEAT-TV-DEFINE"
  ],
  "testIds": [
    "DEFINE-01",
    "DEFINE-02",
    "DEFINE-05"
  ],
  "defineId": "POLICY-MQTT-POLICY-PUBLISH-RETAIN",
  "symbol": "MqttPolicy.publishRetain",
  "kind": "boolean",
  "value": false,
  "description": "Server explicit false; pairing library default false remains baseline-unverified."
}
```

## POLICY-SECURE-FALLBACK-FAILURE-THRESHOLD

```json
{
  "unit": "count",
  "source": "REQ-20261119-tv-flutter-contract-feature-catalog sections C-D; legacy source baseline 503ce5ae",
  "consumers": [
    "SharedDartProtocolAdapters",
    "ContractTests"
  ],
  "compatibility": "Preserve wire values; unknown/missing values must not trigger playback. No credentials or endpoints.",
  "sensitive": false,
  "featureIds": [
    "FEAT-TV-DEFINE"
  ],
  "testIds": [
    "DEFINE-01",
    "DEFINE-02",
    "DEFINE-05"
  ],
  "defineId": "POLICY-SECURE-FALLBACK-FAILURE-THRESHOLD",
  "symbol": "SecureFallback.failureThreshold",
  "kind": "integer",
  "value": 2,
  "description": "Count eligible failures separately per transport."
}
```

## POLICY-CURRENT-SESSION-POLICY-MIN-INTERVAL-MS

```json
{
  "unit": "milliseconds",
  "source": "REQ-20261119-tv-flutter-contract-feature-catalog sections C-D; legacy source baseline 503ce5ae",
  "consumers": [
    "SharedDartProtocolAdapters",
    "ContractTests"
  ],
  "compatibility": "Preserve wire values; unknown/missing values must not trigger playback. No credentials or endpoints.",
  "sensitive": false,
  "featureIds": [
    "FEAT-TV-DEFINE"
  ],
  "testIds": [
    "DEFINE-01",
    "DEFINE-02",
    "DEFINE-05"
  ],
  "defineId": "POLICY-CURRENT-SESSION-POLICY-MIN-INTERVAL-MS",
  "symbol": "CurrentSessionPolicy.minIntervalMs",
  "kind": "integer",
  "value": 800,
  "description": "Coalesce repeated current fetches, not preview TTL."
}
```

## POLICY-CURRENT-SESSION-POLICY-ERROR-BACKOFF-MS

```json
{
  "unit": "milliseconds",
  "source": "REQ-20261119-tv-flutter-contract-feature-catalog sections C-D; legacy source baseline 503ce5ae",
  "consumers": [
    "SharedDartProtocolAdapters",
    "ContractTests"
  ],
  "compatibility": "Preserve wire values; unknown/missing values must not trigger playback. No credentials or endpoints.",
  "sensitive": false,
  "featureIds": [
    "FEAT-TV-DEFINE"
  ],
  "testIds": [
    "DEFINE-01",
    "DEFINE-02",
    "DEFINE-05"
  ],
  "defineId": "POLICY-CURRENT-SESSION-POLICY-ERROR-BACKOFF-MS",
  "symbol": "CurrentSessionPolicy.errorBackoffMs",
  "kind": "integer",
  "value": 2000,
  "description": "Backoff after current fetch failure."
}
```

## POLICY-MEDIA-RETRY-POLICY-MAX-ATTEMPTS-PER-URL

```json
{
  "unit": "count",
  "source": "REQ-20261119-tv-flutter-contract-feature-catalog sections C-D; legacy source baseline 503ce5ae",
  "consumers": [
    "SharedDartProtocolAdapters",
    "ContractTests"
  ],
  "compatibility": "Preserve wire values; unknown/missing values must not trigger playback. No credentials or endpoints.",
  "sensitive": false,
  "featureIds": [
    "FEAT-TV-DEFINE"
  ],
  "testIds": [
    "DEFINE-01",
    "DEFINE-02",
    "DEFINE-05"
  ],
  "defineId": "POLICY-MEDIA-RETRY-POLICY-MAX-ATTEMPTS-PER-URL",
  "symbol": "MediaRetryPolicy.maxAttemptsPerUrl",
  "kind": "integer",
  "value": 3,
  "description": "Total attempts per URL including initial request."
}
```

## POLICY-MEDIA-RETRY-POLICY-BASE-DELAY-MS

```json
{
  "unit": "milliseconds",
  "source": "REQ-20261119-tv-flutter-contract-feature-catalog sections C-D; legacy source baseline 503ce5ae",
  "consumers": [
    "SharedDartProtocolAdapters",
    "ContractTests"
  ],
  "compatibility": "Preserve wire values; unknown/missing values must not trigger playback. No credentials or endpoints.",
  "sensitive": false,
  "featureIds": [
    "FEAT-TV-DEFINE"
  ],
  "testIds": [
    "DEFINE-01",
    "DEFINE-02",
    "DEFINE-05"
  ],
  "defineId": "POLICY-MEDIA-RETRY-POLICY-BASE-DELAY-MS",
  "symbol": "MediaRetryPolicy.baseDelayMs",
  "kind": "integer",
  "value": 1000,
  "description": "Bounded exponential retry base."
}
```

## POLICY-MEDIA-RETRY-POLICY-MAX-DELAY-MS

```json
{
  "unit": "milliseconds",
  "source": "REQ-20261119-tv-flutter-contract-feature-catalog sections C-D; legacy source baseline 503ce5ae",
  "consumers": [
    "SharedDartProtocolAdapters",
    "ContractTests"
  ],
  "compatibility": "Preserve wire values; unknown/missing values must not trigger playback. No credentials or endpoints.",
  "sensitive": false,
  "featureIds": [
    "FEAT-TV-DEFINE"
  ],
  "testIds": [
    "DEFINE-01",
    "DEFINE-02",
    "DEFINE-05"
  ],
  "defineId": "POLICY-MEDIA-RETRY-POLICY-MAX-DELAY-MS",
  "symbol": "MediaRetryPolicy.maxDelayMs",
  "kind": "integer",
  "value": 30000,
  "description": "Delay ceiling; account for valid Retry-After."
}
```

## POLICY-MEDIA-RETRY-POLICY-RETRYABLE-STATUSES

```json
{
  "unit": "httpStatus",
  "source": "REQ-20261119-tv-flutter-contract-feature-catalog sections C-D; legacy source baseline 503ce5ae",
  "consumers": [
    "SharedDartProtocolAdapters",
    "ContractTests"
  ],
  "compatibility": "Preserve wire values; unknown/missing values must not trigger playback. No credentials or endpoints.",
  "sensitive": false,
  "featureIds": [
    "FEAT-TV-DEFINE"
  ],
  "testIds": [
    "DEFINE-01",
    "DEFINE-02",
    "DEFINE-05"
  ],
  "defineId": "POLICY-MEDIA-RETRY-POLICY-RETRYABLE-STATUSES",
  "symbol": "MediaRetryPolicy.retryableStatuses",
  "kind": "integerList",
  "value": [
    408,
    425,
    429,
    500,
    502,
    503,
    504
  ],
  "description": "Only listed transient statuses eligible for retry."
}
```

## POLICY-DIAGNOSTIC-POLICY-RETENTION-MS

```json
{
  "unit": "milliseconds",
  "source": "REQ-20261119-tv-flutter-contract-feature-catalog sections C-D; legacy source baseline 503ce5ae",
  "consumers": [
    "SharedDartProtocolAdapters",
    "ContractTests"
  ],
  "compatibility": "Preserve wire values; unknown/missing values must not trigger playback. No credentials or endpoints.",
  "sensitive": false,
  "featureIds": [
    "FEAT-TV-DEFINE"
  ],
  "testIds": [
    "DEFINE-01",
    "DEFINE-02",
    "DEFINE-05"
  ],
  "defineId": "POLICY-DIAGNOSTIC-POLICY-RETENTION-MS",
  "symbol": "DiagnosticPolicy.retentionMs",
  "kind": "integer",
  "value": 864000000,
  "description": "Ten day local outbox retention, not thirty days."
}
```

## POLICY-DIAGNOSTIC-POLICY-MAX-FILES

```json
{
  "unit": "count",
  "source": "REQ-20261119-tv-flutter-contract-feature-catalog sections C-D; legacy source baseline 503ce5ae",
  "consumers": [
    "SharedDartProtocolAdapters",
    "ContractTests"
  ],
  "compatibility": "Preserve wire values; unknown/missing values must not trigger playback. No credentials or endpoints.",
  "sensitive": false,
  "featureIds": [
    "FEAT-TV-DEFINE"
  ],
  "testIds": [
    "DEFINE-01",
    "DEFINE-02",
    "DEFINE-05"
  ],
  "defineId": "POLICY-DIAGNOSTIC-POLICY-MAX-FILES",
  "symbol": "DiagnosticPolicy.maxFiles",
  "kind": "integer",
  "value": 128,
  "description": "Local outbox file limit."
}
```

## POLICY-DIAGNOSTIC-POLICY-MAX-BYTES

```json
{
  "unit": "bytes",
  "source": "REQ-20261119-tv-flutter-contract-feature-catalog sections C-D; legacy source baseline 503ce5ae",
  "consumers": [
    "SharedDartProtocolAdapters",
    "ContractTests"
  ],
  "compatibility": "Preserve wire values; unknown/missing values must not trigger playback. No credentials or endpoints.",
  "sensitive": false,
  "featureIds": [
    "FEAT-TV-DEFINE"
  ],
  "testIds": [
    "DEFINE-01",
    "DEFINE-02",
    "DEFINE-05"
  ],
  "defineId": "POLICY-DIAGNOSTIC-POLICY-MAX-BYTES",
  "symbol": "DiagnosticPolicy.maxBytes",
  "kind": "integer",
  "value": 2097152,
  "description": "Local outbox byte limit of two MiB."
}
```

## POLICY-SCREEN-MAPPING-LOGICAL-TO-PHYSICAL

```json
{
  "unit": "screenNumber",
  "source": "REQ-20261119-tv-flutter-contract-feature-catalog sections C-D; legacy source baseline 503ce5ae",
  "consumers": [
    "SharedDartProtocolAdapters",
    "ContractTests"
  ],
  "compatibility": "Preserve wire values; unknown/missing values must not trigger playback. No credentials or endpoints.",
  "sensitive": false,
  "featureIds": [
    "FEAT-TV-DEFINE"
  ],
  "testIds": [
    "DEFINE-01",
    "DEFINE-02",
    "DEFINE-05"
  ],
  "defineId": "POLICY-SCREEN-MAPPING-LOGICAL-TO-PHYSICAL",
  "symbol": "ScreenMapping.logicalToPhysical",
  "kind": "integerList",
  "value": [
    1,
    3,
    5
  ],
  "description": "Index zero is logical screen one; only these screens cache video."
}
```

## POLICY-SCREEN-MAPPING-METADATA-ONLY

```json
{
  "unit": "screenNumber",
  "source": "REQ-20261119-tv-flutter-contract-feature-catalog sections C-D; legacy source baseline 503ce5ae",
  "consumers": [
    "SharedDartProtocolAdapters",
    "ContractTests"
  ],
  "compatibility": "Preserve wire values; unknown/missing values must not trigger playback. No credentials or endpoints.",
  "sensitive": false,
  "featureIds": [
    "FEAT-TV-DEFINE"
  ],
  "testIds": [
    "DEFINE-01",
    "DEFINE-02",
    "DEFINE-05"
  ],
  "defineId": "POLICY-SCREEN-MAPPING-METADATA-ONLY",
  "symbol": "ScreenMapping.metadataOnly",
  "kind": "integerList",
  "value": [
    2,
    4
  ],
  "description": "Information screens must not download MP4."
}
```

## COURSE-TIME-ZONE

```json
{
  "unit": "none",
  "source": "REQ-20261119-tv-flutter-contract-feature-catalog sections C-D; legacy source baseline 503ce5ae",
  "consumers": [
    "SharedDartProtocolAdapters",
    "ContractTests"
  ],
  "compatibility": "Preserve wire values; unknown/missing values must not trigger playback. No credentials or endpoints.",
  "sensitive": false,
  "featureIds": [
    "FEAT-TV-DEFINE"
  ],
  "testIds": [
    "DEFINE-01",
    "DEFINE-02",
    "DEFINE-05"
  ],
  "defineId": "COURSE-TIME-ZONE",
  "symbol": "CoursePolicy.timeZone",
  "kind": "string",
  "value": "Asia/Shanghai",
  "description": "Business schedule date zone independent of device timezone."
}
```

## HTTP-CLIENT

```json
{
  "unit": "none",
  "source": "REQ-20261119-tv-flutter-contract-feature-catalog sections C-D; legacy source baseline 503ce5ae",
  "consumers": [
    "SharedDartProtocolAdapters",
    "ContractTests"
  ],
  "compatibility": "Preserve wire values; unknown/missing values must not trigger playback. No credentials or endpoints.",
  "sensitive": false,
  "featureIds": [
    "FEAT-TV-DEFINE"
  ],
  "testIds": [
    "DEFINE-01",
    "DEFINE-02",
    "DEFINE-05"
  ],
  "defineId": "HTTP-CLIENT",
  "symbol": "HttpValues.client",
  "kind": "string",
  "value": "tv-android",
  "description": "Server-recognized client identity remains unchanged for new applicationId."
}
```

## HTTP-PLATFORM

```json
{
  "unit": "none",
  "source": "REQ-20261119-tv-flutter-contract-feature-catalog sections C-D; legacy source baseline 503ce5ae",
  "consumers": [
    "SharedDartProtocolAdapters",
    "ContractTests"
  ],
  "compatibility": "Preserve wire values; unknown/missing values must not trigger playback. No credentials or endpoints.",
  "sensitive": false,
  "featureIds": [
    "FEAT-TV-DEFINE"
  ],
  "testIds": [
    "DEFINE-01",
    "DEFINE-02",
    "DEFINE-05"
  ],
  "defineId": "HTTP-PLATFORM",
  "symbol": "HttpValues.platform",
  "kind": "string",
  "value": "tv",
  "description": "App package list platform query; does not authorize old package installation."
}
```

## HTTP-MEDIA-INTENT

```json
{
  "unit": "none",
  "source": "REQ-20261119-tv-flutter-contract-feature-catalog sections C-D; legacy source baseline 503ce5ae",
  "consumers": [
    "SharedDartProtocolAdapters",
    "ContractTests"
  ],
  "compatibility": "Preserve wire values; unknown/missing values must not trigger playback. No credentials or endpoints.",
  "sensitive": false,
  "featureIds": [
    "FEAT-TV-DEFINE"
  ],
  "testIds": [
    "DEFINE-01",
    "DEFINE-02",
    "DEFINE-05"
  ],
  "defineId": "HTTP-MEDIA-INTENT",
  "symbol": "HttpValues.mediaIntent",
  "kind": "string",
  "value": "cache",
  "description": "Media download cache intent."
}
```

## HEADER-CLIENT

```json
{
  "unit": "none",
  "source": "REQ-20261119-tv-flutter-contract-feature-catalog sections C-D; legacy source baseline 503ce5ae",
  "consumers": [
    "SharedDartProtocolAdapters",
    "ContractTests"
  ],
  "compatibility": "Preserve wire values; unknown/missing values must not trigger playback. No credentials or endpoints.",
  "sensitive": false,
  "featureIds": [
    "FEAT-TV-DEFINE"
  ],
  "testIds": [
    "DEFINE-01",
    "DEFINE-02",
    "DEFINE-05"
  ],
  "defineId": "HEADER-CLIENT",
  "symbol": "Headers.CLIENT",
  "kind": "header",
  "value": "X-Infini-Client",
  "description": "Legacy client header retained for protocol provenance. Now reserved by server browser-session auth; the shared Dart adapter must not emit it for TV."
}
```

## HEADER-APPVERSION

```json
{
  "unit": "none",
  "source": "REQ-20261119-tv-flutter-contract-feature-catalog sections C-D; legacy source baseline 503ce5ae",
  "consumers": [
    "SharedDartProtocolAdapters",
    "ContractTests"
  ],
  "compatibility": "Preserve wire values; unknown/missing values must not trigger playback. No credentials or endpoints.",
  "sensitive": false,
  "featureIds": [
    "FEAT-TV-DEFINE"
  ],
  "testIds": [
    "DEFINE-01",
    "DEFINE-02",
    "DEFINE-05"
  ],
  "defineId": "HEADER-APPVERSION",
  "symbol": "Headers.APP_VERSION",
  "kind": "header",
  "value": "X-Infini-App-Version",
  "description": "HTTP AppVersion header name; values supplied by the shared Dart adapter."
}
```

## HEADER-DEVICEID

```json
{
  "unit": "none",
  "source": "REQ-20261119-tv-flutter-contract-feature-catalog sections C-D; legacy source baseline 503ce5ae",
  "consumers": [
    "SharedDartProtocolAdapters",
    "ContractTests"
  ],
  "compatibility": "Preserve wire values; unknown/missing values must not trigger playback. No credentials or endpoints.",
  "sensitive": false,
  "featureIds": [
    "FEAT-TV-DEFINE"
  ],
  "testIds": [
    "DEFINE-01",
    "DEFINE-02",
    "DEFINE-05"
  ],
  "defineId": "HEADER-DEVICEID",
  "symbol": "Headers.DEVICE_ID",
  "kind": "header",
  "value": "X-Infini-Device-Id",
  "description": "HTTP DeviceId header name; values supplied by the shared Dart adapter."
}
```

## HEADER-SCREENNUMBER

```json
{
  "unit": "none",
  "source": "REQ-20261119-tv-flutter-contract-feature-catalog sections C-D; legacy source baseline 503ce5ae",
  "consumers": [
    "SharedDartProtocolAdapters",
    "ContractTests"
  ],
  "compatibility": "Preserve wire values; unknown/missing values must not trigger playback. No credentials or endpoints.",
  "sensitive": false,
  "featureIds": [
    "FEAT-TV-DEFINE"
  ],
  "testIds": [
    "DEFINE-01",
    "DEFINE-02",
    "DEFINE-05"
  ],
  "defineId": "HEADER-SCREENNUMBER",
  "symbol": "Headers.SCREEN_NUMBER",
  "kind": "header",
  "value": "X-Infini-Screen-Number",
  "description": "HTTP ScreenNumber header name; values supplied by the shared Dart adapter."
}
```

## HEADER-MEDIAINTENT

```json
{
  "unit": "none",
  "source": "REQ-20261119-tv-flutter-contract-feature-catalog sections C-D; legacy source baseline 503ce5ae",
  "consumers": [
    "SharedDartProtocolAdapters",
    "ContractTests"
  ],
  "compatibility": "Preserve wire values; unknown/missing values must not trigger playback. No credentials or endpoints.",
  "sensitive": false,
  "featureIds": [
    "FEAT-TV-DEFINE"
  ],
  "testIds": [
    "DEFINE-01",
    "DEFINE-02",
    "DEFINE-05"
  ],
  "defineId": "HEADER-MEDIAINTENT",
  "symbol": "Headers.MEDIA_INTENT",
  "kind": "header",
  "value": "X-Infini-Media-Intent",
  "description": "HTTP MediaIntent header name; values supplied by the shared Dart adapter."
}
```

## HEADER-MEDIACHECKSUM

```json
{
  "unit": "none",
  "source": "REQ-20261119-tv-flutter-contract-feature-catalog sections C-D; legacy source baseline 503ce5ae",
  "consumers": [
    "SharedDartProtocolAdapters",
    "ContractTests"
  ],
  "compatibility": "Preserve wire values; unknown/missing values must not trigger playback. No credentials or endpoints.",
  "sensitive": false,
  "featureIds": [
    "FEAT-TV-DEFINE"
  ],
  "testIds": [
    "DEFINE-01",
    "DEFINE-02",
    "DEFINE-05"
  ],
  "defineId": "HEADER-MEDIACHECKSUM",
  "symbol": "Headers.MEDIA_CHECKSUM",
  "kind": "header",
  "value": "X-Infini-Media-Checksum",
  "description": "HTTP MediaChecksum header name; values supplied by the shared Dart adapter."
}
```

## HEADER-NAMESPACE

```json
{
  "unit": "none",
  "source": "REQ-20261119-tv-flutter-contract-feature-catalog sections C-D; legacy source baseline 503ce5ae",
  "consumers": [
    "SharedDartProtocolAdapters",
    "ContractTests"
  ],
  "compatibility": "Preserve wire values; unknown/missing values must not trigger playback. No credentials or endpoints.",
  "sensitive": false,
  "featureIds": [
    "FEAT-TV-DEFINE"
  ],
  "testIds": [
    "DEFINE-01",
    "DEFINE-02",
    "DEFINE-05"
  ],
  "defineId": "HEADER-NAMESPACE",
  "symbol": "Headers.NAMESPACE",
  "kind": "header",
  "value": "X-Infini-Namespace",
  "description": "HTTP Namespace header name; values supplied by the shared Dart adapter."
}
```

## HEADER-PAIRTOKEN

```json
{
  "unit": "none",
  "source": "REQ-20261119-tv-flutter-contract-feature-catalog sections C-D; legacy source baseline 503ce5ae",
  "consumers": [
    "SharedDartProtocolAdapters",
    "ContractTests"
  ],
  "compatibility": "Preserve wire values; unknown/missing values must not trigger playback. No credentials or endpoints.",
  "sensitive": true,
  "featureIds": [
    "FEAT-TV-DEFINE"
  ],
  "testIds": [
    "DEFINE-01",
    "DEFINE-02",
    "DEFINE-05"
  ],
  "defineId": "HEADER-PAIRTOKEN",
  "symbol": "Headers.PAIR_TOKEN",
  "kind": "header",
  "value": "X-Infini-Pair-Token",
  "description": "HTTP PairToken header name; values supplied by the shared Dart adapter."
}
```

## HEADER-LOGID

```json
{
  "unit": "none",
  "source": "REQ-20261119-tv-flutter-contract-feature-catalog sections C-D; legacy source baseline 503ce5ae",
  "consumers": [
    "SharedDartProtocolAdapters",
    "ContractTests"
  ],
  "compatibility": "Preserve wire values; unknown/missing values must not trigger playback. No credentials or endpoints.",
  "sensitive": false,
  "featureIds": [
    "FEAT-TV-DEFINE"
  ],
  "testIds": [
    "DEFINE-01",
    "DEFINE-02",
    "DEFINE-05"
  ],
  "defineId": "HEADER-LOGID",
  "symbol": "Headers.LOG_ID",
  "kind": "header",
  "value": "X-Infini-Log-Id",
  "description": "HTTP LogId header name; values supplied by the shared Dart adapter."
}
```

## KEY-QUERY-DATE

```json
{
  "unit": "none",
  "source": "REQ-20261119-tv-flutter-contract-feature-catalog sections C-D; legacy source baseline 503ce5ae",
  "consumers": [
    "SharedDartProtocolAdapters",
    "ContractTests"
  ],
  "compatibility": "Preserve wire values; unknown/missing values must not trigger playback. No credentials or endpoints.",
  "sensitive": false,
  "featureIds": [
    "FEAT-TV-DEFINE"
  ],
  "testIds": [
    "DEFINE-01",
    "DEFINE-02",
    "DEFINE-05"
  ],
  "defineId": "KEY-QUERY-DATE",
  "symbol": "Query.DATE",
  "kind": "key",
  "value": "date",
  "description": "Query DTO field date; scope is distinct from other DTOs."
}
```

## KEY-QUERY-TIME_ZONE

```json
{
  "unit": "none",
  "source": "REQ-20261119-tv-flutter-contract-feature-catalog sections C-D; legacy source baseline 503ce5ae",
  "consumers": [
    "SharedDartProtocolAdapters",
    "ContractTests"
  ],
  "compatibility": "Preserve wire values; unknown/missing values must not trigger playback. No credentials or endpoints.",
  "sensitive": false,
  "featureIds": [
    "FEAT-TV-DEFINE"
  ],
  "testIds": [
    "DEFINE-01",
    "DEFINE-02",
    "DEFINE-05"
  ],
  "defineId": "KEY-QUERY-TIME_ZONE",
  "symbol": "Query.TIME_ZONE",
  "kind": "key",
  "value": "timeZone",
  "description": "Query DTO field timeZone; scope is distinct from other DTOs."
}
```

## KEY-QUERY-ACCOUNT_NAMESPACE

```json
{
  "unit": "none",
  "source": "REQ-20261119-tv-flutter-contract-feature-catalog sections C-D; legacy source baseline 503ce5ae",
  "consumers": [
    "SharedDartProtocolAdapters",
    "ContractTests"
  ],
  "compatibility": "Preserve wire values; unknown/missing values must not trigger playback. No credentials or endpoints.",
  "sensitive": false,
  "featureIds": [
    "FEAT-TV-DEFINE"
  ],
  "testIds": [
    "DEFINE-01",
    "DEFINE-02",
    "DEFINE-05"
  ],
  "defineId": "KEY-QUERY-ACCOUNT_NAMESPACE",
  "symbol": "Query.ACCOUNT_NAMESPACE",
  "kind": "key",
  "value": "accountNamespace",
  "description": "Query DTO field accountNamespace; scope is distinct from other DTOs."
}
```

## KEY-QUERY-DEVICE_ID

```json
{
  "unit": "none",
  "source": "REQ-20261119-tv-flutter-contract-feature-catalog sections C-D; legacy source baseline 503ce5ae",
  "consumers": [
    "SharedDartProtocolAdapters",
    "ContractTests"
  ],
  "compatibility": "Preserve wire values; unknown/missing values must not trigger playback. No credentials or endpoints.",
  "sensitive": false,
  "featureIds": [
    "FEAT-TV-DEFINE"
  ],
  "testIds": [
    "DEFINE-01",
    "DEFINE-02",
    "DEFINE-05"
  ],
  "defineId": "KEY-QUERY-DEVICE_ID",
  "symbol": "Query.DEVICE_ID",
  "kind": "key",
  "value": "deviceId",
  "description": "Query DTO field deviceId; scope is distinct from other DTOs."
}
```

## KEY-QUERY-SCREEN_NUMBER

```json
{
  "unit": "none",
  "source": "REQ-20261119-tv-flutter-contract-feature-catalog sections C-D; legacy source baseline 503ce5ae",
  "consumers": [
    "SharedDartProtocolAdapters",
    "ContractTests"
  ],
  "compatibility": "Preserve wire values; unknown/missing values must not trigger playback. No credentials or endpoints.",
  "sensitive": false,
  "featureIds": [
    "FEAT-TV-DEFINE"
  ],
  "testIds": [
    "DEFINE-01",
    "DEFINE-02",
    "DEFINE-05"
  ],
  "defineId": "KEY-QUERY-SCREEN_NUMBER",
  "symbol": "Query.SCREEN_NUMBER",
  "kind": "key",
  "value": "screenNumber",
  "description": "Query DTO field screenNumber; scope is distinct from other DTOs."
}
```

## KEY-QUERY-SCHEDULE_ID

```json
{
  "unit": "none",
  "source": "REQ-20261119-tv-flutter-contract-feature-catalog sections C-D; legacy source baseline 503ce5ae",
  "consumers": [
    "SharedDartProtocolAdapters",
    "ContractTests"
  ],
  "compatibility": "Preserve wire values; unknown/missing values must not trigger playback. No credentials or endpoints.",
  "sensitive": false,
  "featureIds": [
    "FEAT-TV-DEFINE"
  ],
  "testIds": [
    "DEFINE-01",
    "DEFINE-02",
    "DEFINE-05"
  ],
  "defineId": "KEY-QUERY-SCHEDULE_ID",
  "symbol": "Query.SCHEDULE_ID",
  "kind": "key",
  "value": "scheduleId",
  "description": "Query DTO field scheduleId; scope is distinct from other DTOs."
}
```

## KEY-QUERY-PLATFORM

```json
{
  "unit": "none",
  "source": "REQ-20261119-tv-flutter-contract-feature-catalog sections C-D; legacy source baseline 503ce5ae",
  "consumers": [
    "SharedDartProtocolAdapters",
    "ContractTests"
  ],
  "compatibility": "Preserve wire values; unknown/missing values must not trigger playback. No credentials or endpoints.",
  "sensitive": false,
  "featureIds": [
    "FEAT-TV-DEFINE"
  ],
  "testIds": [
    "DEFINE-01",
    "DEFINE-02",
    "DEFINE-05"
  ],
  "defineId": "KEY-QUERY-PLATFORM",
  "symbol": "Query.PLATFORM",
  "kind": "key",
  "value": "platform",
  "description": "Query DTO field platform; scope is distinct from other DTOs."
}
```

## KEY-MQTTFIELDS-TYPE

```json
{
  "unit": "none",
  "source": "REQ-20261119-tv-flutter-contract-feature-catalog sections C-D; legacy source baseline 503ce5ae",
  "consumers": [
    "SharedDartProtocolAdapters",
    "ContractTests"
  ],
  "compatibility": "Preserve wire values; unknown/missing values must not trigger playback. No credentials or endpoints.",
  "sensitive": false,
  "featureIds": [
    "FEAT-TV-DEFINE"
  ],
  "testIds": [
    "DEFINE-01",
    "DEFINE-02",
    "DEFINE-05"
  ],
  "defineId": "KEY-MQTTFIELDS-TYPE",
  "symbol": "MqttFields.TYPE",
  "kind": "key",
  "value": "type",
  "description": "MqttFields DTO field type; scope is distinct from other DTOs."
}
```

## KEY-MQTTFIELDS-VENUE_ID

```json
{
  "unit": "none",
  "source": "REQ-20261119-tv-flutter-contract-feature-catalog sections C-D; legacy source baseline 503ce5ae",
  "consumers": [
    "SharedDartProtocolAdapters",
    "ContractTests"
  ],
  "compatibility": "Preserve wire values; unknown/missing values must not trigger playback. No credentials or endpoints.",
  "sensitive": false,
  "featureIds": [
    "FEAT-TV-DEFINE"
  ],
  "testIds": [
    "DEFINE-01",
    "DEFINE-02",
    "DEFINE-05"
  ],
  "defineId": "KEY-MQTTFIELDS-VENUE_ID",
  "symbol": "MqttFields.VENUE_ID",
  "kind": "key",
  "value": "venueId",
  "description": "MqttFields DTO field venueId; scope is distinct from other DTOs."
}
```

## KEY-MQTTFIELDS-ACCOUNT_NAMESPACE

```json
{
  "unit": "none",
  "source": "REQ-20261119-tv-flutter-contract-feature-catalog sections C-D; legacy source baseline 503ce5ae",
  "consumers": [
    "SharedDartProtocolAdapters",
    "ContractTests"
  ],
  "compatibility": "Preserve wire values; unknown/missing values must not trigger playback. No credentials or endpoints.",
  "sensitive": false,
  "featureIds": [
    "FEAT-TV-DEFINE"
  ],
  "testIds": [
    "DEFINE-01",
    "DEFINE-02",
    "DEFINE-05"
  ],
  "defineId": "KEY-MQTTFIELDS-ACCOUNT_NAMESPACE",
  "symbol": "MqttFields.ACCOUNT_NAMESPACE",
  "kind": "key",
  "value": "accountNamespace",
  "description": "MqttFields DTO field accountNamespace; scope is distinct from other DTOs."
}
```

## KEY-MQTTFIELDS-NAMESPACE

```json
{
  "unit": "none",
  "source": "REQ-20261119-tv-flutter-contract-feature-catalog sections C-D; legacy source baseline 503ce5ae",
  "consumers": [
    "SharedDartProtocolAdapters",
    "ContractTests"
  ],
  "compatibility": "Preserve wire values; unknown/missing values must not trigger playback. No credentials or endpoints.",
  "sensitive": false,
  "featureIds": [
    "FEAT-TV-DEFINE"
  ],
  "testIds": [
    "DEFINE-01",
    "DEFINE-02",
    "DEFINE-05"
  ],
  "defineId": "KEY-MQTTFIELDS-NAMESPACE",
  "symbol": "MqttFields.NAMESPACE",
  "kind": "key",
  "value": "namespace",
  "description": "MqttFields DTO field namespace; scope is distinct from other DTOs."
}
```

## KEY-MQTTFIELDS-DEVICE_ID

```json
{
  "unit": "none",
  "source": "REQ-20261119-tv-flutter-contract-feature-catalog sections C-D; legacy source baseline 503ce5ae",
  "consumers": [
    "SharedDartProtocolAdapters",
    "ContractTests"
  ],
  "compatibility": "Preserve wire values; unknown/missing values must not trigger playback. No credentials or endpoints.",
  "sensitive": false,
  "featureIds": [
    "FEAT-TV-DEFINE"
  ],
  "testIds": [
    "DEFINE-01",
    "DEFINE-02",
    "DEFINE-05"
  ],
  "defineId": "KEY-MQTTFIELDS-DEVICE_ID",
  "symbol": "MqttFields.DEVICE_ID",
  "kind": "key",
  "value": "deviceId",
  "description": "MqttFields DTO field deviceId; scope is distinct from other DTOs."
}
```

## KEY-MQTTFIELDS-SCREEN_NUMBER

```json
{
  "unit": "none",
  "source": "REQ-20261119-tv-flutter-contract-feature-catalog sections C-D; legacy source baseline 503ce5ae",
  "consumers": [
    "SharedDartProtocolAdapters",
    "ContractTests"
  ],
  "compatibility": "Preserve wire values; unknown/missing values must not trigger playback. No credentials or endpoints.",
  "sensitive": false,
  "featureIds": [
    "FEAT-TV-DEFINE"
  ],
  "testIds": [
    "DEFINE-01",
    "DEFINE-02",
    "DEFINE-05"
  ],
  "defineId": "KEY-MQTTFIELDS-SCREEN_NUMBER",
  "symbol": "MqttFields.SCREEN_NUMBER",
  "kind": "key",
  "value": "screenNumber",
  "description": "MqttFields DTO field screenNumber; scope is distinct from other DTOs."
}
```

## KEY-MQTTFIELDS-PACKAGE_ID

```json
{
  "unit": "none",
  "source": "REQ-20261119-tv-flutter-contract-feature-catalog sections C-D; legacy source baseline 503ce5ae",
  "consumers": [
    "SharedDartProtocolAdapters",
    "ContractTests"
  ],
  "compatibility": "Preserve wire values; unknown/missing values must not trigger playback. No credentials or endpoints.",
  "sensitive": false,
  "featureIds": [
    "FEAT-TV-DEFINE"
  ],
  "testIds": [
    "DEFINE-01",
    "DEFINE-02",
    "DEFINE-05"
  ],
  "defineId": "KEY-MQTTFIELDS-PACKAGE_ID",
  "symbol": "MqttFields.PACKAGE_ID",
  "kind": "key",
  "value": "packageId",
  "description": "MqttFields DTO field packageId; scope is distinct from other DTOs."
}
```

## KEY-MQTTFIELDS-VERSION

```json
{
  "unit": "none",
  "source": "REQ-20261119-tv-flutter-contract-feature-catalog sections C-D; legacy source baseline 503ce5ae",
  "consumers": [
    "SharedDartProtocolAdapters",
    "ContractTests"
  ],
  "compatibility": "Preserve wire values; unknown/missing values must not trigger playback. No credentials or endpoints.",
  "sensitive": false,
  "featureIds": [
    "FEAT-TV-DEFINE"
  ],
  "testIds": [
    "DEFINE-01",
    "DEFINE-02",
    "DEFINE-05"
  ],
  "defineId": "KEY-MQTTFIELDS-VERSION",
  "symbol": "MqttFields.VERSION",
  "kind": "key",
  "value": "version",
  "description": "MqttFields DTO field version; scope is distinct from other DTOs."
}
```

## KEY-MQTTFIELDS-DOWNLOAD_URL

```json
{
  "unit": "none",
  "source": "REQ-20261119-tv-flutter-contract-feature-catalog sections C-D; legacy source baseline 503ce5ae",
  "consumers": [
    "SharedDartProtocolAdapters",
    "ContractTests"
  ],
  "compatibility": "Preserve wire values; unknown/missing values must not trigger playback. No credentials or endpoints.",
  "sensitive": false,
  "featureIds": [
    "FEAT-TV-DEFINE"
  ],
  "testIds": [
    "DEFINE-01",
    "DEFINE-02",
    "DEFINE-05"
  ],
  "defineId": "KEY-MQTTFIELDS-DOWNLOAD_URL",
  "symbol": "MqttFields.DOWNLOAD_URL",
  "kind": "key",
  "value": "downloadUrl",
  "description": "MqttFields DTO field downloadUrl; scope is distinct from other DTOs."
}
```

## KEY-MQTTFIELDS-CHECKSUM

```json
{
  "unit": "none",
  "source": "REQ-20261119-tv-flutter-contract-feature-catalog sections C-D; legacy source baseline 503ce5ae",
  "consumers": [
    "SharedDartProtocolAdapters",
    "ContractTests"
  ],
  "compatibility": "Preserve wire values; unknown/missing values must not trigger playback. No credentials or endpoints.",
  "sensitive": false,
  "featureIds": [
    "FEAT-TV-DEFINE"
  ],
  "testIds": [
    "DEFINE-01",
    "DEFINE-02",
    "DEFINE-05"
  ],
  "defineId": "KEY-MQTTFIELDS-CHECKSUM",
  "symbol": "MqttFields.CHECKSUM",
  "kind": "key",
  "value": "checksum",
  "description": "MqttFields DTO field checksum; scope is distinct from other DTOs."
}
```

## KEY-MQTTFIELDS-SESSION_ID

```json
{
  "unit": "none",
  "source": "REQ-20261119-tv-flutter-contract-feature-catalog sections C-D; legacy source baseline 503ce5ae",
  "consumers": [
    "SharedDartProtocolAdapters",
    "ContractTests"
  ],
  "compatibility": "Preserve wire values; unknown/missing values must not trigger playback. No credentials or endpoints.",
  "sensitive": false,
  "featureIds": [
    "FEAT-TV-DEFINE"
  ],
  "testIds": [
    "DEFINE-01",
    "DEFINE-02",
    "DEFINE-05"
  ],
  "defineId": "KEY-MQTTFIELDS-SESSION_ID",
  "symbol": "MqttFields.SESSION_ID",
  "kind": "key",
  "value": "sessionId",
  "description": "MqttFields DTO field sessionId; scope is distinct from other DTOs."
}
```

## KEY-MQTTFIELDS-STATE

```json
{
  "unit": "none",
  "source": "REQ-20261119-tv-flutter-contract-feature-catalog sections C-D; legacy source baseline 503ce5ae",
  "consumers": [
    "SharedDartProtocolAdapters",
    "ContractTests"
  ],
  "compatibility": "Preserve wire values; unknown/missing values must not trigger playback. No credentials or endpoints.",
  "sensitive": false,
  "featureIds": [
    "FEAT-TV-DEFINE"
  ],
  "testIds": [
    "DEFINE-01",
    "DEFINE-02",
    "DEFINE-05"
  ],
  "defineId": "KEY-MQTTFIELDS-STATE",
  "symbol": "MqttFields.STATE",
  "kind": "key",
  "value": "state",
  "description": "MqttFields DTO field state; scope is distinct from other DTOs."
}
```

## KEY-MQTTFIELDS-SERVER_NOW_MS

```json
{
  "unit": "none",
  "source": "REQ-20261119-tv-flutter-contract-feature-catalog sections C-D; legacy source baseline 503ce5ae",
  "consumers": [
    "SharedDartProtocolAdapters",
    "ContractTests"
  ],
  "compatibility": "Preserve wire values; unknown/missing values must not trigger playback. No credentials or endpoints.",
  "sensitive": false,
  "featureIds": [
    "FEAT-TV-DEFINE"
  ],
  "testIds": [
    "DEFINE-01",
    "DEFINE-02",
    "DEFINE-05"
  ],
  "defineId": "KEY-MQTTFIELDS-SERVER_NOW_MS",
  "symbol": "MqttFields.SERVER_NOW_MS",
  "kind": "key",
  "value": "serverNowMs",
  "description": "MqttFields DTO field serverNowMs; scope is distinct from other DTOs."
}
```

## KEY-MQTTFIELDS-SCHEDULE_ID

```json
{
  "unit": "none",
  "source": "REQ-20261119-tv-flutter-contract-feature-catalog sections C-D; legacy source baseline 503ce5ae",
  "consumers": [
    "SharedDartProtocolAdapters",
    "ContractTests"
  ],
  "compatibility": "Preserve wire values; unknown/missing values must not trigger playback. No credentials or endpoints.",
  "sensitive": false,
  "featureIds": [
    "FEAT-TV-DEFINE"
  ],
  "testIds": [
    "DEFINE-01",
    "DEFINE-02",
    "DEFINE-05"
  ],
  "defineId": "KEY-MQTTFIELDS-SCHEDULE_ID",
  "symbol": "MqttFields.SCHEDULE_ID",
  "kind": "key",
  "value": "scheduleId",
  "description": "MqttFields DTO field scheduleId; scope is distinct from other DTOs."
}
```

## KEY-MQTTFIELDS-COURSE_ID

```json
{
  "unit": "none",
  "source": "REQ-20261119-tv-flutter-contract-feature-catalog sections C-D; legacy source baseline 503ce5ae",
  "consumers": [
    "SharedDartProtocolAdapters",
    "ContractTests"
  ],
  "compatibility": "Preserve wire values; unknown/missing values must not trigger playback. No credentials or endpoints.",
  "sensitive": false,
  "featureIds": [
    "FEAT-TV-DEFINE"
  ],
  "testIds": [
    "DEFINE-01",
    "DEFINE-02",
    "DEFINE-05"
  ],
  "defineId": "KEY-MQTTFIELDS-COURSE_ID",
  "symbol": "MqttFields.COURSE_ID",
  "kind": "key",
  "value": "courseId",
  "description": "MqttFields DTO field courseId; scope is distinct from other DTOs."
}
```

## KEY-MQTTFIELDS-COURSE_NAME

```json
{
  "unit": "none",
  "source": "REQ-20261119-tv-flutter-contract-feature-catalog sections C-D; legacy source baseline 503ce5ae",
  "consumers": [
    "SharedDartProtocolAdapters",
    "ContractTests"
  ],
  "compatibility": "Preserve wire values; unknown/missing values must not trigger playback. No credentials or endpoints.",
  "sensitive": false,
  "featureIds": [
    "FEAT-TV-DEFINE"
  ],
  "testIds": [
    "DEFINE-01",
    "DEFINE-02",
    "DEFINE-05"
  ],
  "defineId": "KEY-MQTTFIELDS-COURSE_NAME",
  "symbol": "MqttFields.COURSE_NAME",
  "kind": "key",
  "value": "courseName",
  "description": "MqttFields DTO field courseName; scope is distinct from other DTOs."
}
```

## KEY-MQTTFIELDS-PLAYBACK_SESSION_ID

```json
{
  "unit": "none",
  "source": "REQ-20261119-tv-flutter-contract-feature-catalog sections C-D; legacy source baseline 503ce5ae",
  "consumers": [
    "SharedDartProtocolAdapters",
    "ContractTests"
  ],
  "compatibility": "Preserve wire values; unknown/missing values must not trigger playback. No credentials or endpoints.",
  "sensitive": false,
  "featureIds": [
    "FEAT-TV-DEFINE"
  ],
  "testIds": [
    "DEFINE-01",
    "DEFINE-02",
    "DEFINE-05"
  ],
  "defineId": "KEY-MQTTFIELDS-PLAYBACK_SESSION_ID",
  "symbol": "MqttFields.PLAYBACK_SESSION_ID",
  "kind": "key",
  "value": "playbackSessionId",
  "description": "MqttFields DTO field playbackSessionId; scope is distinct from other DTOs."
}
```

## KEY-MQTTFIELDS-COURSE_PLAN

```json
{
  "unit": "none",
  "source": "REQ-20261119-tv-flutter-contract-feature-catalog sections C-D; legacy source baseline 503ce5ae",
  "consumers": [
    "SharedDartProtocolAdapters",
    "ContractTests"
  ],
  "compatibility": "Preserve wire values; unknown/missing values must not trigger playback. No credentials or endpoints.",
  "sensitive": false,
  "featureIds": [
    "FEAT-TV-DEFINE"
  ],
  "testIds": [
    "DEFINE-01",
    "DEFINE-02",
    "DEFINE-05"
  ],
  "defineId": "KEY-MQTTFIELDS-COURSE_PLAN",
  "symbol": "MqttFields.COURSE_PLAN",
  "kind": "key",
  "value": "coursePlan",
  "description": "MqttFields DTO field coursePlan; scope is distinct from other DTOs."
}
```

## KEY-MQTTFIELDS-SCHEDULED_START_AT_MS

```json
{
  "unit": "none",
  "source": "REQ-20261119-tv-flutter-contract-feature-catalog sections C-D; legacy source baseline 503ce5ae",
  "consumers": [
    "SharedDartProtocolAdapters",
    "ContractTests"
  ],
  "compatibility": "Preserve wire values; unknown/missing values must not trigger playback. No credentials or endpoints.",
  "sensitive": false,
  "featureIds": [
    "FEAT-TV-DEFINE"
  ],
  "testIds": [
    "DEFINE-01",
    "DEFINE-02",
    "DEFINE-05"
  ],
  "defineId": "KEY-MQTTFIELDS-SCHEDULED_START_AT_MS",
  "symbol": "MqttFields.SCHEDULED_START_AT_MS",
  "kind": "key",
  "value": "scheduledStartAtMs",
  "description": "MqttFields DTO field scheduledStartAtMs; scope is distinct from other DTOs."
}
```

## KEY-MQTTFIELDS-BUNDLE_CHECKSUM

```json
{
  "unit": "none",
  "source": "REQ-20261119-tv-flutter-contract-feature-catalog sections C-D; legacy source baseline 503ce5ae",
  "consumers": [
    "SharedDartProtocolAdapters",
    "ContractTests"
  ],
  "compatibility": "Preserve wire values; unknown/missing values must not trigger playback. No credentials or endpoints.",
  "sensitive": false,
  "featureIds": [
    "FEAT-TV-DEFINE"
  ],
  "testIds": [
    "DEFINE-01",
    "DEFINE-02",
    "DEFINE-05"
  ],
  "defineId": "KEY-MQTTFIELDS-BUNDLE_CHECKSUM",
  "symbol": "MqttFields.BUNDLE_CHECKSUM",
  "kind": "key",
  "value": "bundleChecksum",
  "description": "MqttFields DTO field bundleChecksum; scope is distinct from other DTOs."
}
```

## KEY-MQTTFIELDS-PLAYBACK_START_AT_MS

```json
{
  "unit": "none",
  "source": "REQ-20261119-tv-flutter-contract-feature-catalog sections C-D; legacy source baseline 503ce5ae",
  "consumers": [
    "SharedDartProtocolAdapters",
    "ContractTests"
  ],
  "compatibility": "Preserve wire values; unknown/missing values must not trigger playback. No credentials or endpoints.",
  "sensitive": false,
  "featureIds": [
    "FEAT-TV-DEFINE"
  ],
  "testIds": [
    "DEFINE-01",
    "DEFINE-02",
    "DEFINE-05"
  ],
  "defineId": "KEY-MQTTFIELDS-PLAYBACK_START_AT_MS",
  "symbol": "MqttFields.PLAYBACK_START_AT_MS",
  "kind": "key",
  "value": "playbackStartAtMs",
  "description": "MqttFields DTO field playbackStartAtMs; scope is distinct from other DTOs."
}
```

## KEY-MQTTFIELDS-PAUSED_AT_MS

```json
{
  "unit": "none",
  "source": "REQ-20261119-tv-flutter-contract-feature-catalog sections C-D; legacy source baseline 503ce5ae",
  "consumers": [
    "SharedDartProtocolAdapters",
    "ContractTests"
  ],
  "compatibility": "Preserve wire values; unknown/missing values must not trigger playback. No credentials or endpoints.",
  "sensitive": false,
  "featureIds": [
    "FEAT-TV-DEFINE"
  ],
  "testIds": [
    "DEFINE-01",
    "DEFINE-02",
    "DEFINE-05"
  ],
  "defineId": "KEY-MQTTFIELDS-PAUSED_AT_MS",
  "symbol": "MqttFields.PAUSED_AT_MS",
  "kind": "key",
  "value": "pausedAtMs",
  "description": "MqttFields DTO field pausedAtMs; scope is distinct from other DTOs."
}
```

## KEY-MQTTFIELDS-RESUMED_AT_MS

```json
{
  "unit": "none",
  "source": "REQ-20261119-tv-flutter-contract-feature-catalog sections C-D; legacy source baseline 503ce5ae",
  "consumers": [
    "SharedDartProtocolAdapters",
    "ContractTests"
  ],
  "compatibility": "Preserve wire values; unknown/missing values must not trigger playback. No credentials or endpoints.",
  "sensitive": false,
  "featureIds": [
    "FEAT-TV-DEFINE"
  ],
  "testIds": [
    "DEFINE-01",
    "DEFINE-02",
    "DEFINE-05"
  ],
  "defineId": "KEY-MQTTFIELDS-RESUMED_AT_MS",
  "symbol": "MqttFields.RESUMED_AT_MS",
  "kind": "key",
  "value": "resumedAtMs",
  "description": "MqttFields DTO field resumedAtMs; scope is distinct from other DTOs."
}
```

## KEY-MQTTFIELDS-PAIR_TOKEN

```json
{
  "unit": "none",
  "source": "REQ-20261119-tv-flutter-contract-feature-catalog sections C-D; legacy source baseline 503ce5ae",
  "consumers": [
    "SharedDartProtocolAdapters",
    "ContractTests"
  ],
  "compatibility": "Preserve wire values; unknown/missing values must not trigger playback. No credentials or endpoints.",
  "sensitive": false,
  "featureIds": [
    "FEAT-TV-DEFINE"
  ],
  "testIds": [
    "DEFINE-01",
    "DEFINE-02",
    "DEFINE-05"
  ],
  "defineId": "KEY-MQTTFIELDS-PAIR_TOKEN",
  "symbol": "MqttFields.PAIR_TOKEN",
  "kind": "key",
  "value": "pairToken",
  "description": "MqttFields DTO field pairToken; scope is distinct from other DTOs."
}
```

## KEY-MQTTFIELDS-COMMAND_ID

```json
{
  "unit": "none",
  "source": "REQ-20261119-tv-flutter-contract-feature-catalog sections C-D; legacy source baseline 503ce5ae",
  "consumers": [
    "SharedDartProtocolAdapters",
    "ContractTests"
  ],
  "compatibility": "Preserve wire values; unknown/missing values must not trigger playback. No credentials or endpoints.",
  "sensitive": false,
  "featureIds": [
    "FEAT-TV-DEFINE"
  ],
  "testIds": [
    "DEFINE-01",
    "DEFINE-02",
    "DEFINE-05"
  ],
  "defineId": "KEY-MQTTFIELDS-COMMAND_ID",
  "symbol": "MqttFields.COMMAND_ID",
  "kind": "key",
  "value": "commandId",
  "description": "MqttFields DTO field commandId; scope is distinct from other DTOs."
}
```

## KEY-MQTTFIELDS-LAST_COMMAND_ID

```json
{
  "unit": "none",
  "source": "REQ-20261119-tv-flutter-contract-feature-catalog sections C-D; legacy source baseline 503ce5ae",
  "consumers": [
    "SharedDartProtocolAdapters",
    "ContractTests"
  ],
  "compatibility": "Preserve wire values; unknown/missing values must not trigger playback. No credentials or endpoints.",
  "sensitive": false,
  "featureIds": [
    "FEAT-TV-DEFINE"
  ],
  "testIds": [
    "DEFINE-01",
    "DEFINE-02",
    "DEFINE-05"
  ],
  "defineId": "KEY-MQTTFIELDS-LAST_COMMAND_ID",
  "symbol": "MqttFields.LAST_COMMAND_ID",
  "kind": "key",
  "value": "lastCommandId",
  "description": "MqttFields DTO field lastCommandId; scope is distinct from other DTOs."
}
```

## KEY-MQTTFIELDS-TIMELINE

```json
{
  "unit": "none",
  "source": "REQ-20261119-tv-flutter-contract-feature-catalog sections C-D; legacy source baseline 503ce5ae",
  "consumers": [
    "SharedDartProtocolAdapters",
    "ContractTests"
  ],
  "compatibility": "Preserve wire values; unknown/missing values must not trigger playback. No credentials or endpoints.",
  "sensitive": false,
  "featureIds": [
    "FEAT-TV-DEFINE"
  ],
  "testIds": [
    "DEFINE-01",
    "DEFINE-02",
    "DEFINE-05"
  ],
  "defineId": "KEY-MQTTFIELDS-TIMELINE",
  "symbol": "MqttFields.TIMELINE",
  "kind": "key",
  "value": "timeline",
  "description": "MqttFields DTO field timeline; scope is distinct from other DTOs."
}
```

## KEY-SCREENSTATUSFIELDS-ACCOUNT_NAMESPACE

```json
{
  "unit": "none",
  "source": "REQ-20261119-tv-flutter-contract-feature-catalog sections C-D; legacy source baseline 503ce5ae",
  "consumers": [
    "SharedDartProtocolAdapters",
    "ContractTests"
  ],
  "compatibility": "Preserve wire values; unknown/missing values must not trigger playback. No credentials or endpoints.",
  "sensitive": false,
  "featureIds": [
    "FEAT-TV-DEFINE"
  ],
  "testIds": [
    "DEFINE-01",
    "DEFINE-02",
    "DEFINE-05"
  ],
  "defineId": "KEY-SCREENSTATUSFIELDS-ACCOUNT_NAMESPACE",
  "symbol": "ScreenStatusFields.ACCOUNT_NAMESPACE",
  "kind": "key",
  "value": "accountNamespace",
  "description": "ScreenStatusFields DTO field accountNamespace; scope is distinct from other DTOs."
}
```

## KEY-SCREENSTATUSFIELDS-DEVICE_ID

```json
{
  "unit": "none",
  "source": "REQ-20261119-tv-flutter-contract-feature-catalog sections C-D; legacy source baseline 503ce5ae",
  "consumers": [
    "SharedDartProtocolAdapters",
    "ContractTests"
  ],
  "compatibility": "Preserve wire values; unknown/missing values must not trigger playback. No credentials or endpoints.",
  "sensitive": false,
  "featureIds": [
    "FEAT-TV-DEFINE"
  ],
  "testIds": [
    "DEFINE-01",
    "DEFINE-02",
    "DEFINE-05"
  ],
  "defineId": "KEY-SCREENSTATUSFIELDS-DEVICE_ID",
  "symbol": "ScreenStatusFields.DEVICE_ID",
  "kind": "key",
  "value": "deviceId",
  "description": "ScreenStatusFields DTO field deviceId; scope is distinct from other DTOs."
}
```

## KEY-SCREENSTATUSFIELDS-SCREEN_NUMBER

```json
{
  "unit": "none",
  "source": "REQ-20261119-tv-flutter-contract-feature-catalog sections C-D; legacy source baseline 503ce5ae",
  "consumers": [
    "SharedDartProtocolAdapters",
    "ContractTests"
  ],
  "compatibility": "Preserve wire values; unknown/missing values must not trigger playback. No credentials or endpoints.",
  "sensitive": false,
  "featureIds": [
    "FEAT-TV-DEFINE"
  ],
  "testIds": [
    "DEFINE-01",
    "DEFINE-02",
    "DEFINE-05"
  ],
  "defineId": "KEY-SCREENSTATUSFIELDS-SCREEN_NUMBER",
  "symbol": "ScreenStatusFields.SCREEN_NUMBER",
  "kind": "key",
  "value": "screenNumber",
  "description": "ScreenStatusFields DTO field screenNumber; scope is distinct from other DTOs."
}
```

## KEY-SCREENSTATUSFIELDS-PAIR_TOKEN

```json
{
  "unit": "none",
  "source": "REQ-20261119-tv-flutter-contract-feature-catalog sections C-D; legacy source baseline 503ce5ae",
  "consumers": [
    "SharedDartProtocolAdapters",
    "ContractTests"
  ],
  "compatibility": "Preserve wire values; unknown/missing values must not trigger playback. No credentials or endpoints.",
  "sensitive": false,
  "featureIds": [
    "FEAT-TV-DEFINE"
  ],
  "testIds": [
    "DEFINE-01",
    "DEFINE-02",
    "DEFINE-05"
  ],
  "defineId": "KEY-SCREENSTATUSFIELDS-PAIR_TOKEN",
  "symbol": "ScreenStatusFields.PAIR_TOKEN",
  "kind": "key",
  "value": "pairToken",
  "description": "ScreenStatusFields DTO field pairToken; scope is distinct from other DTOs."
}
```

## KEY-SCREENSTATUSFIELDS-MQTT_CLIENT_ID

```json
{
  "unit": "none",
  "source": "REQ-20261119-tv-flutter-contract-feature-catalog sections C-D; legacy source baseline 503ce5ae",
  "consumers": [
    "SharedDartProtocolAdapters",
    "ContractTests"
  ],
  "compatibility": "Preserve wire values; unknown/missing values must not trigger playback. No credentials or endpoints.",
  "sensitive": false,
  "featureIds": [
    "FEAT-TV-DEFINE"
  ],
  "testIds": [
    "DEFINE-01",
    "DEFINE-02",
    "DEFINE-05"
  ],
  "defineId": "KEY-SCREENSTATUSFIELDS-MQTT_CLIENT_ID",
  "symbol": "ScreenStatusFields.MQTT_CLIENT_ID",
  "kind": "key",
  "value": "mqttClientId",
  "description": "ScreenStatusFields DTO field mqttClientId; scope is distinct from other DTOs."
}
```

## KEY-SCREENSTATUSFIELDS-APP_VERSION

```json
{
  "unit": "none",
  "source": "REQ-20261119-tv-flutter-contract-feature-catalog sections C-D; legacy source baseline 503ce5ae",
  "consumers": [
    "SharedDartProtocolAdapters",
    "ContractTests"
  ],
  "compatibility": "Preserve wire values; unknown/missing values must not trigger playback. No credentials or endpoints.",
  "sensitive": false,
  "featureIds": [
    "FEAT-TV-DEFINE"
  ],
  "testIds": [
    "DEFINE-01",
    "DEFINE-02",
    "DEFINE-05"
  ],
  "defineId": "KEY-SCREENSTATUSFIELDS-APP_VERSION",
  "symbol": "ScreenStatusFields.APP_VERSION",
  "kind": "key",
  "value": "appVersion",
  "description": "ScreenStatusFields DTO field appVersion; scope is distinct from other DTOs."
}
```

## KEY-SCREENSTATUSFIELDS-PLAYBACK_STATE

```json
{
  "unit": "none",
  "source": "REQ-20261119-tv-flutter-contract-feature-catalog sections C-D; legacy source baseline 503ce5ae",
  "consumers": [
    "SharedDartProtocolAdapters",
    "ContractTests"
  ],
  "compatibility": "Preserve wire values; unknown/missing values must not trigger playback. No credentials or endpoints.",
  "sensitive": false,
  "featureIds": [
    "FEAT-TV-DEFINE"
  ],
  "testIds": [
    "DEFINE-01",
    "DEFINE-02",
    "DEFINE-05"
  ],
  "defineId": "KEY-SCREENSTATUSFIELDS-PLAYBACK_STATE",
  "symbol": "ScreenStatusFields.PLAYBACK_STATE",
  "kind": "key",
  "value": "playbackState",
  "description": "ScreenStatusFields DTO field playbackState; scope is distinct from other DTOs."
}
```

## KEY-SCREENSTATUSFIELDS-ACTIVE_SCHEDULE_ID

```json
{
  "unit": "none",
  "source": "REQ-20261119-tv-flutter-contract-feature-catalog sections C-D; legacy source baseline 503ce5ae",
  "consumers": [
    "SharedDartProtocolAdapters",
    "ContractTests"
  ],
  "compatibility": "Preserve wire values; unknown/missing values must not trigger playback. No credentials or endpoints.",
  "sensitive": false,
  "featureIds": [
    "FEAT-TV-DEFINE"
  ],
  "testIds": [
    "DEFINE-01",
    "DEFINE-02",
    "DEFINE-05"
  ],
  "defineId": "KEY-SCREENSTATUSFIELDS-ACTIVE_SCHEDULE_ID",
  "symbol": "ScreenStatusFields.ACTIVE_SCHEDULE_ID",
  "kind": "key",
  "value": "activeScheduleId",
  "description": "ScreenStatusFields DTO field activeScheduleId; scope is distinct from other DTOs."
}
```

## KEY-SCREENSTATUSFIELDS-PREVIEW_MODE

```json
{
  "unit": "none",
  "source": "REQ-20261119-tv-flutter-contract-feature-catalog sections C-D; legacy source baseline 503ce5ae",
  "consumers": [
    "SharedDartProtocolAdapters",
    "ContractTests"
  ],
  "compatibility": "Preserve wire values; unknown/missing values must not trigger playback. No credentials or endpoints.",
  "sensitive": false,
  "featureIds": [
    "FEAT-TV-DEFINE"
  ],
  "testIds": [
    "DEFINE-01",
    "DEFINE-02",
    "DEFINE-05"
  ],
  "defineId": "KEY-SCREENSTATUSFIELDS-PREVIEW_MODE",
  "symbol": "ScreenStatusFields.PREVIEW_MODE",
  "kind": "key",
  "value": "previewMode",
  "description": "ScreenStatusFields DTO field previewMode; scope is distinct from other DTOs."
}
```

## KEY-SCREENSTATUSFIELDS-PLAYBACK_SESSION_ID

```json
{
  "unit": "none",
  "source": "REQ-20261119-tv-flutter-contract-feature-catalog sections C-D; legacy source baseline 503ce5ae",
  "consumers": [
    "SharedDartProtocolAdapters",
    "ContractTests"
  ],
  "compatibility": "Preserve wire values; unknown/missing values must not trigger playback. No credentials or endpoints.",
  "sensitive": false,
  "featureIds": [
    "FEAT-TV-DEFINE"
  ],
  "testIds": [
    "DEFINE-01",
    "DEFINE-02",
    "DEFINE-05"
  ],
  "defineId": "KEY-SCREENSTATUSFIELDS-PLAYBACK_SESSION_ID",
  "symbol": "ScreenStatusFields.PLAYBACK_SESSION_ID",
  "kind": "key",
  "value": "playbackSessionId",
  "description": "ScreenStatusFields DTO field playbackSessionId; scope is distinct from other DTOs."
}
```

## KEY-SCREENSTATUSFIELDS-SESSION_VERSION

```json
{
  "unit": "none",
  "source": "REQ-20261119-tv-flutter-contract-feature-catalog sections C-D; legacy source baseline 503ce5ae",
  "consumers": [
    "SharedDartProtocolAdapters",
    "ContractTests"
  ],
  "compatibility": "Preserve wire values; unknown/missing values must not trigger playback. No credentials or endpoints.",
  "sensitive": false,
  "featureIds": [
    "FEAT-TV-DEFINE"
  ],
  "testIds": [
    "DEFINE-01",
    "DEFINE-02",
    "DEFINE-05"
  ],
  "defineId": "KEY-SCREENSTATUSFIELDS-SESSION_VERSION",
  "symbol": "ScreenStatusFields.SESSION_VERSION",
  "kind": "key",
  "value": "sessionVersion",
  "description": "ScreenStatusFields DTO field sessionVersion; scope is distinct from other DTOs."
}
```

## KEY-SCREENSTATUSFIELDS-BUNDLE_CHECKSUM

```json
{
  "unit": "none",
  "source": "REQ-20261119-tv-flutter-contract-feature-catalog sections C-D; legacy source baseline 503ce5ae",
  "consumers": [
    "SharedDartProtocolAdapters",
    "ContractTests"
  ],
  "compatibility": "Preserve wire values; unknown/missing values must not trigger playback. No credentials or endpoints.",
  "sensitive": false,
  "featureIds": [
    "FEAT-TV-DEFINE"
  ],
  "testIds": [
    "DEFINE-01",
    "DEFINE-02",
    "DEFINE-05"
  ],
  "defineId": "KEY-SCREENSTATUSFIELDS-BUNDLE_CHECKSUM",
  "symbol": "ScreenStatusFields.BUNDLE_CHECKSUM",
  "kind": "key",
  "value": "bundleChecksum",
  "description": "ScreenStatusFields DTO field bundleChecksum; scope is distinct from other DTOs."
}
```

## KEY-SCREENSTATUSFIELDS-PLAYBACK_ELAPSED_MS

```json
{
  "unit": "none",
  "source": "REQ-20261119-tv-flutter-contract-feature-catalog sections C-D; legacy source baseline 503ce5ae",
  "consumers": [
    "SharedDartProtocolAdapters",
    "ContractTests"
  ],
  "compatibility": "Preserve wire values; unknown/missing values must not trigger playback. No credentials or endpoints.",
  "sensitive": false,
  "featureIds": [
    "FEAT-TV-DEFINE"
  ],
  "testIds": [
    "DEFINE-01",
    "DEFINE-02",
    "DEFINE-05"
  ],
  "defineId": "KEY-SCREENSTATUSFIELDS-PLAYBACK_ELAPSED_MS",
  "symbol": "ScreenStatusFields.PLAYBACK_ELAPSED_MS",
  "kind": "key",
  "value": "playbackElapsedMs",
  "description": "ScreenStatusFields DTO field playbackElapsedMs; scope is distinct from other DTOs."
}
```

## KEY-SCREENSTATUSFIELDS-UPDATE_STATE

```json
{
  "unit": "none",
  "source": "REQ-20261119-tv-flutter-contract-feature-catalog sections C-D; legacy source baseline 503ce5ae",
  "consumers": [
    "SharedDartProtocolAdapters",
    "ContractTests"
  ],
  "compatibility": "Preserve wire values; unknown/missing values must not trigger playback. No credentials or endpoints.",
  "sensitive": false,
  "featureIds": [
    "FEAT-TV-DEFINE"
  ],
  "testIds": [
    "DEFINE-01",
    "DEFINE-02",
    "DEFINE-05"
  ],
  "defineId": "KEY-SCREENSTATUSFIELDS-UPDATE_STATE",
  "symbol": "ScreenStatusFields.UPDATE_STATE",
  "kind": "key",
  "value": "updateState",
  "description": "ScreenStatusFields DTO field updateState; scope is distinct from other DTOs."
}
```

## KEY-SCREENSTATUSFIELDS-UPDATE_TARGET_VERSION

```json
{
  "unit": "none",
  "source": "REQ-20261119-tv-flutter-contract-feature-catalog sections C-D; legacy source baseline 503ce5ae",
  "consumers": [
    "SharedDartProtocolAdapters",
    "ContractTests"
  ],
  "compatibility": "Preserve wire values; unknown/missing values must not trigger playback. No credentials or endpoints.",
  "sensitive": false,
  "featureIds": [
    "FEAT-TV-DEFINE"
  ],
  "testIds": [
    "DEFINE-01",
    "DEFINE-02",
    "DEFINE-05"
  ],
  "defineId": "KEY-SCREENSTATUSFIELDS-UPDATE_TARGET_VERSION",
  "symbol": "ScreenStatusFields.UPDATE_TARGET_VERSION",
  "kind": "key",
  "value": "updateTargetVersion",
  "description": "ScreenStatusFields DTO field updateTargetVersion; scope is distinct from other DTOs."
}
```

## KEY-SCREENSTATUSFIELDS-UPDATE_PROGRESS_PERCENT

```json
{
  "unit": "none",
  "source": "REQ-20261119-tv-flutter-contract-feature-catalog sections C-D; legacy source baseline 503ce5ae",
  "consumers": [
    "SharedDartProtocolAdapters",
    "ContractTests"
  ],
  "compatibility": "Preserve wire values; unknown/missing values must not trigger playback. No credentials or endpoints.",
  "sensitive": false,
  "featureIds": [
    "FEAT-TV-DEFINE"
  ],
  "testIds": [
    "DEFINE-01",
    "DEFINE-02",
    "DEFINE-05"
  ],
  "defineId": "KEY-SCREENSTATUSFIELDS-UPDATE_PROGRESS_PERCENT",
  "symbol": "ScreenStatusFields.UPDATE_PROGRESS_PERCENT",
  "kind": "key",
  "value": "updateProgressPercent",
  "description": "ScreenStatusFields DTO field updateProgressPercent; scope is distinct from other DTOs."
}
```

## KEY-SCREENSTATUSFIELDS-UPDATE_MESSAGE

```json
{
  "unit": "none",
  "source": "REQ-20261119-tv-flutter-contract-feature-catalog sections C-D; legacy source baseline 503ce5ae",
  "consumers": [
    "SharedDartProtocolAdapters",
    "ContractTests"
  ],
  "compatibility": "Preserve wire values; unknown/missing values must not trigger playback. No credentials or endpoints.",
  "sensitive": false,
  "featureIds": [
    "FEAT-TV-DEFINE"
  ],
  "testIds": [
    "DEFINE-01",
    "DEFINE-02",
    "DEFINE-05"
  ],
  "defineId": "KEY-SCREENSTATUSFIELDS-UPDATE_MESSAGE",
  "symbol": "ScreenStatusFields.UPDATE_MESSAGE",
  "kind": "key",
  "value": "updateMessage",
  "description": "ScreenStatusFields DTO field updateMessage; scope is distinct from other DTOs."
}
```

## KEY-SCREENSTATUSFIELDS-CACHE_BYTES

```json
{
  "unit": "none",
  "source": "REQ-20261119-tv-flutter-contract-feature-catalog sections C-D; legacy source baseline 503ce5ae",
  "consumers": [
    "SharedDartProtocolAdapters",
    "ContractTests"
  ],
  "compatibility": "Preserve wire values; unknown/missing values must not trigger playback. No credentials or endpoints.",
  "sensitive": false,
  "featureIds": [
    "FEAT-TV-DEFINE"
  ],
  "testIds": [
    "DEFINE-01",
    "DEFINE-02",
    "DEFINE-05"
  ],
  "defineId": "KEY-SCREENSTATUSFIELDS-CACHE_BYTES",
  "symbol": "ScreenStatusFields.CACHE_BYTES",
  "kind": "key",
  "value": "cacheBytes",
  "description": "ScreenStatusFields DTO field cacheBytes; scope is distinct from other DTOs."
}
```

## KEY-SCREENSTATUSFIELDS-CACHE_FILE_COUNT

```json
{
  "unit": "none",
  "source": "REQ-20261119-tv-flutter-contract-feature-catalog sections C-D; legacy source baseline 503ce5ae",
  "consumers": [
    "SharedDartProtocolAdapters",
    "ContractTests"
  ],
  "compatibility": "Preserve wire values; unknown/missing values must not trigger playback. No credentials or endpoints.",
  "sensitive": false,
  "featureIds": [
    "FEAT-TV-DEFINE"
  ],
  "testIds": [
    "DEFINE-01",
    "DEFINE-02",
    "DEFINE-05"
  ],
  "defineId": "KEY-SCREENSTATUSFIELDS-CACHE_FILE_COUNT",
  "symbol": "ScreenStatusFields.CACHE_FILE_COUNT",
  "kind": "key",
  "value": "cacheFileCount",
  "description": "ScreenStatusFields DTO field cacheFileCount; scope is distinct from other DTOs."
}
```

## KEY-SCREENSTATUSFIELDS-CACHE_UPDATED_AT

```json
{
  "unit": "none",
  "source": "REQ-20261119-tv-flutter-contract-feature-catalog sections C-D; legacy source baseline 503ce5ae",
  "consumers": [
    "SharedDartProtocolAdapters",
    "ContractTests"
  ],
  "compatibility": "Preserve wire values; unknown/missing values must not trigger playback. No credentials or endpoints.",
  "sensitive": false,
  "featureIds": [
    "FEAT-TV-DEFINE"
  ],
  "testIds": [
    "DEFINE-01",
    "DEFINE-02",
    "DEFINE-05"
  ],
  "defineId": "KEY-SCREENSTATUSFIELDS-CACHE_UPDATED_AT",
  "symbol": "ScreenStatusFields.CACHE_UPDATED_AT",
  "kind": "key",
  "value": "cacheUpdatedAt",
  "description": "ScreenStatusFields DTO field cacheUpdatedAt; scope is distinct from other DTOs."
}
```

## KEY-SCREENSTATUSFIELDS-PLATFORM

```json
{
  "unit": "none",
  "source": "REQ-20261119-tv-flutter-contract-feature-catalog sections C-D; legacy source baseline 503ce5ae",
  "consumers": [
    "SharedDartProtocolAdapters",
    "ContractTests"
  ],
  "compatibility": "Preserve wire values; unknown/missing values must not trigger playback. No credentials or endpoints.",
  "sensitive": false,
  "featureIds": [
    "FEAT-TV-DEFINE"
  ],
  "testIds": [
    "DEFINE-01",
    "DEFINE-02",
    "DEFINE-05"
  ],
  "defineId": "KEY-SCREENSTATUSFIELDS-PLATFORM",
  "symbol": "ScreenStatusFields.PLATFORM",
  "kind": "key",
  "value": "platform",
  "description": "ScreenStatusFields DTO field platform; scope is distinct from other DTOs."
}
```

## KEY-CURRENTFIELDS-DATA

```json
{
  "unit": "none",
  "source": "REQ-20261119-tv-flutter-contract-feature-catalog sections C-D; legacy source baseline 503ce5ae",
  "consumers": [
    "SharedDartProtocolAdapters",
    "ContractTests"
  ],
  "compatibility": "Preserve wire values; unknown/missing values must not trigger playback. No credentials or endpoints.",
  "sensitive": false,
  "featureIds": [
    "FEAT-TV-DEFINE"
  ],
  "testIds": [
    "DEFINE-01",
    "DEFINE-02",
    "DEFINE-05"
  ],
  "defineId": "KEY-CURRENTFIELDS-DATA",
  "symbol": "CurrentFields.DATA",
  "kind": "key",
  "value": "data",
  "description": "CurrentFields DTO field data; scope is distinct from other DTOs."
}
```

## KEY-CURRENTFIELDS-SESSION

```json
{
  "unit": "none",
  "source": "REQ-20261119-tv-flutter-contract-feature-catalog sections C-D; legacy source baseline 503ce5ae",
  "consumers": [
    "SharedDartProtocolAdapters",
    "ContractTests"
  ],
  "compatibility": "Preserve wire values; unknown/missing values must not trigger playback. No credentials or endpoints.",
  "sensitive": false,
  "featureIds": [
    "FEAT-TV-DEFINE"
  ],
  "testIds": [
    "DEFINE-01",
    "DEFINE-02",
    "DEFINE-05"
  ],
  "defineId": "KEY-CURRENTFIELDS-SESSION",
  "symbol": "CurrentFields.SESSION",
  "kind": "key",
  "value": "session",
  "description": "CurrentFields DTO field session; scope is distinct from other DTOs."
}
```

## KEY-CURRENTFIELDS-SERVER_NOW_MS

```json
{
  "unit": "none",
  "source": "REQ-20261119-tv-flutter-contract-feature-catalog sections C-D; legacy source baseline 503ce5ae",
  "consumers": [
    "SharedDartProtocolAdapters",
    "ContractTests"
  ],
  "compatibility": "Preserve wire values; unknown/missing values must not trigger playback. No credentials or endpoints.",
  "sensitive": false,
  "featureIds": [
    "FEAT-TV-DEFINE"
  ],
  "testIds": [
    "DEFINE-01",
    "DEFINE-02",
    "DEFINE-05"
  ],
  "defineId": "KEY-CURRENTFIELDS-SERVER_NOW_MS",
  "symbol": "CurrentFields.SERVER_NOW_MS",
  "kind": "key",
  "value": "serverNowMs",
  "description": "CurrentFields DTO field serverNowMs; scope is distinct from other DTOs."
}
```

## KEY-CURRENTFIELDS-ID

```json
{
  "unit": "none",
  "source": "REQ-20261119-tv-flutter-contract-feature-catalog sections C-D; legacy source baseline 503ce5ae",
  "consumers": [
    "SharedDartProtocolAdapters",
    "ContractTests"
  ],
  "compatibility": "Preserve wire values; unknown/missing values must not trigger playback. No credentials or endpoints.",
  "sensitive": false,
  "featureIds": [
    "FEAT-TV-DEFINE"
  ],
  "testIds": [
    "DEFINE-01",
    "DEFINE-02",
    "DEFINE-05"
  ],
  "defineId": "KEY-CURRENTFIELDS-ID",
  "symbol": "CurrentFields.ID",
  "kind": "key",
  "value": "id",
  "description": "CurrentFields DTO field id; scope is distinct from other DTOs."
}
```

## KEY-CURRENTFIELDS-SESSION_ID

```json
{
  "unit": "none",
  "source": "REQ-20261119-tv-flutter-contract-feature-catalog sections C-D; legacy source baseline 503ce5ae",
  "consumers": [
    "SharedDartProtocolAdapters",
    "ContractTests"
  ],
  "compatibility": "Preserve wire values; unknown/missing values must not trigger playback. No credentials or endpoints.",
  "sensitive": false,
  "featureIds": [
    "FEAT-TV-DEFINE"
  ],
  "testIds": [
    "DEFINE-01",
    "DEFINE-02",
    "DEFINE-05"
  ],
  "defineId": "KEY-CURRENTFIELDS-SESSION_ID",
  "symbol": "CurrentFields.SESSION_ID",
  "kind": "key",
  "value": "sessionId",
  "description": "CurrentFields DTO field sessionId; scope is distinct from other DTOs."
}
```

## KEY-CURRENTFIELDS-STATE

```json
{
  "unit": "none",
  "source": "REQ-20261119-tv-flutter-contract-feature-catalog sections C-D; legacy source baseline 503ce5ae",
  "consumers": [
    "SharedDartProtocolAdapters",
    "ContractTests"
  ],
  "compatibility": "Preserve wire values; unknown/missing values must not trigger playback. No credentials or endpoints.",
  "sensitive": false,
  "featureIds": [
    "FEAT-TV-DEFINE"
  ],
  "testIds": [
    "DEFINE-01",
    "DEFINE-02",
    "DEFINE-05"
  ],
  "defineId": "KEY-CURRENTFIELDS-STATE",
  "symbol": "CurrentFields.STATE",
  "kind": "key",
  "value": "state",
  "description": "CurrentFields DTO field state; scope is distinct from other DTOs."
}
```

## KEY-CURRENTFIELDS-VERSION

```json
{
  "unit": "none",
  "source": "REQ-20261119-tv-flutter-contract-feature-catalog sections C-D; legacy source baseline 503ce5ae",
  "consumers": [
    "SharedDartProtocolAdapters",
    "ContractTests"
  ],
  "compatibility": "Preserve wire values; unknown/missing values must not trigger playback. No credentials or endpoints.",
  "sensitive": false,
  "featureIds": [
    "FEAT-TV-DEFINE"
  ],
  "testIds": [
    "DEFINE-01",
    "DEFINE-02",
    "DEFINE-05"
  ],
  "defineId": "KEY-CURRENTFIELDS-VERSION",
  "symbol": "CurrentFields.VERSION",
  "kind": "key",
  "value": "version",
  "description": "CurrentFields DTO field version; scope is distinct from other DTOs."
}
```

## KEY-CURRENTFIELDS-SCHEDULE_ID

```json
{
  "unit": "none",
  "source": "REQ-20261119-tv-flutter-contract-feature-catalog sections C-D; legacy source baseline 503ce5ae",
  "consumers": [
    "SharedDartProtocolAdapters",
    "ContractTests"
  ],
  "compatibility": "Preserve wire values; unknown/missing values must not trigger playback. No credentials or endpoints.",
  "sensitive": false,
  "featureIds": [
    "FEAT-TV-DEFINE"
  ],
  "testIds": [
    "DEFINE-01",
    "DEFINE-02",
    "DEFINE-05"
  ],
  "defineId": "KEY-CURRENTFIELDS-SCHEDULE_ID",
  "symbol": "CurrentFields.SCHEDULE_ID",
  "kind": "key",
  "value": "scheduleId",
  "description": "CurrentFields DTO field scheduleId; scope is distinct from other DTOs."
}
```

## KEY-CURRENTFIELDS-COURSE_ID

```json
{
  "unit": "none",
  "source": "REQ-20261119-tv-flutter-contract-feature-catalog sections C-D; legacy source baseline 503ce5ae",
  "consumers": [
    "SharedDartProtocolAdapters",
    "ContractTests"
  ],
  "compatibility": "Preserve wire values; unknown/missing values must not trigger playback. No credentials or endpoints.",
  "sensitive": false,
  "featureIds": [
    "FEAT-TV-DEFINE"
  ],
  "testIds": [
    "DEFINE-01",
    "DEFINE-02",
    "DEFINE-05"
  ],
  "defineId": "KEY-CURRENTFIELDS-COURSE_ID",
  "symbol": "CurrentFields.COURSE_ID",
  "kind": "key",
  "value": "courseId",
  "description": "CurrentFields DTO field courseId; scope is distinct from other DTOs."
}
```

## KEY-CURRENTFIELDS-BUNDLE_CHECKSUM

```json
{
  "unit": "none",
  "source": "REQ-20261119-tv-flutter-contract-feature-catalog sections C-D; legacy source baseline 503ce5ae",
  "consumers": [
    "SharedDartProtocolAdapters",
    "ContractTests"
  ],
  "compatibility": "Preserve wire values; unknown/missing values must not trigger playback. No credentials or endpoints.",
  "sensitive": false,
  "featureIds": [
    "FEAT-TV-DEFINE"
  ],
  "testIds": [
    "DEFINE-01",
    "DEFINE-02",
    "DEFINE-05"
  ],
  "defineId": "KEY-CURRENTFIELDS-BUNDLE_CHECKSUM",
  "symbol": "CurrentFields.BUNDLE_CHECKSUM",
  "kind": "key",
  "value": "bundleChecksum",
  "description": "Current session selected-schedule content checksum. Compare with ScheduleFields.contentChecksum, never the daily bundle checksum."
}
```

## KEY-CURRENTFIELDS-SERVER_START_AT_MS

```json
{
  "unit": "none",
  "source": "REQ-20261119-tv-flutter-contract-feature-catalog sections C-D; legacy source baseline 503ce5ae",
  "consumers": [
    "SharedDartProtocolAdapters",
    "ContractTests"
  ],
  "compatibility": "Preserve wire values; unknown/missing values must not trigger playback. No credentials or endpoints.",
  "sensitive": false,
  "featureIds": [
    "FEAT-TV-DEFINE"
  ],
  "testIds": [
    "DEFINE-01",
    "DEFINE-02",
    "DEFINE-05"
  ],
  "defineId": "KEY-CURRENTFIELDS-SERVER_START_AT_MS",
  "symbol": "CurrentFields.SERVER_START_AT_MS",
  "kind": "key",
  "value": "serverStartAtMs",
  "description": "CurrentFields DTO field serverStartAtMs; scope is distinct from other DTOs."
}
```

## KEY-CURRENTFIELDS-PAUSED_ACCUMULATED_MS

```json
{
  "unit": "none",
  "source": "REQ-20261119-tv-flutter-contract-feature-catalog sections C-D; legacy source baseline 503ce5ae",
  "consumers": [
    "SharedDartProtocolAdapters",
    "ContractTests"
  ],
  "compatibility": "Preserve wire values; unknown/missing values must not trigger playback. No credentials or endpoints.",
  "sensitive": false,
  "featureIds": [
    "FEAT-TV-DEFINE"
  ],
  "testIds": [
    "DEFINE-01",
    "DEFINE-02",
    "DEFINE-05"
  ],
  "defineId": "KEY-CURRENTFIELDS-PAUSED_ACCUMULATED_MS",
  "symbol": "CurrentFields.PAUSED_ACCUMULATED_MS",
  "kind": "key",
  "value": "pausedAccumulatedMs",
  "description": "CurrentFields DTO field pausedAccumulatedMs; scope is distinct from other DTOs."
}
```

## KEY-CURRENTFIELDS-PAUSED_AT_MS

```json
{
  "unit": "none",
  "source": "REQ-20261119-tv-flutter-contract-feature-catalog sections C-D; legacy source baseline 503ce5ae",
  "consumers": [
    "SharedDartProtocolAdapters",
    "ContractTests"
  ],
  "compatibility": "Preserve wire values; unknown/missing values must not trigger playback. No credentials or endpoints.",
  "sensitive": false,
  "featureIds": [
    "FEAT-TV-DEFINE"
  ],
  "testIds": [
    "DEFINE-01",
    "DEFINE-02",
    "DEFINE-05"
  ],
  "defineId": "KEY-CURRENTFIELDS-PAUSED_AT_MS",
  "symbol": "CurrentFields.PAUSED_AT_MS",
  "kind": "key",
  "value": "pausedAtMs",
  "description": "CurrentFields DTO field pausedAtMs; scope is distinct from other DTOs."
}
```

## KEY-CURRENTFIELDS-ENDED_AT_MS

```json
{
  "unit": "none",
  "source": "REQ-20261119-tv-flutter-contract-feature-catalog sections C-D; legacy source baseline 503ce5ae",
  "consumers": [
    "SharedDartProtocolAdapters",
    "ContractTests"
  ],
  "compatibility": "Preserve wire values; unknown/missing values must not trigger playback. No credentials or endpoints.",
  "sensitive": false,
  "featureIds": [
    "FEAT-TV-DEFINE"
  ],
  "testIds": [
    "DEFINE-01",
    "DEFINE-02",
    "DEFINE-05"
  ],
  "defineId": "KEY-CURRENTFIELDS-ENDED_AT_MS",
  "symbol": "CurrentFields.ENDED_AT_MS",
  "kind": "key",
  "value": "endedAtMs",
  "description": "CurrentFields DTO field endedAtMs; scope is distinct from other DTOs."
}
```

## KEY-CURRENTFIELDS-TERMINATED_AT_MS

```json
{
  "unit": "none",
  "source": "REQ-20261119-tv-flutter-contract-feature-catalog sections C-D; legacy source baseline 503ce5ae",
  "consumers": [
    "SharedDartProtocolAdapters",
    "ContractTests"
  ],
  "compatibility": "Preserve wire values; unknown/missing values must not trigger playback. No credentials or endpoints.",
  "sensitive": false,
  "featureIds": [
    "FEAT-TV-DEFINE"
  ],
  "testIds": [
    "DEFINE-01",
    "DEFINE-02",
    "DEFINE-05"
  ],
  "defineId": "KEY-CURRENTFIELDS-TERMINATED_AT_MS",
  "symbol": "CurrentFields.TERMINATED_AT_MS",
  "kind": "key",
  "value": "terminatedAtMs",
  "description": "CurrentFields DTO field terminatedAtMs; scope is distinct from other DTOs."
}
```

## KEY-REGISTRATIONFIELDS-DATA

```json
{
  "unit": "none",
  "source": "REQ-20261119-tv-flutter-contract-feature-catalog sections C-D; legacy source baseline 503ce5ae",
  "consumers": [
    "SharedDartProtocolAdapters",
    "ContractTests"
  ],
  "compatibility": "Preserve wire values; unknown/missing values must not trigger playback. No credentials or endpoints.",
  "sensitive": false,
  "featureIds": [
    "FEAT-TV-DEFINE"
  ],
  "testIds": [
    "DEFINE-01",
    "DEFINE-02",
    "DEFINE-05"
  ],
  "defineId": "KEY-REGISTRATIONFIELDS-DATA",
  "symbol": "RegistrationFields.DATA",
  "kind": "key",
  "value": "data",
  "description": "RegistrationFields DTO field data; scope is distinct from other DTOs."
}
```

## KEY-REGISTRATIONFIELDS-ACCOUNT_NAMESPACE

```json
{
  "unit": "none",
  "source": "REQ-20261119-tv-flutter-contract-feature-catalog sections C-D; legacy source baseline 503ce5ae",
  "consumers": [
    "SharedDartProtocolAdapters",
    "ContractTests"
  ],
  "compatibility": "Preserve wire values; unknown/missing values must not trigger playback. No credentials or endpoints.",
  "sensitive": false,
  "featureIds": [
    "FEAT-TV-DEFINE"
  ],
  "testIds": [
    "DEFINE-01",
    "DEFINE-02",
    "DEFINE-05"
  ],
  "defineId": "KEY-REGISTRATIONFIELDS-ACCOUNT_NAMESPACE",
  "symbol": "RegistrationFields.ACCOUNT_NAMESPACE",
  "kind": "key",
  "value": "accountNamespace",
  "description": "RegistrationFields DTO field accountNamespace; scope is distinct from other DTOs."
}
```

## KEY-REGISTRATIONFIELDS-SCREEN_NUMBER

```json
{
  "unit": "none",
  "source": "REQ-20261119-tv-flutter-contract-feature-catalog sections C-D; legacy source baseline 503ce5ae",
  "consumers": [
    "SharedDartProtocolAdapters",
    "ContractTests"
  ],
  "compatibility": "Preserve wire values; unknown/missing values must not trigger playback. No credentials or endpoints.",
  "sensitive": false,
  "featureIds": [
    "FEAT-TV-DEFINE"
  ],
  "testIds": [
    "DEFINE-01",
    "DEFINE-02",
    "DEFINE-05"
  ],
  "defineId": "KEY-REGISTRATIONFIELDS-SCREEN_NUMBER",
  "symbol": "RegistrationFields.SCREEN_NUMBER",
  "kind": "key",
  "value": "screenNumber",
  "description": "RegistrationFields DTO field screenNumber; scope is distinct from other DTOs."
}
```

## KEY-REGISTRATIONFIELDS-DEVICE_ID

```json
{
  "unit": "none",
  "source": "REQ-20261119-tv-flutter-contract-feature-catalog sections C-D; legacy source baseline 503ce5ae",
  "consumers": [
    "SharedDartProtocolAdapters",
    "ContractTests"
  ],
  "compatibility": "Preserve wire values; unknown/missing values must not trigger playback. No credentials or endpoints.",
  "sensitive": false,
  "featureIds": [
    "FEAT-TV-DEFINE"
  ],
  "testIds": [
    "DEFINE-01",
    "DEFINE-02",
    "DEFINE-05"
  ],
  "defineId": "KEY-REGISTRATIONFIELDS-DEVICE_ID",
  "symbol": "RegistrationFields.DEVICE_ID",
  "kind": "key",
  "value": "deviceId",
  "description": "RegistrationFields DTO field deviceId; scope is distinct from other DTOs."
}
```

## KEY-REGISTRATIONFIELDS-ONLINE

```json
{
  "unit": "none",
  "source": "REQ-20261119-tv-flutter-contract-feature-catalog sections C-D; legacy source baseline 503ce5ae",
  "consumers": [
    "SharedDartProtocolAdapters",
    "ContractTests"
  ],
  "compatibility": "Preserve wire values; unknown/missing values must not trigger playback. No credentials or endpoints.",
  "sensitive": false,
  "featureIds": [
    "FEAT-TV-DEFINE"
  ],
  "testIds": [
    "DEFINE-01",
    "DEFINE-02",
    "DEFINE-05"
  ],
  "defineId": "KEY-REGISTRATIONFIELDS-ONLINE",
  "symbol": "RegistrationFields.ONLINE",
  "kind": "key",
  "value": "online",
  "description": "RegistrationFields DTO field online; scope is distinct from other DTOs."
}
```

## KEY-REGISTRATIONFIELDS-SERVER_NOW_MS

```json
{
  "unit": "none",
  "source": "REQ-20261119-tv-flutter-contract-feature-catalog sections C-D; legacy source baseline 503ce5ae",
  "consumers": [
    "SharedDartProtocolAdapters",
    "ContractTests"
  ],
  "compatibility": "Preserve wire values; unknown/missing values must not trigger playback. No credentials or endpoints.",
  "sensitive": false,
  "featureIds": [
    "FEAT-TV-DEFINE"
  ],
  "testIds": [
    "DEFINE-01",
    "DEFINE-02",
    "DEFINE-05"
  ],
  "defineId": "KEY-REGISTRATIONFIELDS-SERVER_NOW_MS",
  "symbol": "RegistrationFields.SERVER_NOW_MS",
  "kind": "key",
  "value": "serverNowMs",
  "description": "RegistrationFields DTO field serverNowMs; scope is distinct from other DTOs."
}
```

## KEY-REGISTRATIONFIELDS-SESSION_OUTDATED

```json
{
  "unit": "none",
  "source": "REQ-20261119-tv-flutter-contract-feature-catalog sections C-D; legacy source baseline 503ce5ae",
  "consumers": [
    "SharedDartProtocolAdapters",
    "ContractTests"
  ],
  "compatibility": "Preserve wire values; unknown/missing values must not trigger playback. No credentials or endpoints.",
  "sensitive": false,
  "featureIds": [
    "FEAT-TV-DEFINE"
  ],
  "testIds": [
    "DEFINE-01",
    "DEFINE-02",
    "DEFINE-05"
  ],
  "defineId": "KEY-REGISTRATIONFIELDS-SESSION_OUTDATED",
  "symbol": "RegistrationFields.SESSION_OUTDATED",
  "kind": "key",
  "value": "sessionOutdated",
  "description": "RegistrationFields DTO field sessionOutdated; scope is distinct from other DTOs."
}
```

## KEY-REGISTRATIONFIELDS-SESSION

```json
{
  "unit": "none",
  "source": "REQ-20261119-tv-flutter-contract-feature-catalog sections C-D; legacy source baseline 503ce5ae",
  "consumers": [
    "SharedDartProtocolAdapters",
    "ContractTests"
  ],
  "compatibility": "Preserve wire values; unknown/missing values must not trigger playback. No credentials or endpoints.",
  "sensitive": false,
  "featureIds": [
    "FEAT-TV-DEFINE"
  ],
  "testIds": [
    "DEFINE-01",
    "DEFINE-02",
    "DEFINE-05"
  ],
  "defineId": "KEY-REGISTRATIONFIELDS-SESSION",
  "symbol": "RegistrationFields.SESSION",
  "kind": "key",
  "value": "session",
  "description": "RegistrationFields DTO field session; scope is distinct from other DTOs."
}
```

## KEY-BUNDLEFIELDS-DATE

```json
{
  "unit": "none",
  "source": "REQ-20261119-tv-flutter-contract-feature-catalog sections C-D; legacy source baseline 503ce5ae",
  "consumers": [
    "SharedDartProtocolAdapters",
    "ContractTests"
  ],
  "compatibility": "Preserve wire values; unknown/missing values must not trigger playback. No credentials or endpoints.",
  "sensitive": false,
  "featureIds": [
    "FEAT-TV-DEFINE"
  ],
  "testIds": [
    "DEFINE-01",
    "DEFINE-02",
    "DEFINE-05"
  ],
  "defineId": "KEY-BUNDLEFIELDS-DATE",
  "symbol": "BundleFields.DATE",
  "kind": "key",
  "value": "date",
  "description": "BundleFields DTO field date; scope is distinct from other DTOs."
}
```

## KEY-BUNDLEFIELDS-CHECKSUM

```json
{
  "unit": "none",
  "source": "REQ-20261119-tv-flutter-contract-feature-catalog sections C-D; legacy source baseline 503ce5ae",
  "consumers": [
    "SharedDartProtocolAdapters",
    "ContractTests"
  ],
  "compatibility": "Preserve wire values; unknown/missing values must not trigger playback. No credentials or endpoints.",
  "sensitive": false,
  "featureIds": [
    "FEAT-TV-DEFINE"
  ],
  "testIds": [
    "DEFINE-01",
    "DEFINE-02",
    "DEFINE-05"
  ],
  "defineId": "KEY-BUNDLEFIELDS-CHECKSUM",
  "symbol": "BundleFields.CHECKSUM",
  "kind": "key",
  "value": "checksum",
  "description": "BundleFields DTO field checksum; scope is distinct from other DTOs."
}
```

## KEY-BUNDLEFIELDS-RESOURCES

```json
{
  "unit": "none",
  "source": "REQ-20261119-tv-flutter-contract-feature-catalog sections C-D; legacy source baseline 503ce5ae",
  "consumers": [
    "SharedDartProtocolAdapters",
    "ContractTests"
  ],
  "compatibility": "Preserve wire values; unknown/missing values must not trigger playback. No credentials or endpoints.",
  "sensitive": false,
  "featureIds": [
    "FEAT-TV-DEFINE"
  ],
  "testIds": [
    "DEFINE-01",
    "DEFINE-02",
    "DEFINE-05"
  ],
  "defineId": "KEY-BUNDLEFIELDS-RESOURCES",
  "symbol": "BundleFields.RESOURCES",
  "kind": "key",
  "value": "resources",
  "description": "BundleFields DTO field resources; scope is distinct from other DTOs."
}
```

## KEY-BUNDLEFIELDS-SCHEDULES

```json
{
  "unit": "none",
  "source": "REQ-20261119-tv-flutter-contract-feature-catalog sections C-D; legacy source baseline 503ce5ae",
  "consumers": [
    "SharedDartProtocolAdapters",
    "ContractTests"
  ],
  "compatibility": "Preserve wire values; unknown/missing values must not trigger playback. No credentials or endpoints.",
  "sensitive": false,
  "featureIds": [
    "FEAT-TV-DEFINE"
  ],
  "testIds": [
    "DEFINE-01",
    "DEFINE-02",
    "DEFINE-05"
  ],
  "defineId": "KEY-BUNDLEFIELDS-SCHEDULES",
  "symbol": "BundleFields.SCHEDULES",
  "kind": "key",
  "value": "schedules",
  "description": "BundleFields DTO field schedules; scope is distinct from other DTOs."
}
```

## KEY-BUNDLEFIELDS-SCHEDULE

```json
{
  "unit": "none",
  "source": "REQ-20261119-tv-flutter-contract-feature-catalog sections C-D; legacy source baseline 503ce5ae",
  "consumers": [
    "SharedDartProtocolAdapters",
    "ContractTests"
  ],
  "compatibility": "Preserve wire values; unknown/missing values must not trigger playback. No credentials or endpoints.",
  "sensitive": false,
  "featureIds": [
    "FEAT-TV-DEFINE"
  ],
  "testIds": [
    "DEFINE-01",
    "DEFINE-02",
    "DEFINE-05"
  ],
  "defineId": "KEY-BUNDLEFIELDS-SCHEDULE",
  "symbol": "BundleFields.SCHEDULE",
  "kind": "key",
  "value": "schedule",
  "description": "BundleFields DTO field schedule; scope is distinct from other DTOs."
}
```

## KEY-BUNDLEFIELDS-SCHEDULE_COUNT

```json
{
  "unit": "none",
  "source": "REQ-20261119-tv-flutter-contract-feature-catalog sections C-D; legacy source baseline 503ce5ae",
  "consumers": [
    "SharedDartProtocolAdapters",
    "ContractTests"
  ],
  "compatibility": "Preserve wire values; unknown/missing values must not trigger playback. No credentials or endpoints.",
  "sensitive": false,
  "featureIds": [
    "FEAT-TV-DEFINE"
  ],
  "testIds": [
    "DEFINE-01",
    "DEFINE-02",
    "DEFINE-05"
  ],
  "defineId": "KEY-BUNDLEFIELDS-SCHEDULE_COUNT",
  "symbol": "BundleFields.SCHEDULE_COUNT",
  "kind": "key",
  "value": "scheduleCount",
  "description": "BundleFields DTO field scheduleCount; scope is distinct from other DTOs."
}
```

## KEY-BUNDLEFIELDS-COURSE_SCRIPT

```json
{
  "unit": "none",
  "source": "REQ-20261119-tv-flutter-contract-feature-catalog sections C-D; legacy source baseline 503ce5ae",
  "consumers": [
    "SharedDartProtocolAdapters",
    "ContractTests"
  ],
  "compatibility": "Preserve wire values; unknown/missing values must not trigger playback. No credentials or endpoints.",
  "sensitive": false,
  "featureIds": [
    "FEAT-TV-DEFINE"
  ],
  "testIds": [
    "DEFINE-01",
    "DEFINE-02",
    "DEFINE-05"
  ],
  "defineId": "KEY-BUNDLEFIELDS-COURSE_SCRIPT",
  "symbol": "BundleFields.COURSE_SCRIPT",
  "kind": "key",
  "value": "courseScript",
  "description": "BundleFields DTO field courseScript; scope is distinct from other DTOs."
}
```

## KEY-BUNDLEFIELDS-COURSE_PLAN

```json
{
  "unit": "none",
  "source": "REQ-20261119-tv-flutter-contract-feature-catalog sections C-D; legacy source baseline 503ce5ae",
  "consumers": [
    "SharedDartProtocolAdapters",
    "ContractTests"
  ],
  "compatibility": "Preserve wire values; unknown/missing values must not trigger playback. No credentials or endpoints.",
  "sensitive": false,
  "featureIds": [
    "FEAT-TV-DEFINE"
  ],
  "testIds": [
    "DEFINE-01",
    "DEFINE-02",
    "DEFINE-05"
  ],
  "defineId": "KEY-BUNDLEFIELDS-COURSE_PLAN",
  "symbol": "BundleFields.COURSE_PLAN",
  "kind": "key",
  "value": "coursePlan",
  "description": "BundleFields DTO field coursePlan; scope is distinct from other DTOs."
}
```

## KEY-BUNDLEFIELDS-CONTENT_CHECKSUM

```json
{
  "unit": "none",
  "source": "REQ-20261119-tv-flutter-contract-feature-catalog sections C-D; legacy source baseline 503ce5ae",
  "consumers": [
    "SharedDartProtocolAdapters",
    "ContractTests"
  ],
  "compatibility": "Preserve wire values; unknown/missing values must not trigger playback. No credentials or endpoints.",
  "sensitive": false,
  "featureIds": [
    "FEAT-TV-DEFINE"
  ],
  "testIds": [
    "DEFINE-01",
    "DEFINE-02",
    "DEFINE-05"
  ],
  "defineId": "KEY-BUNDLEFIELDS-CONTENT_CHECKSUM",
  "symbol": "BundleFields.CONTENT_CHECKSUM",
  "kind": "key",
  "value": "contentChecksum",
  "description": "BundleFields DTO field contentChecksum; scope is distinct from other DTOs."
}
```

## KEY-MEDIAFIELDS-URL

```json
{
  "unit": "none",
  "source": "REQ-20261119-tv-flutter-contract-feature-catalog sections C-D; legacy source baseline 503ce5ae",
  "consumers": [
    "SharedDartProtocolAdapters",
    "ContractTests"
  ],
  "compatibility": "Preserve wire values; unknown/missing values must not trigger playback. No credentials or endpoints.",
  "sensitive": false,
  "featureIds": [
    "FEAT-TV-DEFINE"
  ],
  "testIds": [
    "DEFINE-01",
    "DEFINE-02",
    "DEFINE-05"
  ],
  "defineId": "KEY-MEDIAFIELDS-URL",
  "symbol": "MediaFields.URL",
  "kind": "key",
  "value": "url",
  "description": "MediaFields DTO field url; scope is distinct from other DTOs."
}
```

## KEY-MEDIAFIELDS-EXTENSION

```json
{
  "unit": "none",
  "source": "REQ-20261119-tv-flutter-contract-feature-catalog sections C-D; legacy source baseline 503ce5ae",
  "consumers": [
    "SharedDartProtocolAdapters",
    "ContractTests"
  ],
  "compatibility": "Preserve wire values; unknown/missing values must not trigger playback. No credentials or endpoints.",
  "sensitive": false,
  "featureIds": [
    "FEAT-TV-DEFINE"
  ],
  "testIds": [
    "DEFINE-01",
    "DEFINE-02",
    "DEFINE-05"
  ],
  "defineId": "KEY-MEDIAFIELDS-EXTENSION",
  "symbol": "MediaFields.EXTENSION",
  "kind": "key",
  "value": "extension",
  "description": "MediaFields DTO field extension; scope is distinct from other DTOs."
}
```

## KEY-MEDIAFIELDS-KEY

```json
{
  "unit": "none",
  "source": "REQ-20261119-tv-flutter-contract-feature-catalog sections C-D; legacy source baseline 503ce5ae",
  "consumers": [
    "SharedDartProtocolAdapters",
    "ContractTests"
  ],
  "compatibility": "Preserve wire values; unknown/missing values must not trigger playback. No credentials or endpoints.",
  "sensitive": false,
  "featureIds": [
    "FEAT-TV-DEFINE"
  ],
  "testIds": [
    "DEFINE-01",
    "DEFINE-02",
    "DEFINE-05"
  ],
  "defineId": "KEY-MEDIAFIELDS-KEY",
  "symbol": "MediaFields.KEY",
  "kind": "key",
  "value": "key",
  "description": "MediaFields DTO field key; scope is distinct from other DTOs."
}
```

## KEY-MEDIAFIELDS-FILENAME

```json
{
  "unit": "none",
  "source": "REQ-20261119-tv-flutter-contract-feature-catalog sections C-D; legacy source baseline 503ce5ae",
  "consumers": [
    "SharedDartProtocolAdapters",
    "ContractTests"
  ],
  "compatibility": "Preserve wire values; unknown/missing values must not trigger playback. No credentials or endpoints.",
  "sensitive": false,
  "featureIds": [
    "FEAT-TV-DEFINE"
  ],
  "testIds": [
    "DEFINE-01",
    "DEFINE-02",
    "DEFINE-05"
  ],
  "defineId": "KEY-MEDIAFIELDS-FILENAME",
  "symbol": "MediaFields.FILENAME",
  "kind": "key",
  "value": "filename",
  "description": "MediaFields DTO field filename; scope is distinct from other DTOs."
}
```

## KEY-MEDIAFIELDS-ACTION_NAME

```json
{
  "unit": "none",
  "source": "REQ-20261119-tv-flutter-contract-feature-catalog sections C-D; legacy source baseline 503ce5ae",
  "consumers": [
    "SharedDartProtocolAdapters",
    "ContractTests"
  ],
  "compatibility": "Preserve wire values; unknown/missing values must not trigger playback. No credentials or endpoints.",
  "sensitive": false,
  "featureIds": [
    "FEAT-TV-DEFINE"
  ],
  "testIds": [
    "DEFINE-01",
    "DEFINE-02",
    "DEFINE-05"
  ],
  "defineId": "KEY-MEDIAFIELDS-ACTION_NAME",
  "symbol": "MediaFields.ACTION_NAME",
  "kind": "key",
  "value": "actionName",
  "description": "MediaFields DTO field actionName; scope is distinct from other DTOs."
}
```

## KEY-MEDIAFIELDS-CHECKSUM

```json
{
  "unit": "none",
  "source": "REQ-20261119-tv-flutter-contract-feature-catalog sections C-D; legacy source baseline 503ce5ae",
  "consumers": [
    "SharedDartProtocolAdapters",
    "ContractTests"
  ],
  "compatibility": "Preserve wire values; unknown/missing values must not trigger playback. No credentials or endpoints.",
  "sensitive": false,
  "featureIds": [
    "FEAT-TV-DEFINE"
  ],
  "testIds": [
    "DEFINE-01",
    "DEFINE-02",
    "DEFINE-05"
  ],
  "defineId": "KEY-MEDIAFIELDS-CHECKSUM",
  "symbol": "MediaFields.CHECKSUM",
  "kind": "key",
  "value": "checksum",
  "description": "MediaFields DTO field checksum; scope is distinct from other DTOs."
}
```

## KEY-MEDIAFIELDS-SIZE_BYTES

```json
{
  "unit": "none",
  "source": "REQ-20261119-tv-flutter-contract-feature-catalog sections C-D; legacy source baseline 503ce5ae",
  "consumers": [
    "SharedDartProtocolAdapters",
    "ContractTests"
  ],
  "compatibility": "Preserve wire values; unknown/missing values must not trigger playback. No credentials or endpoints.",
  "sensitive": false,
  "featureIds": [
    "FEAT-TV-DEFINE"
  ],
  "testIds": [
    "DEFINE-01",
    "DEFINE-02",
    "DEFINE-05"
  ],
  "defineId": "KEY-MEDIAFIELDS-SIZE_BYTES",
  "symbol": "MediaFields.SIZE_BYTES",
  "kind": "key",
  "value": "sizeBytes",
  "description": "MediaFields DTO field sizeBytes; scope is distinct from other DTOs."
}
```

## KEY-PACKAGEFIELDS-DATA

```json
{
  "unit": "none",
  "source": "REQ-20261119-tv-flutter-contract-feature-catalog sections C-D; legacy source baseline 503ce5ae",
  "consumers": [
    "SharedDartProtocolAdapters",
    "ContractTests"
  ],
  "compatibility": "Preserve wire values; unknown/missing values must not trigger playback. No credentials or endpoints.",
  "sensitive": false,
  "featureIds": [
    "FEAT-TV-DEFINE"
  ],
  "testIds": [
    "DEFINE-01",
    "DEFINE-02",
    "DEFINE-05"
  ],
  "defineId": "KEY-PACKAGEFIELDS-DATA",
  "symbol": "PackageFields.DATA",
  "kind": "key",
  "value": "data",
  "description": "PackageFields DTO field data; scope is distinct from other DTOs."
}
```

## APP-PACKAGEFIELDS-PACKAGES

```json
{
  "unit": "none",
  "source": "REQ-20261119-tv-flutter-contract-feature-catalog sections C-D; legacy source baseline 503ce5ae",
  "consumers": [
    "SharedDartProtocolAdapters",
    "ContractTests"
  ],
  "compatibility": "Preserve wire values; unknown/missing values must not trigger playback. No credentials or endpoints.",
  "sensitive": false,
  "featureIds": [
    "FEAT-TV-DEFINE"
  ],
  "testIds": [
    "DEFINE-01",
    "DEFINE-02",
    "DEFINE-05"
  ],
  "defineId": "APP-PACKAGEFIELDS-PACKAGES",
  "symbol": "PackageFields.PACKAGES",
  "kind": "key",
  "value": "packages",
  "description": "Package list inside the server data envelope."
}
```

## KEY-PACKAGEFIELDS-ID

```json
{
  "unit": "none",
  "source": "REQ-20261119-tv-flutter-contract-feature-catalog sections C-D; legacy source baseline 503ce5ae",
  "consumers": [
    "SharedDartProtocolAdapters",
    "ContractTests"
  ],
  "compatibility": "Preserve wire values; unknown/missing values must not trigger playback. No credentials or endpoints.",
  "sensitive": false,
  "featureIds": [
    "FEAT-TV-DEFINE"
  ],
  "testIds": [
    "DEFINE-01",
    "DEFINE-02",
    "DEFINE-05"
  ],
  "defineId": "KEY-PACKAGEFIELDS-ID",
  "symbol": "PackageFields.ID",
  "kind": "key",
  "value": "id",
  "description": "PackageFields DTO field id; scope is distinct from other DTOs."
}
```

## KEY-PACKAGEFIELDS-VERSION

```json
{
  "unit": "none",
  "source": "REQ-20261119-tv-flutter-contract-feature-catalog sections C-D; legacy source baseline 503ce5ae",
  "consumers": [
    "SharedDartProtocolAdapters",
    "ContractTests"
  ],
  "compatibility": "Preserve wire values; unknown/missing values must not trigger playback. No credentials or endpoints.",
  "sensitive": false,
  "featureIds": [
    "FEAT-TV-DEFINE"
  ],
  "testIds": [
    "DEFINE-01",
    "DEFINE-02",
    "DEFINE-05"
  ],
  "defineId": "KEY-PACKAGEFIELDS-VERSION",
  "symbol": "PackageFields.VERSION",
  "kind": "key",
  "value": "version",
  "description": "PackageFields DTO field version; scope is distinct from other DTOs."
}
```

## KEY-PACKAGEFIELDS-LABEL

```json
{
  "unit": "none",
  "source": "REQ-20261119-tv-flutter-contract-feature-catalog sections C-D; legacy source baseline 503ce5ae",
  "consumers": [
    "SharedDartProtocolAdapters",
    "ContractTests"
  ],
  "compatibility": "Preserve wire values; unknown/missing values must not trigger playback. No credentials or endpoints.",
  "sensitive": false,
  "featureIds": [
    "FEAT-TV-DEFINE"
  ],
  "testIds": [
    "DEFINE-01",
    "DEFINE-02",
    "DEFINE-05"
  ],
  "defineId": "KEY-PACKAGEFIELDS-LABEL",
  "symbol": "PackageFields.LABEL",
  "kind": "key",
  "value": "label",
  "description": "PackageFields DTO field label; scope is distinct from other DTOs."
}
```

## KEY-PACKAGEFIELDS-FILENAME

```json
{
  "unit": "none",
  "source": "REQ-20261119-tv-flutter-contract-feature-catalog sections C-D; legacy source baseline 503ce5ae",
  "consumers": [
    "SharedDartProtocolAdapters",
    "ContractTests"
  ],
  "compatibility": "Preserve wire values; unknown/missing values must not trigger playback. No credentials or endpoints.",
  "sensitive": false,
  "featureIds": [
    "FEAT-TV-DEFINE"
  ],
  "testIds": [
    "DEFINE-01",
    "DEFINE-02",
    "DEFINE-05"
  ],
  "defineId": "KEY-PACKAGEFIELDS-FILENAME",
  "symbol": "PackageFields.FILENAME",
  "kind": "key",
  "value": "filename",
  "description": "PackageFields DTO field filename; scope is distinct from other DTOs."
}
```

## KEY-PACKAGEFIELDS-DOWNLOAD_PATH

```json
{
  "unit": "none",
  "source": "REQ-20261119-tv-flutter-contract-feature-catalog sections C-D; legacy source baseline 503ce5ae",
  "consumers": [
    "SharedDartProtocolAdapters",
    "ContractTests"
  ],
  "compatibility": "Preserve wire values; unknown/missing values must not trigger playback. No credentials or endpoints.",
  "sensitive": false,
  "featureIds": [
    "FEAT-TV-DEFINE"
  ],
  "testIds": [
    "DEFINE-01",
    "DEFINE-02",
    "DEFINE-05"
  ],
  "defineId": "KEY-PACKAGEFIELDS-DOWNLOAD_PATH",
  "symbol": "PackageFields.DOWNLOAD_PATH",
  "kind": "key",
  "value": "downloadPath",
  "description": "PackageFields DTO field downloadPath; scope is distinct from other DTOs."
}
```

## KEY-PACKAGEFIELDS-CHECKSUM

```json
{
  "unit": "none",
  "source": "REQ-20261119-tv-flutter-contract-feature-catalog sections C-D; legacy source baseline 503ce5ae",
  "consumers": [
    "SharedDartProtocolAdapters",
    "ContractTests"
  ],
  "compatibility": "Preserve wire values; unknown/missing values must not trigger playback. No credentials or endpoints.",
  "sensitive": false,
  "featureIds": [
    "FEAT-TV-DEFINE"
  ],
  "testIds": [
    "DEFINE-01",
    "DEFINE-02",
    "DEFINE-05"
  ],
  "defineId": "KEY-PACKAGEFIELDS-CHECKSUM",
  "symbol": "PackageFields.CHECKSUM",
  "kind": "key",
  "value": "checksum",
  "description": "PackageFields DTO field checksum; scope is distinct from other DTOs."
}
```

## KEY-PACKAGEFIELDS-SIZE_BYTES

```json
{
  "unit": "none",
  "source": "REQ-20261119-tv-flutter-contract-feature-catalog sections C-D; legacy source baseline 503ce5ae",
  "consumers": [
    "SharedDartProtocolAdapters",
    "ContractTests"
  ],
  "compatibility": "Preserve wire values; unknown/missing values must not trigger playback. No credentials or endpoints.",
  "sensitive": false,
  "featureIds": [
    "FEAT-TV-DEFINE"
  ],
  "testIds": [
    "DEFINE-01",
    "DEFINE-02",
    "DEFINE-05"
  ],
  "defineId": "KEY-PACKAGEFIELDS-SIZE_BYTES",
  "symbol": "PackageFields.SIZE_BYTES",
  "kind": "key",
  "value": "sizeBytes",
  "description": "PackageFields DTO field sizeBytes; scope is distinct from other DTOs."
}
```

## KEY-PACKAGEFIELDS-UPDATE_TIME

```json
{
  "unit": "none",
  "source": "REQ-20261119-tv-flutter-contract-feature-catalog sections C-D; legacy source baseline 503ce5ae",
  "consumers": [
    "SharedDartProtocolAdapters",
    "ContractTests"
  ],
  "compatibility": "Preserve wire values; unknown/missing values must not trigger playback. No credentials or endpoints.",
  "sensitive": false,
  "featureIds": [
    "FEAT-TV-DEFINE"
  ],
  "testIds": [
    "DEFINE-01",
    "DEFINE-02",
    "DEFINE-05"
  ],
  "defineId": "KEY-PACKAGEFIELDS-UPDATE_TIME",
  "symbol": "PackageFields.UPDATE_TIME",
  "kind": "key",
  "value": "updateTime",
  "description": "PackageFields DTO field updateTime; scope is distinct from other DTOs."
}
```

## KEY-DIAGNOSTICFIELDS-ID

```json
{
  "unit": "none",
  "source": "REQ-20261119-tv-flutter-contract-feature-catalog sections C-D; legacy source baseline 503ce5ae",
  "consumers": [
    "SharedDartProtocolAdapters",
    "ContractTests"
  ],
  "compatibility": "Preserve wire values; unknown/missing values must not trigger playback. No credentials or endpoints.",
  "sensitive": false,
  "featureIds": [
    "FEAT-TV-DEFINE"
  ],
  "testIds": [
    "DEFINE-01",
    "DEFINE-02",
    "DEFINE-05"
  ],
  "defineId": "KEY-DIAGNOSTICFIELDS-ID",
  "symbol": "DiagnosticFields.ID",
  "kind": "key",
  "value": "id",
  "description": "DiagnosticFields DTO field id; scope is distinct from other DTOs."
}
```

## KEY-DIAGNOSTICFIELDS-TYPE

```json
{
  "unit": "none",
  "source": "REQ-20261119-tv-flutter-contract-feature-catalog sections C-D; legacy source baseline 503ce5ae",
  "consumers": [
    "SharedDartProtocolAdapters",
    "ContractTests"
  ],
  "compatibility": "Preserve wire values; unknown/missing values must not trigger playback. No credentials or endpoints.",
  "sensitive": false,
  "featureIds": [
    "FEAT-TV-DEFINE"
  ],
  "testIds": [
    "DEFINE-01",
    "DEFINE-02",
    "DEFINE-05"
  ],
  "defineId": "KEY-DIAGNOSTICFIELDS-TYPE",
  "symbol": "DiagnosticFields.TYPE",
  "kind": "key",
  "value": "type",
  "description": "DiagnosticFields DTO field type; scope is distinct from other DTOs."
}
```

## KEY-DIAGNOSTICFIELDS-CODE

```json
{
  "unit": "none",
  "source": "REQ-20261119-tv-flutter-contract-feature-catalog sections C-D; legacy source baseline 503ce5ae",
  "consumers": [
    "SharedDartProtocolAdapters",
    "ContractTests"
  ],
  "compatibility": "Preserve wire values; unknown/missing values must not trigger playback. No credentials or endpoints.",
  "sensitive": false,
  "featureIds": [
    "FEAT-TV-DEFINE"
  ],
  "testIds": [
    "DEFINE-01",
    "DEFINE-02",
    "DEFINE-05"
  ],
  "defineId": "KEY-DIAGNOSTICFIELDS-CODE",
  "symbol": "DiagnosticFields.CODE",
  "kind": "key",
  "value": "code",
  "description": "DiagnosticFields DTO field code; scope is distinct from other DTOs."
}
```

## KEY-DIAGNOSTICFIELDS-MESSAGE

```json
{
  "unit": "none",
  "source": "REQ-20261119-tv-flutter-contract-feature-catalog sections C-D; legacy source baseline 503ce5ae",
  "consumers": [
    "SharedDartProtocolAdapters",
    "ContractTests"
  ],
  "compatibility": "Preserve wire values; unknown/missing values must not trigger playback. No credentials or endpoints.",
  "sensitive": false,
  "featureIds": [
    "FEAT-TV-DEFINE"
  ],
  "testIds": [
    "DEFINE-01",
    "DEFINE-02",
    "DEFINE-05"
  ],
  "defineId": "KEY-DIAGNOSTICFIELDS-MESSAGE",
  "symbol": "DiagnosticFields.MESSAGE",
  "kind": "key",
  "value": "message",
  "description": "DiagnosticFields DTO field message; scope is distinct from other DTOs."
}
```

## KEY-DIAGNOSTICFIELDS-TIME

```json
{
  "unit": "none",
  "source": "REQ-20261119-tv-flutter-contract-feature-catalog sections C-D; legacy source baseline 503ce5ae",
  "consumers": [
    "SharedDartProtocolAdapters",
    "ContractTests"
  ],
  "compatibility": "Preserve wire values; unknown/missing values must not trigger playback. No credentials or endpoints.",
  "sensitive": false,
  "featureIds": [
    "FEAT-TV-DEFINE"
  ],
  "testIds": [
    "DEFINE-01",
    "DEFINE-02",
    "DEFINE-05"
  ],
  "defineId": "KEY-DIAGNOSTICFIELDS-TIME",
  "symbol": "DiagnosticFields.TIME",
  "kind": "key",
  "value": "time",
  "description": "DiagnosticFields DTO field time; scope is distinct from other DTOs."
}
```

## KEY-DIAGNOSTICFIELDS-CONTEXT

```json
{
  "unit": "none",
  "source": "REQ-20261119-tv-flutter-contract-feature-catalog sections C-D; legacy source baseline 503ce5ae",
  "consumers": [
    "SharedDartProtocolAdapters",
    "ContractTests"
  ],
  "compatibility": "Preserve wire values; unknown/missing values must not trigger playback. No credentials or endpoints.",
  "sensitive": false,
  "featureIds": [
    "FEAT-TV-DEFINE"
  ],
  "testIds": [
    "DEFINE-01",
    "DEFINE-02",
    "DEFINE-05"
  ],
  "defineId": "KEY-DIAGNOSTICFIELDS-CONTEXT",
  "symbol": "DiagnosticFields.CONTEXT",
  "kind": "key",
  "value": "context",
  "description": "DiagnosticFields DTO field context; scope is distinct from other DTOs."
}
```

## KEY-DIAGNOSTICFIELDS-DEVICE_ID

```json
{
  "unit": "none",
  "source": "REQ-20261119-tv-flutter-contract-feature-catalog sections C-D; legacy source baseline 503ce5ae",
  "consumers": [
    "SharedDartProtocolAdapters",
    "ContractTests"
  ],
  "compatibility": "Preserve wire values; unknown/missing values must not trigger playback. No credentials or endpoints.",
  "sensitive": false,
  "featureIds": [
    "FEAT-TV-DEFINE"
  ],
  "testIds": [
    "DEFINE-01",
    "DEFINE-02",
    "DEFINE-05"
  ],
  "defineId": "KEY-DIAGNOSTICFIELDS-DEVICE_ID",
  "symbol": "DiagnosticFields.DEVICE_ID",
  "kind": "key",
  "value": "deviceId",
  "description": "DiagnosticFields DTO field deviceId; scope is distinct from other DTOs."
}
```

## KEY-DIAGNOSTICFIELDS-ACCOUNT_NAMESPACE

```json
{
  "unit": "none",
  "source": "REQ-20261119-tv-flutter-contract-feature-catalog sections C-D; legacy source baseline 503ce5ae",
  "consumers": [
    "SharedDartProtocolAdapters",
    "ContractTests"
  ],
  "compatibility": "Preserve wire values; unknown/missing values must not trigger playback. No credentials or endpoints.",
  "sensitive": false,
  "featureIds": [
    "FEAT-TV-DEFINE"
  ],
  "testIds": [
    "DEFINE-01",
    "DEFINE-02",
    "DEFINE-05"
  ],
  "defineId": "KEY-DIAGNOSTICFIELDS-ACCOUNT_NAMESPACE",
  "symbol": "DiagnosticFields.ACCOUNT_NAMESPACE",
  "kind": "key",
  "value": "accountNamespace",
  "description": "DiagnosticFields DTO field accountNamespace; scope is distinct from other DTOs."
}
```

## KEY-DIAGNOSTICFIELDS-SCREEN_NUMBER

```json
{
  "unit": "none",
  "source": "REQ-20261119-tv-flutter-contract-feature-catalog sections C-D; legacy source baseline 503ce5ae",
  "consumers": [
    "SharedDartProtocolAdapters",
    "ContractTests"
  ],
  "compatibility": "Preserve wire values; unknown/missing values must not trigger playback. No credentials or endpoints.",
  "sensitive": false,
  "featureIds": [
    "FEAT-TV-DEFINE"
  ],
  "testIds": [
    "DEFINE-01",
    "DEFINE-02",
    "DEFINE-05"
  ],
  "defineId": "KEY-DIAGNOSTICFIELDS-SCREEN_NUMBER",
  "symbol": "DiagnosticFields.SCREEN_NUMBER",
  "kind": "key",
  "value": "screenNumber",
  "description": "DiagnosticFields DTO field screenNumber; scope is distinct from other DTOs."
}
```

## KEY-DIAGNOSTICFIELDS-APP_VERSION

```json
{
  "unit": "none",
  "source": "REQ-20261119-tv-flutter-contract-feature-catalog sections C-D; legacy source baseline 503ce5ae",
  "consumers": [
    "SharedDartProtocolAdapters",
    "ContractTests"
  ],
  "compatibility": "Preserve wire values; unknown/missing values must not trigger playback. No credentials or endpoints.",
  "sensitive": false,
  "featureIds": [
    "FEAT-TV-DEFINE"
  ],
  "testIds": [
    "DEFINE-01",
    "DEFINE-02",
    "DEFINE-05"
  ],
  "defineId": "KEY-DIAGNOSTICFIELDS-APP_VERSION",
  "symbol": "DiagnosticFields.APP_VERSION",
  "kind": "key",
  "value": "appVersion",
  "description": "DiagnosticFields DTO field appVersion; scope is distinct from other DTOs."
}
```

## KEY-DIAGNOSTICFIELDS-LOG_ID

```json
{
  "unit": "none",
  "source": "REQ-20261119-tv-flutter-contract-feature-catalog sections C-D; legacy source baseline 503ce5ae",
  "consumers": [
    "SharedDartProtocolAdapters",
    "ContractTests"
  ],
  "compatibility": "Preserve wire values; unknown/missing values must not trigger playback. No credentials or endpoints.",
  "sensitive": false,
  "featureIds": [
    "FEAT-TV-DEFINE"
  ],
  "testIds": [
    "DEFINE-01",
    "DEFINE-02",
    "DEFINE-05"
  ],
  "defineId": "KEY-DIAGNOSTICFIELDS-LOG_ID",
  "symbol": "DiagnosticFields.LOG_ID",
  "kind": "key",
  "value": "logId",
  "description": "DiagnosticFields DTO field logId; scope is distinct from other DTOs."
}
```

## KEY-DIAGNOSTICFIELDS-DATA

```json
{
  "unit": "none",
  "source": "REQ-20261119-tv-flutter-contract-feature-catalog sections C-D; legacy source baseline 503ce5ae",
  "consumers": [
    "SharedDartProtocolAdapters",
    "ContractTests"
  ],
  "compatibility": "Preserve wire values; unknown/missing values must not trigger playback. No credentials or endpoints.",
  "sensitive": false,
  "featureIds": [
    "FEAT-TV-DEFINE"
  ],
  "testIds": [
    "DEFINE-01",
    "DEFINE-02",
    "DEFINE-05"
  ],
  "defineId": "KEY-DIAGNOSTICFIELDS-DATA",
  "symbol": "DiagnosticFields.DATA",
  "kind": "key",
  "value": "data",
  "description": "DiagnosticFields DTO field data; scope is distinct from other DTOs."
}
```

## KEY-COURSEFIELDS-METADATA

```json
{
  "unit": "none",
  "source": "REQ-20261119-tv-flutter-contract-feature-catalog sections C-D; legacy source baseline 503ce5ae",
  "consumers": [
    "SharedDartProtocolAdapters",
    "ContractTests"
  ],
  "compatibility": "Preserve wire values; unknown/missing values must not trigger playback. No credentials or endpoints.",
  "sensitive": false,
  "featureIds": [
    "FEAT-TV-DEFINE"
  ],
  "testIds": [
    "DEFINE-01",
    "DEFINE-02",
    "DEFINE-05"
  ],
  "defineId": "KEY-COURSEFIELDS-METADATA",
  "symbol": "CourseFields.METADATA",
  "kind": "key",
  "value": "metadata",
  "description": "CourseFields DTO field metadata; scope is distinct from other DTOs."
}
```

## KEY-COURSEFIELDS-TRAINING

```json
{
  "unit": "none",
  "source": "REQ-20261119-tv-flutter-contract-feature-catalog sections C-D; legacy source baseline 503ce5ae",
  "consumers": [
    "SharedDartProtocolAdapters",
    "ContractTests"
  ],
  "compatibility": "Preserve wire values; unknown/missing values must not trigger playback. No credentials or endpoints.",
  "sensitive": false,
  "featureIds": [
    "FEAT-TV-DEFINE"
  ],
  "testIds": [
    "DEFINE-01",
    "DEFINE-02",
    "DEFINE-05"
  ],
  "defineId": "KEY-COURSEFIELDS-TRAINING",
  "symbol": "CourseFields.TRAINING",
  "kind": "key",
  "value": "training",
  "description": "CourseFields DTO field training; scope is distinct from other DTOs."
}
```

## KEY-COURSEFIELDS-PODS

```json
{
  "unit": "none",
  "source": "REQ-20261119-tv-flutter-contract-feature-catalog sections C-D; legacy source baseline 503ce5ae",
  "consumers": [
    "SharedDartProtocolAdapters",
    "ContractTests"
  ],
  "compatibility": "Preserve wire values; unknown/missing values must not trigger playback. No credentials or endpoints.",
  "sensitive": false,
  "featureIds": [
    "FEAT-TV-DEFINE"
  ],
  "testIds": [
    "DEFINE-01",
    "DEFINE-02",
    "DEFINE-05"
  ],
  "defineId": "KEY-COURSEFIELDS-PODS",
  "symbol": "CourseFields.PODS",
  "kind": "key",
  "value": "pods",
  "description": "CourseFields DTO field pods; scope is distinct from other DTOs."
}
```

## KEY-COURSEFIELDS-ENDING

```json
{
  "unit": "none",
  "source": "REQ-20261119-tv-flutter-contract-feature-catalog sections C-D; legacy source baseline 503ce5ae",
  "consumers": [
    "SharedDartProtocolAdapters",
    "ContractTests"
  ],
  "compatibility": "Preserve wire values; unknown/missing values must not trigger playback. No credentials or endpoints.",
  "sensitive": false,
  "featureIds": [
    "FEAT-TV-DEFINE"
  ],
  "testIds": [
    "DEFINE-01",
    "DEFINE-02",
    "DEFINE-05"
  ],
  "defineId": "KEY-COURSEFIELDS-ENDING",
  "symbol": "CourseFields.ENDING",
  "kind": "key",
  "value": "ending",
  "description": "CourseFields DTO field ending; scope is distinct from other DTOs."
}
```

## KEY-COURSEFIELDS-ENDING_SECONDS

```json
{
  "unit": "none",
  "source": "REQ-20261119-tv-flutter-contract-feature-catalog sections C-D; legacy source baseline 503ce5ae",
  "consumers": [
    "SharedDartProtocolAdapters",
    "ContractTests"
  ],
  "compatibility": "Preserve wire values; unknown/missing values must not trigger playback. No credentials or endpoints.",
  "sensitive": false,
  "featureIds": [
    "FEAT-TV-DEFINE"
  ],
  "testIds": [
    "DEFINE-01",
    "DEFINE-02",
    "DEFINE-05"
  ],
  "defineId": "KEY-COURSEFIELDS-ENDING_SECONDS",
  "symbol": "CourseFields.ENDING_SECONDS",
  "kind": "key",
  "value": "endingSeconds",
  "description": "CourseFields DTO field endingSeconds; scope is distinct from other DTOs."
}
```

## KEY-COURSEFIELDS-STATION_FLOW

```json
{
  "unit": "none",
  "source": "REQ-20261119-tv-flutter-contract-feature-catalog sections C-D; legacy source baseline 503ce5ae",
  "consumers": [
    "SharedDartProtocolAdapters",
    "ContractTests"
  ],
  "compatibility": "Preserve wire values; unknown/missing values must not trigger playback. No credentials or endpoints.",
  "sensitive": false,
  "featureIds": [
    "FEAT-TV-DEFINE"
  ],
  "testIds": [
    "DEFINE-01",
    "DEFINE-02",
    "DEFINE-05"
  ],
  "defineId": "KEY-COURSEFIELDS-STATION_FLOW",
  "symbol": "CourseFields.STATION_FLOW",
  "kind": "key",
  "value": "stationFlow",
  "description": "CourseFields DTO field stationFlow; scope is distinct from other DTOs."
}
```

## KEY-COURSEFIELDS-STATION_RULES

```json
{
  "unit": "none",
  "source": "REQ-20261119-tv-flutter-contract-feature-catalog sections C-D; legacy source baseline 503ce5ae",
  "consumers": [
    "SharedDartProtocolAdapters",
    "ContractTests"
  ],
  "compatibility": "Preserve wire values; unknown/missing values must not trigger playback. No credentials or endpoints.",
  "sensitive": false,
  "featureIds": [
    "FEAT-TV-DEFINE"
  ],
  "testIds": [
    "DEFINE-01",
    "DEFINE-02",
    "DEFINE-05"
  ],
  "defineId": "KEY-COURSEFIELDS-STATION_RULES",
  "symbol": "CourseFields.STATION_RULES",
  "kind": "key",
  "value": "stationRules",
  "description": "CourseFields DTO field stationRules; scope is distinct from other DTOs."
}
```

## KEY-COURSEFIELDS-LOOP_COUNT

```json
{
  "unit": "none",
  "source": "REQ-20261119-tv-flutter-contract-feature-catalog sections C-D; legacy source baseline 503ce5ae",
  "consumers": [
    "SharedDartProtocolAdapters",
    "ContractTests"
  ],
  "compatibility": "Preserve wire values; unknown/missing values must not trigger playback. No credentials or endpoints.",
  "sensitive": false,
  "featureIds": [
    "FEAT-TV-DEFINE"
  ],
  "testIds": [
    "DEFINE-01",
    "DEFINE-02",
    "DEFINE-05"
  ],
  "defineId": "KEY-COURSEFIELDS-LOOP_COUNT",
  "symbol": "CourseFields.LOOP_COUNT",
  "kind": "key",
  "value": "loopCount",
  "description": "CourseFields DTO field loopCount; scope is distinct from other DTOs."
}
```

## KEY-COURSEFIELDS-SCREEN_INDEX

```json
{
  "unit": "none",
  "source": "REQ-20261119-tv-flutter-contract-feature-catalog sections C-D; legacy source baseline 503ce5ae",
  "consumers": [
    "SharedDartProtocolAdapters",
    "ContractTests"
  ],
  "compatibility": "Preserve wire values; unknown/missing values must not trigger playback. No credentials or endpoints.",
  "sensitive": false,
  "featureIds": [
    "FEAT-TV-DEFINE"
  ],
  "testIds": [
    "DEFINE-01",
    "DEFINE-02",
    "DEFINE-05"
  ],
  "defineId": "KEY-COURSEFIELDS-SCREEN_INDEX",
  "symbol": "CourseFields.SCREEN_INDEX",
  "kind": "key",
  "value": "screenIndex",
  "description": "CourseFields DTO field screenIndex; scope is distinct from other DTOs."
}
```

## KEY-COURSEFIELDS-STATION_REST_SECONDS

```json
{
  "unit": "none",
  "source": "REQ-20261119-tv-flutter-contract-feature-catalog sections C-D; legacy source baseline 503ce5ae",
  "consumers": [
    "SharedDartProtocolAdapters",
    "ContractTests"
  ],
  "compatibility": "Preserve wire values; unknown/missing values must not trigger playback. No credentials or endpoints.",
  "sensitive": false,
  "featureIds": [
    "FEAT-TV-DEFINE"
  ],
  "testIds": [
    "DEFINE-01",
    "DEFINE-02",
    "DEFINE-05"
  ],
  "defineId": "KEY-COURSEFIELDS-STATION_REST_SECONDS",
  "symbol": "CourseFields.STATION_REST_SECONDS",
  "kind": "key",
  "value": "stationRestSeconds",
  "description": "CourseFields DTO field stationRestSeconds; scope is distinct from other DTOs."
}
```

## KEY-COURSEFIELDS-WORK_SECONDS

```json
{
  "unit": "none",
  "source": "REQ-20261119-tv-flutter-contract-feature-catalog sections C-D; legacy source baseline 503ce5ae",
  "consumers": [
    "SharedDartProtocolAdapters",
    "ContractTests"
  ],
  "compatibility": "Preserve wire values; unknown/missing values must not trigger playback. No credentials or endpoints.",
  "sensitive": false,
  "featureIds": [
    "FEAT-TV-DEFINE"
  ],
  "testIds": [
    "DEFINE-01",
    "DEFINE-02",
    "DEFINE-05"
  ],
  "defineId": "KEY-COURSEFIELDS-WORK_SECONDS",
  "symbol": "CourseFields.WORK_SECONDS",
  "kind": "key",
  "value": "workSeconds",
  "description": "CourseFields DTO field workSeconds; scope is distinct from other DTOs."
}
```

## KEY-COURSEFIELDS-REST_SECONDS

```json
{
  "unit": "none",
  "source": "REQ-20261119-tv-flutter-contract-feature-catalog sections C-D; legacy source baseline 503ce5ae",
  "consumers": [
    "SharedDartProtocolAdapters",
    "ContractTests"
  ],
  "compatibility": "Preserve wire values; unknown/missing values must not trigger playback. No credentials or endpoints.",
  "sensitive": false,
  "featureIds": [
    "FEAT-TV-DEFINE"
  ],
  "testIds": [
    "DEFINE-01",
    "DEFINE-02",
    "DEFINE-05"
  ],
  "defineId": "KEY-COURSEFIELDS-REST_SECONDS",
  "symbol": "CourseFields.REST_SECONDS",
  "kind": "key",
  "value": "restSeconds",
  "description": "CourseFields DTO field restSeconds; scope is distinct from other DTOs."
}
```

## KEY-COURSEFIELDS-DEFAULT_HYDRATE_SECONDS

```json
{
  "unit": "none",
  "source": "REQ-20261119-tv-flutter-contract-feature-catalog sections C-D; legacy source baseline 503ce5ae",
  "consumers": [
    "SharedDartProtocolAdapters",
    "ContractTests"
  ],
  "compatibility": "Preserve wire values; unknown/missing values must not trigger playback. No credentials or endpoints.",
  "sensitive": false,
  "featureIds": [
    "FEAT-TV-DEFINE"
  ],
  "testIds": [
    "DEFINE-01",
    "DEFINE-02",
    "DEFINE-05"
  ],
  "defineId": "KEY-COURSEFIELDS-DEFAULT_HYDRATE_SECONDS",
  "symbol": "CourseFields.DEFAULT_HYDRATE_SECONDS",
  "kind": "key",
  "value": "defaultHydrateSeconds",
  "description": "CourseFields DTO field defaultHydrateSeconds; scope is distinct from other DTOs."
}
```

## KEY-COURSEFIELDS-ROTATION_TYPE

```json
{
  "unit": "none",
  "source": "REQ-20261119-tv-flutter-contract-feature-catalog sections C-D; legacy source baseline 503ce5ae",
  "consumers": [
    "SharedDartProtocolAdapters",
    "ContractTests"
  ],
  "compatibility": "Preserve wire values; unknown/missing values must not trigger playback. No credentials or endpoints.",
  "sensitive": false,
  "featureIds": [
    "FEAT-TV-DEFINE"
  ],
  "testIds": [
    "DEFINE-01",
    "DEFINE-02",
    "DEFINE-05"
  ],
  "defineId": "KEY-COURSEFIELDS-ROTATION_TYPE",
  "symbol": "CourseFields.ROTATION_TYPE",
  "kind": "key",
  "value": "rotationType",
  "description": "CourseFields DTO field rotationType; scope is distinct from other DTOs."
}
```

## KEY-COURSEFIELDS-ROW_LAYOUTS

```json
{
  "unit": "none",
  "source": "REQ-20261119-tv-flutter-contract-feature-catalog sections C-D; legacy source baseline 503ce5ae",
  "consumers": [
    "SharedDartProtocolAdapters",
    "ContractTests"
  ],
  "compatibility": "Preserve wire values; unknown/missing values must not trigger playback. No credentials or endpoints.",
  "sensitive": false,
  "featureIds": [
    "FEAT-TV-DEFINE"
  ],
  "testIds": [
    "DEFINE-01",
    "DEFINE-02",
    "DEFINE-05"
  ],
  "defineId": "KEY-COURSEFIELDS-ROW_LAYOUTS",
  "symbol": "CourseFields.ROW_LAYOUTS",
  "kind": "key",
  "value": "rowLayouts",
  "description": "CourseFields DTO field rowLayouts; scope is distinct from other DTOs."
}
```

## KEY-COURSEFIELDS-VIDEO_CARDS

```json
{
  "unit": "none",
  "source": "REQ-20261119-tv-flutter-contract-feature-catalog sections C-D; legacy source baseline 503ce5ae",
  "consumers": [
    "SharedDartProtocolAdapters",
    "ContractTests"
  ],
  "compatibility": "Preserve wire values; unknown/missing values must not trigger playback. No credentials or endpoints.",
  "sensitive": false,
  "featureIds": [
    "FEAT-TV-DEFINE"
  ],
  "testIds": [
    "DEFINE-01",
    "DEFINE-02",
    "DEFINE-05"
  ],
  "defineId": "KEY-COURSEFIELDS-VIDEO_CARDS",
  "symbol": "CourseFields.VIDEO_CARDS",
  "kind": "key",
  "value": "videoCards",
  "description": "CourseFields DTO field videoCards; scope is distinct from other DTOs."
}
```

## ENV-API-PRIMARY

```json
{
  "unit": "none",
  "source": "REQ-20261119-tv-flutter-contract-feature-catalog sections C-D; legacy source baseline 503ce5ae",
  "consumers": [
    "SharedDartProtocolAdapters",
    "ContractTests"
  ],
  "compatibility": "Preserve wire values; unknown/missing values must not trigger playback. No credentials or endpoints.",
  "sensitive": false,
  "featureIds": [
    "FEAT-TV-DEFINE"
  ],
  "testIds": [
    "DEFINE-01",
    "DEFINE-02",
    "DEFINE-05"
  ],
  "defineId": "ENV-API-PRIMARY",
  "symbol": "Environment.apiPrimary",
  "kind": "environment",
  "description": "Injected configuration only; missing required value must fail closed without logging its contents.",
  "envKey": "TV_API_PRIMARY",
  "validation": "https-uri"
}
```

## ENV-API-FALLBACK

```json
{
  "unit": "none",
  "source": "REQ-20261119-tv-flutter-contract-feature-catalog sections C-D; legacy source baseline 503ce5ae",
  "consumers": [
    "SharedDartProtocolAdapters",
    "ContractTests"
  ],
  "compatibility": "Preserve wire values; unknown/missing values must not trigger playback. No credentials or endpoints.",
  "sensitive": false,
  "featureIds": [
    "FEAT-TV-DEFINE"
  ],
  "testIds": [
    "DEFINE-01",
    "DEFINE-02",
    "DEFINE-05"
  ],
  "defineId": "ENV-API-FALLBACK",
  "symbol": "Environment.apiFallback",
  "kind": "environment",
  "description": "Injected configuration only; missing required value must fail closed without logging its contents.",
  "envKey": "TV_API_FALLBACK",
  "validation": "https-uri"
}
```

## ENV-MQTT-PRIMARY

```json
{
  "unit": "none",
  "source": "REQ-20261119-tv-flutter-contract-feature-catalog sections C-D; legacy source baseline 503ce5ae",
  "consumers": [
    "SharedDartProtocolAdapters",
    "ContractTests"
  ],
  "compatibility": "Preserve wire values; unknown/missing values must not trigger playback. No credentials or endpoints.",
  "sensitive": false,
  "featureIds": [
    "FEAT-TV-DEFINE"
  ],
  "testIds": [
    "DEFINE-01",
    "DEFINE-02",
    "DEFINE-05"
  ],
  "defineId": "ENV-MQTT-PRIMARY",
  "symbol": "Environment.mqttPrimary",
  "kind": "environment",
  "description": "Injected configuration only; missing required value must fail closed without logging its contents.",
  "envKey": "TV_MQTT_PRIMARY",
  "validation": "wss-uri"
}
```

## ENV-MQTT-FALLBACK

```json
{
  "unit": "none",
  "source": "REQ-20261119-tv-flutter-contract-feature-catalog sections C-D; legacy source baseline 503ce5ae",
  "consumers": [
    "SharedDartProtocolAdapters",
    "ContractTests"
  ],
  "compatibility": "Preserve wire values; unknown/missing values must not trigger playback. No credentials or endpoints.",
  "sensitive": false,
  "featureIds": [
    "FEAT-TV-DEFINE"
  ],
  "testIds": [
    "DEFINE-01",
    "DEFINE-02",
    "DEFINE-05"
  ],
  "defineId": "ENV-MQTT-FALLBACK",
  "symbol": "Environment.mqttFallback",
  "kind": "environment",
  "description": "Injected configuration only; missing required value must fail closed without logging its contents.",
  "envKey": "TV_MQTT_FALLBACK",
  "validation": "wss-uri"
}
```

## ENV-MQTT-USERNAME

```json
{
  "unit": "none",
  "source": "REQ-20261119-tv-flutter-contract-feature-catalog sections C-D; legacy source baseline 503ce5ae",
  "consumers": [
    "SharedDartProtocolAdapters",
    "ContractTests"
  ],
  "compatibility": "Preserve wire values; unknown/missing values must not trigger playback. No credentials or endpoints.",
  "sensitive": true,
  "featureIds": [
    "FEAT-TV-DEFINE"
  ],
  "testIds": [
    "DEFINE-01",
    "DEFINE-02",
    "DEFINE-05"
  ],
  "defineId": "ENV-MQTT-USERNAME",
  "symbol": "Environment.mqttUsername",
  "kind": "environment",
  "description": "Injected configuration only; missing required value must fail closed without logging its contents.",
  "envKey": "TV_MQTT_USERNAME",
  "validation": "nonempty"
}
```

## ENV-MQTT-PASSWORD

```json
{
  "unit": "none",
  "source": "REQ-20261119-tv-flutter-contract-feature-catalog sections C-D; legacy source baseline 503ce5ae",
  "consumers": [
    "SharedDartProtocolAdapters",
    "ContractTests"
  ],
  "compatibility": "Preserve wire values; unknown/missing values must not trigger playback. No credentials or endpoints.",
  "sensitive": true,
  "featureIds": [
    "FEAT-TV-DEFINE"
  ],
  "testIds": [
    "DEFINE-01",
    "DEFINE-02",
    "DEFINE-05"
  ],
  "defineId": "ENV-MQTT-PASSWORD",
  "symbol": "Environment.mqttPassword",
  "kind": "environment",
  "description": "Injected configuration only; missing required value must fail closed without logging its contents.",
  "envKey": "TV_MQTT_PASSWORD",
  "validation": "nonempty"
}
```

## ENV-HTTP-CREDENTIAL

```json
{
  "unit": "none",
  "source": "REQ-20261119-tv-flutter-contract-feature-catalog sections C-D; legacy source baseline 503ce5ae",
  "consumers": [
    "SharedDartProtocolAdapters",
    "ContractTests"
  ],
  "compatibility": "Preserve wire values; unknown/missing values must not trigger playback. No credentials or endpoints.",
  "sensitive": true,
  "featureIds": [
    "FEAT-TV-DEFINE"
  ],
  "testIds": [
    "DEFINE-01",
    "DEFINE-02",
    "DEFINE-05"
  ],
  "defineId": "ENV-HTTP-CREDENTIAL",
  "symbol": "Environment.httpCredential",
  "kind": "environment",
  "description": "Injected configuration only; missing required value must fail closed without logging its contents.",
  "envKey": "TV_HTTP_CREDENTIAL",
  "validation": "nonempty"
}
```

## ENV-PAIR-TOKEN

```json
{
  "unit": "none",
  "source": "REQ-20261119-tv-flutter-contract-feature-catalog sections C-D; legacy source baseline 503ce5ae",
  "consumers": [
    "SharedDartProtocolAdapters",
    "ContractTests"
  ],
  "compatibility": "Preserve wire values; unknown/missing values must not trigger playback. No credentials or endpoints.",
  "sensitive": true,
  "featureIds": [
    "FEAT-TV-DEFINE"
  ],
  "testIds": [
    "DEFINE-01",
    "DEFINE-02",
    "DEFINE-05"
  ],
  "defineId": "ENV-PAIR-TOKEN",
  "symbol": "Environment.pairToken",
  "kind": "environment",
  "description": "Injected configuration only; missing required value must fail closed without logging its contents.",
  "envKey": "TV_PAIR_TOKEN",
  "validation": "nonempty"
}
```

## ENV-DEBUG-VENUE-RULE

```json
{
  "unit": "none",
  "source": "REQ-20261119-tv-flutter-contract-feature-catalog sections C-D; legacy source baseline 503ce5ae",
  "consumers": [
    "SharedDartProtocolAdapters",
    "ContractTests"
  ],
  "compatibility": "Preserve wire values; unknown/missing values must not trigger playback. No credentials or endpoints.",
  "sensitive": false,
  "featureIds": [
    "FEAT-TV-DEFINE"
  ],
  "testIds": [
    "DEFINE-01",
    "DEFINE-02",
    "DEFINE-05"
  ],
  "defineId": "ENV-DEBUG-VENUE-RULE",
  "symbol": "Environment.debugVenueRule",
  "kind": "environment",
  "description": "Injected configuration only; missing required value must fail closed without logging its contents.",
  "envKey": "TV_DEBUG_VENUE_RULE",
  "validation": "namespace-list"
}
```

## ENV-LEGACY-URL-RULES

```json
{
  "unit": "none",
  "source": "REQ-20261119-tv-flutter-contract-feature-catalog sections C-D; legacy source baseline 503ce5ae",
  "consumers": [
    "SharedDartProtocolAdapters",
    "ContractTests"
  ],
  "compatibility": "Preserve wire values; unknown/missing values must not trigger playback. No credentials or endpoints.",
  "sensitive": false,
  "featureIds": [
    "FEAT-TV-DEFINE"
  ],
  "testIds": [
    "DEFINE-01",
    "DEFINE-02",
    "DEFINE-05"
  ],
  "defineId": "ENV-LEGACY-URL-RULES",
  "symbol": "Environment.legacyUrlRules",
  "kind": "environment",
  "description": "Injected configuration only; missing required value must fail closed without logging its contents.",
  "envKey": "TV_LEGACY_URL_RULES",
  "validation": "https-mapping"
}
```

## LIBRARY-PAHO-CONNECT-IN-PROGRESS

```json
{
  "unit": "none",
  "source": "REQ-20261119-tv-flutter-contract-feature-catalog sections C-D; legacy source baseline 503ce5ae",
  "consumers": [
    "SharedDartProtocolAdapters",
    "ContractTests"
  ],
  "compatibility": "Preserve wire values; unknown/missing values must not trigger playback. No credentials or endpoints.",
  "sensitive": false,
  "featureIds": [
    "FEAT-TV-DEFINE"
  ],
  "testIds": [
    "DEFINE-01",
    "DEFINE-02",
    "DEFINE-05"
  ],
  "defineId": "LIBRARY-PAHO-CONNECT-IN-PROGRESS",
  "symbol": "LibraryReferences.connectInProgress",
  "kind": "libraryReference",
  "value": "org.eclipse.paho.client.mqttv3.MqttException.REASON_CODE_CONNECT_IN_PROGRESS",
  "description": "Use library-owned constant; observed numeric value 32110 is not duplicated in production constants."
}
```

## ENUM-MQTT-MESSAGE-TYPE

```json
{
  "unit": "none",
  "source": "REQ-20261119-tv-flutter-contract-feature-catalog sections C-D; legacy source baseline 503ce5ae",
  "consumers": [
    "SharedDartProtocolAdapters",
    "ContractTests"
  ],
  "compatibility": "Preserve wire values; unknown/missing values must not trigger playback. No credentials or endpoints.",
  "sensitive": false,
  "featureIds": [
    "FEAT-TV-DEFINE"
  ],
  "testIds": [
    "DEFINE-01",
    "DEFINE-02",
    "DEFINE-05"
  ],
  "defineId": "ENUM-MQTT-MESSAGE-TYPE",
  "symbol": "MqttMessageType",
  "description": "Thirteen inbound notifications plus two TV publications; unknown type has no business side effects.",
  "unknownPolicy": "null",
  "members": [
    {
      "symbol": "REFRESH_CHECKSUM",
      "value": "refresh_checksum"
    },
    {
      "symbol": "ASSIGN_SCREEN",
      "value": "assign_screen"
    },
    {
      "symbol": "UNBIND_SCREEN",
      "value": "unbind_screen"
    },
    {
      "symbol": "VENUE_DELETED",
      "value": "venue_deleted"
    },
    {
      "symbol": "CLEAR_CACHE",
      "value": "clear_cache"
    },
    {
      "symbol": "INSTALL_APP_UPDATE",
      "value": "install_app_update"
    },
    {
      "symbol": "SESSION_UPDATED",
      "value": "session_updated"
    },
    {
      "symbol": "SHOW_COURSE_PLAN",
      "value": "show_course_plan"
    },
    {
      "symbol": "PREVIEW_COURSE",
      "value": "preview_course"
    },
    {
      "symbol": "START_COURSE",
      "value": "start_course"
    },
    {
      "symbol": "PAUSE_COURSE",
      "value": "pause_course"
    },
    {
      "symbol": "RESUME_COURSE",
      "value": "resume_course"
    },
    {
      "symbol": "TERMINATE_COURSE",
      "value": "terminate_course"
    },
    {
      "symbol": "TV_PAIRING_PRESENCE",
      "value": "tv_pairing_presence"
    },
    {
      "symbol": "TV_UNBOUND",
      "value": "tv_unbound"
    }
  ]
}
```

## ENUM-SERVER-SESSION-STATE

```json
{
  "unit": "none",
  "source": "REQ-20261119-tv-flutter-contract-feature-catalog sections C-D; legacy source baseline 503ce5ae",
  "consumers": [
    "SharedDartProtocolAdapters",
    "ContractTests"
  ],
  "compatibility": "Preserve wire values; unknown/missing values must not trigger playback. No credentials or endpoints.",
  "sensitive": false,
  "featureIds": [
    "FEAT-TV-DEFINE"
  ],
  "testIds": [
    "DEFINE-01",
    "DEFINE-02",
    "DEFINE-05"
  ],
  "defineId": "ENUM-SERVER-SESSION-STATE",
  "symbol": "ServerSessionState",
  "description": "Authoritative current session state, distinct from local playback.",
  "unknownPolicy": "null",
  "members": [
    {
      "symbol": "PREVIEW",
      "value": "PREVIEW"
    },
    {
      "symbol": "RUNNING",
      "value": "RUNNING"
    },
    {
      "symbol": "PAUSED",
      "value": "PAUSED"
    },
    {
      "symbol": "ENDED",
      "value": "ENDED"
    },
    {
      "symbol": "TERMINATED",
      "value": "TERMINATED"
    }
  ]
}
```

## ENUM-HEARTBEAT-PLAYBACK-STATE

```json
{
  "unit": "none",
  "source": "REQ-20261119-tv-flutter-contract-feature-catalog sections C-D; legacy source baseline 503ce5ae",
  "consumers": [
    "SharedDartProtocolAdapters",
    "ContractTests"
  ],
  "compatibility": "Preserve wire values; unknown/missing values must not trigger playback. No credentials or endpoints.",
  "sensitive": false,
  "featureIds": [
    "FEAT-TV-DEFINE"
  ],
  "testIds": [
    "DEFINE-01",
    "DEFINE-02",
    "DEFINE-05"
  ],
  "defineId": "ENUM-HEARTBEAT-PLAYBACK-STATE",
  "symbol": "HeartbeatPlaybackState",
  "description": "Locally reported heartbeat state; IDLE is not a server session state.",
  "unknownPolicy": "null",
  "members": [
    {
      "symbol": "IDLE",
      "value": "IDLE"
    },
    {
      "symbol": "PREVIEW",
      "value": "PREVIEW"
    },
    {
      "symbol": "RUNNING",
      "value": "RUNNING"
    },
    {
      "symbol": "PAUSED",
      "value": "PAUSED"
    }
  ]
}
```

## ENUM-LOCAL-PLAYBACK-STATUS

```json
{
  "unit": "none",
  "source": "REQ-20261119-tv-flutter-contract-feature-catalog sections C-D; legacy source baseline 503ce5ae",
  "consumers": [
    "SharedDartProtocolAdapters",
    "ContractTests"
  ],
  "compatibility": "Preserve wire values; unknown/missing values must not trigger playback. No credentials or endpoints.",
  "sensitive": false,
  "featureIds": [
    "FEAT-TV-DEFINE"
  ],
  "testIds": [
    "DEFINE-01",
    "DEFINE-02",
    "DEFINE-05"
  ],
  "defineId": "ENUM-LOCAL-PLAYBACK-STATUS",
  "symbol": "LocalPlaybackStatus",
  "description": "Shared Dart local playback projection; FINISHED does not imply every remote terminal state.",
  "unknownPolicy": "null",
  "members": [
    {
      "symbol": "IDLE",
      "value": "IDLE"
    },
    {
      "symbol": "PREVIEW",
      "value": "PREVIEW"
    },
    {
      "symbol": "RUNNING",
      "value": "RUNNING"
    },
    {
      "symbol": "PAUSED",
      "value": "PAUSED"
    },
    {
      "symbol": "FINISHED",
      "value": "FINISHED"
    }
  ]
}
```

## ENUM-TV-SURFACE

```json
{
  "unit": "none",
  "source": "REQ-20261119-tv-flutter-contract-feature-catalog sections C-D; legacy source baseline 503ce5ae",
  "consumers": [
    "SharedDartProtocolAdapters",
    "ContractTests"
  ],
  "compatibility": "Preserve wire values; unknown/missing values must not trigger playback. No credentials or endpoints.",
  "sensitive": false,
  "featureIds": [
    "FEAT-TV-DEFINE"
  ],
  "testIds": [
    "DEFINE-01",
    "DEFINE-02",
    "DEFINE-05"
  ],
  "defineId": "ENUM-TV-SURFACE",
  "symbol": "TvSurface",
  "description": "Navigation surface, never a playback state.",
  "unknownPolicy": "null",
  "members": [
    {
      "symbol": "SELECTOR",
      "value": "SELECTOR"
    },
    {
      "symbol": "VERTICAL_SCHEDULE",
      "value": "VERTICAL_SCHEDULE"
    },
    {
      "symbol": "HORIZONTAL_SCHEDULE",
      "value": "HORIZONTAL_SCHEDULE"
    },
    {
      "symbol": "PLAYBACK",
      "value": "PLAYBACK"
    },
    {
      "symbol": "SETTINGS",
      "value": "SETTINGS"
    },
    {
      "symbol": "UPDATE",
      "value": "UPDATE"
    },
    {
      "symbol": "COURSE_PLAN",
      "value": "COURSE_PLAN"
    },
    {
      "symbol": "FINISH",
      "value": "FINISH"
    }
  ]
}
```

## ENUM-TIMELINE-STAGE

```json
{
  "unit": "none",
  "source": "REQ-20261119-tv-flutter-contract-feature-catalog sections C-D; legacy source baseline 503ce5ae",
  "consumers": [
    "SharedDartProtocolAdapters",
    "ContractTests"
  ],
  "compatibility": "Preserve wire values; unknown/missing values must not trigger playback. No credentials or endpoints.",
  "sensitive": false,
  "featureIds": [
    "FEAT-TV-DEFINE"
  ],
  "testIds": [
    "DEFINE-01",
    "DEFINE-02",
    "DEFINE-05"
  ],
  "defineId": "ENUM-TIMELINE-STAGE",
  "symbol": "TimelineStage",
  "description": "Shared Dart timeline stage; POD_REST alone does not select a transition cue.",
  "unknownPolicy": "null",
  "members": [
    {
      "symbol": "WARMUP_WATERFALL",
      "value": "WARMUP_WATERFALL"
    },
    {
      "symbol": "POD_WORK",
      "value": "POD_WORK"
    },
    {
      "symbol": "POD_REST",
      "value": "POD_REST"
    },
    {
      "symbol": "POD_HYDRATE",
      "value": "POD_HYDRATE"
    },
    {
      "symbol": "POD_MOVE_ZONE",
      "value": "POD_MOVE_ZONE"
    },
    {
      "symbol": "POD_FINISH",
      "value": "POD_FINISH"
    },
    {
      "symbol": "COOLDOWN_WATERFALL",
      "value": "COOLDOWN_WATERFALL"
    }
  ]
}
```

## ENUM-TRANSITION-CUE

```json
{
  "unit": "none",
  "source": "REQ-20261119-tv-flutter-contract-feature-catalog sections C-D; legacy source baseline 503ce5ae",
  "consumers": [
    "SharedDartProtocolAdapters",
    "ContractTests"
  ],
  "compatibility": "Preserve wire values; unknown/missing values must not trigger playback. No credentials or endpoints.",
  "sensitive": false,
  "featureIds": [
    "FEAT-TV-DEFINE"
  ],
  "testIds": [
    "DEFINE-01",
    "DEFINE-02",
    "DEFINE-05"
  ],
  "defineId": "ENUM-TRANSITION-CUE",
  "symbol": "TransitionCue",
  "description": "Shared Dart transition cue, including HYDRATE and REST observed in legacy Android controllers.",
  "unknownPolicy": "null",
  "members": [
    {
      "symbol": "SWITCH",
      "value": "SWITCH"
    },
    {
      "symbol": "MOVE_STATION",
      "value": "MOVE_STATION"
    },
    {
      "symbol": "MOVE_ZONE",
      "value": "MOVE_ZONE"
    },
    {
      "symbol": "BREAK",
      "value": "BREAK"
    },
    {
      "symbol": "CONGRATULATE",
      "value": "CONGRATULATE"
    },
    {
      "symbol": "HYDRATE",
      "value": "HYDRATE"
    },
    {
      "symbol": "REST",
      "value": "REST"
    }
  ]
}
```

## ENUM-POD-ENDING

```json
{
  "unit": "none",
  "source": "REQ-20261119-tv-flutter-contract-feature-catalog sections C-D; legacy source baseline 503ce5ae",
  "consumers": [
    "SharedDartProtocolAdapters",
    "ContractTests"
  ],
  "compatibility": "Preserve wire values; unknown/missing values must not trigger playback. No credentials or endpoints.",
  "sensitive": false,
  "featureIds": [
    "FEAT-TV-DEFINE"
  ],
  "testIds": [
    "DEFINE-01",
    "DEFINE-02",
    "DEFINE-05"
  ],
  "defineId": "ENUM-POD-ENDING",
  "symbol": "PodEnding",
  "description": "Known explicit pod endings; missing/other remains null and timeline owns legacy fallback.",
  "unknownPolicy": "null",
  "members": [
    {
      "symbol": "HYDRATE",
      "value": "HYDRATE"
    },
    {
      "symbol": "MOVE_ZONE",
      "value": "MOVE_ZONE"
    }
  ]
}
```

## ENUM-STATION-FLOW

```json
{
  "unit": "none",
  "source": "REQ-20261119-tv-flutter-contract-feature-catalog sections C-D; legacy source baseline 503ce5ae",
  "consumers": [
    "SharedDartProtocolAdapters",
    "ContractTests"
  ],
  "compatibility": "Preserve wire values; unknown/missing values must not trigger playback. No credentials or endpoints.",
  "sensitive": false,
  "featureIds": [
    "FEAT-TV-DEFINE"
  ],
  "testIds": [
    "DEFINE-01",
    "DEFINE-02",
    "DEFINE-05"
  ],
  "defineId": "ENUM-STATION-FLOW",
  "symbol": "StationFlow",
  "description": "NORMAL is legacy parser fallback for absent field; unknown explicit value does not become SWITCH.",
  "unknownPolicy": "null",
  "members": [
    {
      "symbol": "NORMAL",
      "value": "NORMAL"
    },
    {
      "symbol": "SWITCH",
      "value": "SWITCH"
    }
  ]
}
```

## ENUM-MEDIA-POLICY

```json
{
  "unit": "none",
  "source": "REQ-20261119-tv-flutter-contract-feature-catalog sections C-D; legacy source baseline 503ce5ae",
  "consumers": [
    "SharedDartProtocolAdapters",
    "ContractTests"
  ],
  "compatibility": "Preserve wire values; unknown/missing values must not trigger playback. No credentials or endpoints.",
  "sensitive": false,
  "featureIds": [
    "FEAT-TV-DEFINE"
  ],
  "testIds": [
    "DEFINE-01",
    "DEFINE-02",
    "DEFINE-05"
  ],
  "defineId": "ENUM-MEDIA-POLICY",
  "symbol": "MediaPolicy",
  "description": "Resource requirement independent of UI state.",
  "unknownPolicy": "null",
  "members": [
    {
      "symbol": "CACHE_REQUIRED",
      "value": "CACHE_REQUIRED"
    },
    {
      "symbol": "METADATA_ONLY",
      "value": "METADATA_ONLY"
    }
  ]
}
```

## ENUM-DIAGNOSTIC-TYPE

```json
{
  "unit": "none",
  "source": "REQ-20261119-tv-flutter-contract-feature-catalog sections C-D; legacy source baseline 503ce5ae",
  "consumers": [
    "SharedDartProtocolAdapters",
    "ContractTests"
  ],
  "compatibility": "Preserve wire values; unknown/missing values must not trigger playback. No credentials or endpoints.",
  "sensitive": false,
  "featureIds": [
    "FEAT-TV-DEFINE"
  ],
  "testIds": [
    "DEFINE-01",
    "DEFINE-02",
    "DEFINE-05"
  ],
  "defineId": "ENUM-DIAGNOSTIC-TYPE",
  "symbol": "DiagnosticType",
  "description": "Six server-supported diagnostic categories; do not add a Dart-specific wire category.",
  "unknownPolicy": "null",
  "members": [
    {
      "symbol": "PLAYBACK_ERROR",
      "value": "PLAYBACK_ERROR"
    },
    {
      "symbol": "NETWORK_ERROR",
      "value": "NETWORK_ERROR"
    },
    {
      "symbol": "API_ERROR",
      "value": "API_ERROR"
    },
    {
      "symbol": "DOWNLOAD_ERROR",
      "value": "DOWNLOAD_ERROR"
    },
    {
      "symbol": "CRASH",
      "value": "CRASH"
    },
    {
      "symbol": "MQTT_ERROR",
      "value": "MQTT_ERROR"
    }
  ]
}
```

## API-DAILY-BUNDLE

```json
{
  "unit": "none",
  "source": "REQ-20261119-tv-flutter-contract-feature-catalog sections C-D; legacy source baseline 503ce5ae",
  "consumers": [
    "SharedDartProtocolAdapters",
    "ContractTests"
  ],
  "compatibility": "Preserve wire values; unknown/missing values must not trigger playback. No credentials or endpoints.",
  "sensitive": false,
  "featureIds": [
    "FEAT-TV-DEFINE"
  ],
  "testIds": [
    "DEFINE-01",
    "DEFINE-02",
    "DEFINE-05"
  ],
  "defineId": "API-DAILY-BUNDLE",
  "symbol": "DailyBundle",
  "method": "GET",
  "path": "/tv/daily-bundle",
  "queryRefs": [
    "KEY-QUERY-DATE",
    "KEY-QUERY-TIME_ZONE",
    "KEY-QUERY-ACCOUNT_NAMESPACE",
    "KEY-QUERY-DEVICE_ID",
    "KEY-QUERY-SCREEN_NUMBER"
  ],
  "headerRefs": [
    "HEADER-CLIENT",
    "HEADER-APPVERSION"
  ],
  "bodyRefs": [],
  "responseRefs": [
    "KEY-BUNDLEFIELDS-DATE",
    "KEY-BUNDLEFIELDS-CHECKSUM",
    "KEY-BUNDLEFIELDS-RESOURCES",
    "KEY-BUNDLEFIELDS-SCHEDULES",
    "KEY-BUNDLEFIELDS-SCHEDULE",
    "KEY-BUNDLEFIELDS-SCHEDULE_COUNT",
    "KEY-BUNDLEFIELDS-COURSE_SCRIPT",
    "KEY-BUNDLEFIELDS-COURSE_PLAN",
    "KEY-BUNDLEFIELDS-CONTENT_CHECKSUM"
  ],
  "bodyEncoding": "none",
  "description": "DailyBundle shared Dart request declaration; the shared adapter owns URI parameter encoding, never concatenate query strings."
}
```

## API-DAILY-CHECKSUM

```json
{
  "unit": "none",
  "source": "REQ-20261119-tv-flutter-contract-feature-catalog sections C-D; legacy source baseline 503ce5ae",
  "consumers": [
    "SharedDartProtocolAdapters",
    "ContractTests"
  ],
  "compatibility": "Preserve wire values; unknown/missing values must not trigger playback. No credentials or endpoints.",
  "sensitive": false,
  "featureIds": [
    "FEAT-TV-DEFINE"
  ],
  "testIds": [
    "DEFINE-01",
    "DEFINE-02",
    "DEFINE-05"
  ],
  "defineId": "API-DAILY-CHECKSUM",
  "symbol": "DailyChecksum",
  "method": "GET",
  "path": "/tv/daily-checksum",
  "queryRefs": [
    "KEY-QUERY-DATE",
    "KEY-QUERY-TIME_ZONE",
    "KEY-QUERY-ACCOUNT_NAMESPACE",
    "KEY-QUERY-DEVICE_ID",
    "KEY-QUERY-SCREEN_NUMBER"
  ],
  "headerRefs": [
    "HEADER-CLIENT",
    "HEADER-APPVERSION"
  ],
  "bodyRefs": [],
  "responseRefs": [
    "KEY-BUNDLEFIELDS-DATE",
    "KEY-BUNDLEFIELDS-CHECKSUM",
    "KEY-BUNDLEFIELDS-RESOURCES",
    "KEY-BUNDLEFIELDS-SCHEDULES",
    "KEY-BUNDLEFIELDS-SCHEDULE",
    "KEY-BUNDLEFIELDS-SCHEDULE_COUNT",
    "KEY-BUNDLEFIELDS-COURSE_SCRIPT",
    "KEY-BUNDLEFIELDS-COURSE_PLAN",
    "KEY-BUNDLEFIELDS-CONTENT_CHECKSUM"
  ],
  "bodyEncoding": "none",
  "description": "DailyChecksum shared Dart request declaration; the shared adapter owns URI parameter encoding, never concatenate query strings."
}
```

## API-SCHEDULE-BUNDLE

```json
{
  "unit": "none",
  "source": "REQ-20261119-tv-flutter-contract-feature-catalog sections C-D; legacy source baseline 503ce5ae",
  "consumers": [
    "SharedDartProtocolAdapters",
    "ContractTests"
  ],
  "compatibility": "Preserve wire values; unknown/missing values must not trigger playback. No credentials or endpoints.",
  "sensitive": false,
  "featureIds": [
    "FEAT-TV-DEFINE"
  ],
  "testIds": [
    "DEFINE-01",
    "DEFINE-02",
    "DEFINE-05"
  ],
  "defineId": "API-SCHEDULE-BUNDLE",
  "symbol": "ScheduleBundle",
  "method": "GET",
  "path": "/tv/schedule-bundle",
  "queryRefs": [
    "KEY-QUERY-SCHEDULE_ID"
  ],
  "headerRefs": [
    "HEADER-CLIENT",
    "HEADER-APPVERSION"
  ],
  "bodyRefs": [],
  "responseRefs": [
    "KEY-BUNDLEFIELDS-DATE",
    "KEY-BUNDLEFIELDS-CHECKSUM",
    "KEY-BUNDLEFIELDS-RESOURCES",
    "KEY-BUNDLEFIELDS-SCHEDULES",
    "KEY-BUNDLEFIELDS-SCHEDULE",
    "KEY-BUNDLEFIELDS-SCHEDULE_COUNT",
    "KEY-BUNDLEFIELDS-COURSE_SCRIPT",
    "KEY-BUNDLEFIELDS-COURSE_PLAN",
    "KEY-BUNDLEFIELDS-CONTENT_CHECKSUM"
  ],
  "bodyEncoding": "none",
  "description": "ScheduleBundle shared Dart request declaration; the shared adapter owns URI parameter encoding, never concatenate query strings."
}
```

## API-CURRENT-SESSION

```json
{
  "unit": "none",
  "source": "REQ-20261119-tv-flutter-contract-feature-catalog sections C-D; legacy source baseline 503ce5ae",
  "consumers": [
    "SharedDartProtocolAdapters",
    "ContractTests"
  ],
  "compatibility": "Preserve wire values; unknown/missing values must not trigger playback. No credentials or endpoints.",
  "sensitive": false,
  "featureIds": [
    "FEAT-TV-DEFINE"
  ],
  "testIds": [
    "DEFINE-01",
    "DEFINE-02",
    "DEFINE-05"
  ],
  "defineId": "API-CURRENT-SESSION",
  "symbol": "CurrentSession",
  "method": "GET",
  "path": "/tv/playback-sessions/current",
  "queryRefs": [
    "KEY-QUERY-ACCOUNT_NAMESPACE",
    "KEY-QUERY-DEVICE_ID",
    "KEY-QUERY-SCREEN_NUMBER"
  ],
  "headerRefs": [
    "HEADER-CLIENT",
    "HEADER-APPVERSION"
  ],
  "bodyRefs": [],
  "responseRefs": [
    "KEY-CURRENTFIELDS-DATA",
    "KEY-CURRENTFIELDS-SESSION",
    "KEY-CURRENTFIELDS-SERVER_NOW_MS",
    "KEY-CURRENTFIELDS-ID",
    "KEY-CURRENTFIELDS-SESSION_ID",
    "KEY-CURRENTFIELDS-STATE",
    "KEY-CURRENTFIELDS-VERSION",
    "KEY-CURRENTFIELDS-SCHEDULE_ID",
    "KEY-CURRENTFIELDS-COURSE_ID",
    "KEY-CURRENTFIELDS-BUNDLE_CHECKSUM",
    "KEY-CURRENTFIELDS-SERVER_START_AT_MS",
    "KEY-CURRENTFIELDS-PAUSED_ACCUMULATED_MS",
    "KEY-CURRENTFIELDS-PAUSED_AT_MS",
    "KEY-CURRENTFIELDS-ENDED_AT_MS",
    "KEY-CURRENTFIELDS-TERMINATED_AT_MS"
  ],
  "bodyEncoding": "none",
  "description": "CurrentSession shared Dart request declaration; the shared adapter owns URI parameter encoding, never concatenate query strings."
}
```

## API-BIND-SCREEN

```json
{
  "unit": "none",
  "source": "REQ-20261119-tv-flutter-contract-feature-catalog sections C-D; legacy source baseline 503ce5ae",
  "consumers": [
    "SharedDartProtocolAdapters",
    "ContractTests"
  ],
  "compatibility": "Preserve wire values; unknown/missing values must not trigger playback. No credentials or endpoints.",
  "sensitive": false,
  "featureIds": [
    "FEAT-TV-DEFINE"
  ],
  "testIds": [
    "DEFINE-01",
    "DEFINE-02",
    "DEFINE-05"
  ],
  "defineId": "API-BIND-SCREEN",
  "symbol": "BindScreen",
  "method": "POST",
  "path": "/tv/screens/bind",
  "queryRefs": [],
  "headerRefs": [
    "HEADER-CLIENT",
    "HEADER-APPVERSION"
  ],
  "bodyRefs": [
    "KEY-SCREENSTATUSFIELDS-ACCOUNT_NAMESPACE",
    "KEY-SCREENSTATUSFIELDS-DEVICE_ID",
    "KEY-SCREENSTATUSFIELDS-SCREEN_NUMBER",
    "KEY-SCREENSTATUSFIELDS-PAIR_TOKEN",
    "KEY-SCREENSTATUSFIELDS-MQTT_CLIENT_ID",
    "KEY-SCREENSTATUSFIELDS-APP_VERSION",
    "KEY-SCREENSTATUSFIELDS-PLAYBACK_STATE",
    "KEY-SCREENSTATUSFIELDS-ACTIVE_SCHEDULE_ID",
    "KEY-SCREENSTATUSFIELDS-PREVIEW_MODE",
    "KEY-SCREENSTATUSFIELDS-PLAYBACK_SESSION_ID",
    "KEY-SCREENSTATUSFIELDS-SESSION_VERSION",
    "KEY-SCREENSTATUSFIELDS-BUNDLE_CHECKSUM",
    "KEY-SCREENSTATUSFIELDS-PLAYBACK_ELAPSED_MS",
    "KEY-SCREENSTATUSFIELDS-UPDATE_STATE",
    "KEY-SCREENSTATUSFIELDS-UPDATE_TARGET_VERSION",
    "KEY-SCREENSTATUSFIELDS-UPDATE_PROGRESS_PERCENT",
    "KEY-SCREENSTATUSFIELDS-UPDATE_MESSAGE",
    "KEY-SCREENSTATUSFIELDS-CACHE_BYTES",
    "KEY-SCREENSTATUSFIELDS-CACHE_FILE_COUNT",
    "KEY-SCREENSTATUSFIELDS-CACHE_UPDATED_AT",
    "KEY-SCREENSTATUSFIELDS-PLATFORM"
  ],
  "responseRefs": [
    "KEY-REGISTRATIONFIELDS-DATA",
    "KEY-REGISTRATIONFIELDS-ACCOUNT_NAMESPACE",
    "KEY-REGISTRATIONFIELDS-SCREEN_NUMBER",
    "KEY-REGISTRATIONFIELDS-DEVICE_ID",
    "KEY-REGISTRATIONFIELDS-ONLINE",
    "KEY-REGISTRATIONFIELDS-SERVER_NOW_MS",
    "KEY-REGISTRATIONFIELDS-SESSION_OUTDATED",
    "KEY-REGISTRATIONFIELDS-SESSION"
  ],
  "bodyEncoding": "json",
  "description": "BindScreen shared Dart request declaration; the shared adapter owns URI parameter encoding, never concatenate query strings."
}
```

## API-SCREEN-HEARTBEAT

```json
{
  "unit": "none",
  "source": "REQ-20261119-tv-flutter-contract-feature-catalog sections C-D; legacy source baseline 503ce5ae",
  "consumers": [
    "SharedDartProtocolAdapters",
    "ContractTests"
  ],
  "compatibility": "Preserve wire values; unknown/missing values must not trigger playback. No credentials or endpoints.",
  "sensitive": false,
  "featureIds": [
    "FEAT-TV-DEFINE"
  ],
  "testIds": [
    "DEFINE-01",
    "DEFINE-02",
    "DEFINE-05"
  ],
  "defineId": "API-SCREEN-HEARTBEAT",
  "symbol": "ScreenHeartbeat",
  "method": "POST",
  "path": "/tv/screens/heartbeat",
  "queryRefs": [],
  "headerRefs": [
    "HEADER-CLIENT",
    "HEADER-APPVERSION"
  ],
  "bodyRefs": [
    "KEY-SCREENSTATUSFIELDS-ACCOUNT_NAMESPACE",
    "KEY-SCREENSTATUSFIELDS-DEVICE_ID",
    "KEY-SCREENSTATUSFIELDS-SCREEN_NUMBER",
    "KEY-SCREENSTATUSFIELDS-PAIR_TOKEN",
    "KEY-SCREENSTATUSFIELDS-MQTT_CLIENT_ID",
    "KEY-SCREENSTATUSFIELDS-APP_VERSION",
    "KEY-SCREENSTATUSFIELDS-PLAYBACK_STATE",
    "KEY-SCREENSTATUSFIELDS-ACTIVE_SCHEDULE_ID",
    "KEY-SCREENSTATUSFIELDS-PREVIEW_MODE",
    "KEY-SCREENSTATUSFIELDS-PLAYBACK_SESSION_ID",
    "KEY-SCREENSTATUSFIELDS-SESSION_VERSION",
    "KEY-SCREENSTATUSFIELDS-BUNDLE_CHECKSUM",
    "KEY-SCREENSTATUSFIELDS-PLAYBACK_ELAPSED_MS",
    "KEY-SCREENSTATUSFIELDS-UPDATE_STATE",
    "KEY-SCREENSTATUSFIELDS-UPDATE_TARGET_VERSION",
    "KEY-SCREENSTATUSFIELDS-UPDATE_PROGRESS_PERCENT",
    "KEY-SCREENSTATUSFIELDS-UPDATE_MESSAGE",
    "KEY-SCREENSTATUSFIELDS-CACHE_BYTES",
    "KEY-SCREENSTATUSFIELDS-CACHE_FILE_COUNT",
    "KEY-SCREENSTATUSFIELDS-CACHE_UPDATED_AT",
    "KEY-SCREENSTATUSFIELDS-PLATFORM"
  ],
  "responseRefs": [
    "KEY-REGISTRATIONFIELDS-DATA",
    "KEY-REGISTRATIONFIELDS-ACCOUNT_NAMESPACE",
    "KEY-REGISTRATIONFIELDS-SCREEN_NUMBER",
    "KEY-REGISTRATIONFIELDS-DEVICE_ID",
    "KEY-REGISTRATIONFIELDS-ONLINE",
    "KEY-REGISTRATIONFIELDS-SERVER_NOW_MS",
    "KEY-REGISTRATIONFIELDS-SESSION_OUTDATED",
    "KEY-REGISTRATIONFIELDS-SESSION"
  ],
  "bodyEncoding": "json",
  "description": "ScreenHeartbeat shared Dart request declaration; the shared adapter owns URI parameter encoding, never concatenate query strings."
}
```

## API-APP-PACKAGES

```json
{
  "unit": "none",
  "source": "REQ-20261119-tv-flutter-contract-feature-catalog sections C-D; legacy source baseline 503ce5ae",
  "consumers": [
    "SharedDartProtocolAdapters",
    "ContractTests"
  ],
  "compatibility": "Preserve wire values; unknown/missing values must not trigger playback. No credentials or endpoints.",
  "sensitive": false,
  "featureIds": [
    "FEAT-TV-DEFINE"
  ],
  "testIds": [
    "DEFINE-01",
    "DEFINE-02",
    "DEFINE-05"
  ],
  "defineId": "API-APP-PACKAGES",
  "symbol": "AppPackages",
  "method": "GET",
  "path": "/app-packages",
  "queryRefs": [
    "KEY-QUERY-PLATFORM"
  ],
  "headerRefs": [
    "HEADER-CLIENT",
    "HEADER-APPVERSION"
  ],
  "bodyRefs": [],
  "responseRefs": [
    "KEY-PACKAGEFIELDS-DATA",
    "KEY-PACKAGEFIELDS-ID",
    "KEY-PACKAGEFIELDS-VERSION",
    "KEY-PACKAGEFIELDS-LABEL",
    "KEY-PACKAGEFIELDS-FILENAME",
    "KEY-PACKAGEFIELDS-DOWNLOAD_PATH",
    "KEY-PACKAGEFIELDS-CHECKSUM",
    "KEY-PACKAGEFIELDS-SIZE_BYTES",
    "KEY-PACKAGEFIELDS-UPDATE_TIME"
  ],
  "bodyEncoding": "none",
  "description": "AppPackages shared Dart request declaration; the shared adapter owns URI parameter encoding, never concatenate query strings."
}
```

## API-DIAGNOSTICS

```json
{
  "unit": "none",
  "source": "REQ-20261119-tv-flutter-contract-feature-catalog sections C-D; legacy source baseline 503ce5ae",
  "consumers": [
    "SharedDartProtocolAdapters",
    "ContractTests"
  ],
  "compatibility": "Preserve wire values; unknown/missing values must not trigger playback. No credentials or endpoints.",
  "sensitive": false,
  "featureIds": [
    "FEAT-TV-DEFINE"
  ],
  "testIds": [
    "DEFINE-01",
    "DEFINE-02",
    "DEFINE-05"
  ],
  "defineId": "API-DIAGNOSTICS",
  "symbol": "Diagnostics",
  "method": "POST",
  "path": "/tv/diagnostics",
  "queryRefs": [],
  "headerRefs": [
    "HEADER-CLIENT",
    "HEADER-APPVERSION",
    "HEADER-DEVICEID",
    "HEADER-NAMESPACE",
    "HEADER-SCREENNUMBER",
    "HEADER-PAIRTOKEN",
    "HEADER-LOGID"
  ],
  "bodyRefs": [
    "KEY-DIAGNOSTICFIELDS-ID",
    "KEY-DIAGNOSTICFIELDS-TYPE",
    "KEY-DIAGNOSTICFIELDS-CODE",
    "KEY-DIAGNOSTICFIELDS-MESSAGE",
    "KEY-DIAGNOSTICFIELDS-TIME",
    "KEY-DIAGNOSTICFIELDS-CONTEXT",
    "KEY-DIAGNOSTICFIELDS-DEVICE_ID",
    "KEY-DIAGNOSTICFIELDS-ACCOUNT_NAMESPACE",
    "KEY-DIAGNOSTICFIELDS-SCREEN_NUMBER",
    "KEY-DIAGNOSTICFIELDS-APP_VERSION",
    "KEY-DIAGNOSTICFIELDS-LOG_ID",
    "KEY-DIAGNOSTICFIELDS-DATA"
  ],
  "responseRefs": [
    "KEY-DIAGNOSTICFIELDS-ID",
    "KEY-DIAGNOSTICFIELDS-TYPE",
    "KEY-DIAGNOSTICFIELDS-CODE",
    "KEY-DIAGNOSTICFIELDS-MESSAGE",
    "KEY-DIAGNOSTICFIELDS-TIME",
    "KEY-DIAGNOSTICFIELDS-CONTEXT",
    "KEY-DIAGNOSTICFIELDS-DEVICE_ID",
    "KEY-DIAGNOSTICFIELDS-ACCOUNT_NAMESPACE",
    "KEY-DIAGNOSTICFIELDS-SCREEN_NUMBER",
    "KEY-DIAGNOSTICFIELDS-APP_VERSION",
    "KEY-DIAGNOSTICFIELDS-LOG_ID",
    "KEY-DIAGNOSTICFIELDS-DATA"
  ],
  "bodyEncoding": "ndjson-file",
  "description": "Diagnostics shared Dart request declaration; the shared adapter owns URI parameter encoding, never concatenate query strings."
}
```

## Compatibility and Lint Exemptions

```json
{
  "compatibility": {
    "currentEnvelope": [
      "KEY-CURRENTFIELDS-SESSION",
      "KEY-CURRENTFIELDS-DATA"
    ],
    "sessionIdAliases": [
      "KEY-CURRENTFIELDS-ID",
      "KEY-CURRENTFIELDS-SESSION_ID"
    ],
    "pairingRetainBaseline": "Paho default false observed implicitly, locked-library adapter smoke still required.",
    "applicationIdentity": "com.infini.tv.flutter; API client value stays tv-android; independent update channel must be checked by update layer.",
    "namespaceNormalization": "trim + lowercase with fixed locale; reject separators and MQTT wildcards before building topic.",
    "deviceNormalization": "trim + uppercase with fixed locale.",
    "unknownMessage": "Reject without side effects; diagnostic logging must redact payload and pair token."
  },
  "lint": {
    "scanRoots": [
      "lib",
      "android/app/src/main",
      "packages/*/lib",
      "packages/infini_tv_bridge/android/src/main",
      "bridge/src"
    ],
    "extensions": [
      ".java",
      ".kt",
      ".dart",
      ".js",
      ".mjs",
      ".ts"
    ],
    "excludedPaths": [
      {
        "path": "lib/platform/generated/",
        "reason": "Pigeon-generated typed channels; generated drift is separately verified."
      },
      {
        "path": "android/app/src/main/kotlin/com/infini/tv/flutter/platform/generated/",
        "reason": "Pigeon-generated typed channels, not handwritten protocol declarations."
      },
      {
        "path": "android/app/src/main/kotlin/com/infini/tv/flutter/platform/design/",
        "reason": "Centralized native presentation tokens only; no server/session or course decisions."
      },
      {
        "path": "android/app/src/main/kotlin/com/infini/tv/flutter/platform/contract/",
        "reason": "Constant-only local Pigeon schema and private crash capacity resources; never server/session policies. Guarded by platform resource tests."
      },
      {
        "path": "lib/presentation/design/",
        "reason": "Centralized Flutter presentation tokens only; no protocol or business policies."
      },
      {
        "path": "lib/presentation/l10n/",
        "reason": "Localized display resources and interpolation keys, not server wire literals."
      },
      {
        "path": "packages/tv_playback/lib/resources/",
        "reason": "Constant-only legacy display labels, checked by the architecture resource guard; not protocol parsing."
      },
      {
        "path": "packages/*/test/",
        "reason": "Independent Dart package test oracles; production packages/*/lib remains scanned."
      },
      {
        "path": "contracts/lib/",
        "reason": "Deterministic generated Dart declarations and public barrel; checked by generator drift verification."
      },
      {
        "path": "lib/design/",
        "reason": "Approved visual token resources, not protocol business rules."
      },
      {
        "path": "lib/l10n/",
        "reason": "Managed localization resources."
      },
      {
        "path": "packages/infini_tv_bridge/lib/src/generated/",
        "reason": "Pigeon-generated bridge bindings."
      },
      {
        "path": "packages/infini_tv_bridge/android/src/main/kotlin/com/infini/tv/bridge/generated/",
        "reason": "Pigeon-generated bridge bindings."
      },
      {
        "path": "contracts/generated/",
        "reason": "Deterministic generated declarations."
      },
      {
        "path": "tests/define/fixtures/",
        "reason": "Independent reviewed wire oracle and intentional lint samples."
      },
      {
        "path": "tests/define/",
        "reason": "Contract tooling tests explicitly assert wire compatibility."
      },
      {
        "path": "tools/define/",
        "reason": "Generator and lexer implementation, not production business logic."
      },
      {
        "path": "node_modules/",
        "reason": "Third-party library-owned constants."
      },
      {
        "path": ".git/",
        "reason": "Repository metadata."
      },
      {
        "path": ".dart_tool/",
        "reason": "Tool-managed output."
      },
      {
        "path": "build/",
        "reason": "Build output."
      }
    ],
    "libraryReferences": [
      {
        "symbol": "MqttException.REASON_CODE_CONNECT_IN_PROGRESS",
        "reason": "Paho-owned constant; observed 32110 must be verified against locked library."
      }
    ]
  }
}
```
