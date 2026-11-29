// Generated from contracts/tv_define.yaml. DO NOT EDIT.

abstract final class TvDefine {
  static const int schemaVersion = 1;
}

abstract final class RuntimeDefaults {
  // APP-RUNTIME-DEFAULTS-ROUND-TRIP-DIVISOR: round-trip sampling has two one-way legs
  static const roundTripDivisor = 2;
  // APP-RUNTIME-DEFAULTS-HEARTBEAT-INTERVAL-MS: RuntimeDefaults heartbeatIntervalMs; centralized application integration declaration.
  static const heartbeatIntervalMs = 15000;
  // APP-RUNTIME-DEFAULTS-CHECKSUM-INTERVAL-MS: RuntimeDefaults checksumIntervalMs; centralized application integration declaration.
  static const checksumIntervalMs = 300000;
  // APP-RUNTIME-DEFAULTS-PAIRING-INTERVAL-MS: RuntimeDefaults pairingIntervalMs; centralized application integration declaration.
  static const pairingIntervalMs = 10000;
  // APP-RUNTIME-DEFAULTS-MAX-HALF-RTT-MS: RuntimeDefaults maxHalfRttMs; centralized application integration declaration.
  static const maxHalfRttMs = 750;
  // APP-RUNTIME-DEFAULTS-FINISH-RETURN-MS: RuntimeDefaults finishReturnMs; centralized application integration declaration.
  static const finishReturnMs = 30000;
}

abstract final class ApplicationFields {
  // APP-CONFIG-API-FALLBACK: Explicit HTTPS backup origin in private configuration; never guessed
  static const apiFallback = "apiFallback";
  // APP-CONFIG-MQTT-FALLBACK: Explicit WSS backup origin in private configuration; never guessed
  static const mqttFallback = "mqttFallback";
  // APP-APPLICATION-FIELDS-MEDIA-RESOURCES: ApplicationFields mediaResources used by application adapters; centrally maintained.
  static const mediaResources = "mediaResources";
  // APP-APPLICATION-FIELDS-UPDATE-FEED: ApplicationFields updateFeed used by application adapters; centrally maintained.
  static const updateFeed = "updateFeed";
  // APP-APPLICATION-FIELDS-PAIRING-SCHEME: ApplicationFields pairingScheme used by application adapters; centrally maintained.
  static const pairingScheme = "infini-tv";
  // APP-APPLICATION-FIELDS-PAIRING-HOST: ApplicationFields pairingHost used by application adapters; centrally maintained.
  static const pairingHost = "pair";
  // APP-APPLICATION-FIELDS-IDENTITY: ApplicationFields identity; centralized application integration declaration.
  static const identity = "device_identity";
  // APP-APPLICATION-FIELDS-CONFIGURATION: ApplicationFields configuration; centralized application integration declaration.
  static const configuration = "connection_configuration";
  // APP-APPLICATION-FIELDS-OFFLINE-PREFIX: ApplicationFields offlinePrefix; centralized application integration declaration.
  static const offlinePrefix = "offline_bundle";
  // APP-APPLICATION-FIELDS-LOCALE: ApplicationFields locale; centralized application integration declaration.
  static const locale = "locale";
  // APP-APPLICATION-FIELDS-NAMESPACE: ApplicationFields namespace; centralized application integration declaration.
  static const namespace = "namespace";
  // APP-APPLICATION-FIELDS-SCREEN: ApplicationFields screen; centralized application integration declaration.
  static const screen = "screen";
  // APP-APPLICATION-FIELDS-DEVICE-ID: ApplicationFields deviceId; centralized application integration declaration.
  static const deviceId = "deviceId";
  // APP-APPLICATION-FIELDS-PAIR-TOKEN: ApplicationFields pairToken; centralized application integration declaration.
  static const pairToken = "pairToken";
  // APP-APPLICATION-FIELDS-API-BASE: ApplicationFields apiBase; centralized application integration declaration.
  static const apiBase = "apiBase";
  // APP-APPLICATION-FIELDS-MQTT-BROKER: ApplicationFields mqttBroker; centralized application integration declaration.
  static const mqttBroker = "mqttBroker";
  // APP-APPLICATION-FIELDS-MQTT-USERNAME: ApplicationFields mqttUsername; centralized application integration declaration.
  static const mqttUsername = "mqttUsername";
  // APP-APPLICATION-FIELDS-MQTT-PASSWORD: ApplicationFields mqttPassword; centralized application integration declaration.
  static const mqttPassword = "mqttPassword";
  // APP-APPLICATION-FIELDS-LOCAL-MEDIA: ApplicationFields localMedia; centralized application integration declaration.
  static const localMedia = "localMedia";
  // APP-APPLICATION-FIELDS-MEDIA-READY: ApplicationFields mediaReady; centralized application integration declaration.
  static const mediaReady = "mediaReady";
  // APP-APPLICATION-FIELDS-COURSES: ApplicationFields courses; centralized application integration declaration.
  static const courses = "courses";
  // APP-APPLICATION-FIELDS-PAYLOAD: ApplicationFields payload; centralized application integration declaration.
  static const payload = "payload";
  // APP-APPLICATION-FIELDS-SCHEDULE-ID: ApplicationFields scheduleId; centralized application integration declaration.
  static const scheduleId = "scheduleId";
  // APP-APPLICATION-FIELDS-COURSE-ID: ApplicationFields courseId; centralized application integration declaration.
  static const courseId = "courseId";
  // APP-APPLICATION-FIELDS-DATE: ApplicationFields date; centralized application integration declaration.
  static const date = "date";
  // APP-APPLICATION-FIELDS-START-TIME: ApplicationFields startTime; centralized application integration declaration.
  static const startTime = "startTime";
  // APP-APPLICATION-FIELDS-DISPLAY: ApplicationFields display; centralized application integration declaration.
  static const display = "display";
  // APP-APPLICATION-FIELDS-LOGO-URL: ApplicationFields logoUrl; centralized application integration declaration.
  static const logoUrl = "logoUrl";
  // APP-APPLICATION-FIELDS-NUMBER: ApplicationFields number; centralized application integration declaration.
  static const number = "number";
  // APP-APPLICATION-FIELDS-SETS: ApplicationFields sets; centralized application integration declaration.
  static const sets = "sets";
  // APP-APPLICATION-FIELDS-WORK: ApplicationFields work; centralized application integration declaration.
  static const work = "work";
  // APP-APPLICATION-FIELDS-REST: ApplicationFields rest; centralized application integration declaration.
  static const rest = "rest";
  // APP-APPLICATION-FIELDS-SWITCH-TEXT: ApplicationFields switchText; centralized application integration declaration.
  static const switchText = "switch";
  // APP-APPLICATION-FIELDS-CHECKSUM: ApplicationFields checksum; centralized application integration declaration.
  static const checksum = "checksum";
  // APP-APPLICATION-FIELDS-LANGUAGE: ApplicationFields language; centralized application integration declaration.
  static const language = "language";
}

abstract final class CoursePolicy {
  // APP-COURSE-ROTATION-TYPES: Allowed course rotation modes; preserve current Android compatibility order
  static const allowedRotationTypes = <String>["REGION", "LANE", "SNAKE"];
  // APP-COURSE-POLICY-TIME-ZONE-OFFSET-MINUTES: CoursePolicy timeZoneOffsetMinutes used by application adapters; centrally maintained.
  static const timeZoneOffsetMinutes = 480;
  // COURSE-DEFAULT-ROTATION-TYPE: Default rotation only for absent or blank metadata; explicit rotation values are preserved.
  static const defaultRotationType = "REGION";
  // COURSE-TIME-ZONE: Business schedule date zone independent of device timezone.
  static const timeZone = "Asia/Shanghai";
}

abstract final class DiagnosticPolicy {
  // APP-DIAGNOSTIC-POLICY-ID-ENTROPY-BYTES: 256-bit random diagnostic id seed
  static const idEntropyBytes = 32;
  // APP-DIAGNOSTIC-POLICY-BYTE-VALUES: Possible values of each secure random diagnostic ID byte
  static const byteValueCount = 256;
  // APP-DIAGNOSTIC-POLICY-FILENAME-ID-GROUP: NDJSON filename regex capture index for log id
  static const filenameIdGroup = 2;
  // APP-DIAGNOSTIC-POLICY-MAX-STRING-LENGTH: DiagnosticPolicy maxStringLength used by application adapters; centrally maintained.
  static const maxStringLength = 1024;
  // APP-DIAGNOSTIC-POLICY-MAX-DEPTH: DiagnosticPolicy maxDepth used by application adapters; centrally maintained.
  static const maxDepth = 6;
  // APP-DIAGNOSTIC-POLICY-MAX-COLLECTION-ENTRIES: DiagnosticPolicy maxCollectionEntries used by application adapters; centrally maintained.
  static const maxCollectionEntries = 32;
  // POLICY-DIAGNOSTIC-POLICY-RETENTION-MS: Ten day local outbox retention, not thirty days.
  static const retentionMs = 864000000;
  // POLICY-DIAGNOSTIC-POLICY-MAX-FILES: Local outbox file limit.
  static const maxFiles = 128;
  // POLICY-DIAGNOSTIC-POLICY-MAX-BYTES: Local outbox byte limit of two MiB.
  static const maxBytes = 2097152;
}

abstract final class PairingPolicy {
  // APP-PAIRING-POLICY-TOKEN-ENTROPY-BYTES: legacy readOrCreatePairToken eight uppercase hex digits, Random.secure
  static const tokenEntropyBytes = 4;
  // APP-PAIRING-POLICY-BYTE-VALUE-COUNT: one random byte values
  static const byteValueCount = 256;
  // APP-PAIRING-POLICY-HEX-RADIX: hexadecimal pair token
  static const hexRadix = 16;
  // APP-PAIRING-POLICY-HEX-BYTE-DIGITS: two hex digits per byte
  static const hexByteDigits = 2;
}

abstract final class PlaybackPolicy {
  // APP-PLAYBACK-POLICY-BINARY-SEARCH-DIVISOR: upper-mid binary search splits interval in half
  static const binarySearchDivisor = 2;
  // APP-PLAYBACK-POLICY-PLAN-SCHEMA-VERSION: PlaybackPolicy planSchemaVersion; centralized application integration declaration.
  static const planSchemaVersion = 1;
  // APP-PLAYBACK-POLICY-WARMUP-READY-SECONDS: PlaybackPolicy warmupReadySeconds; centralized application integration declaration.
  static const warmupReadySeconds = 15;
  // APP-PLAYBACK-POLICY-WORKOUT-READY-SECONDS: PlaybackPolicy workoutReadySeconds; centralized application integration declaration.
  static const workoutReadySeconds = 15;
  // APP-PLAYBACK-POLICY-COOLDOWN-READY-SECONDS: PlaybackPolicy cooldownReadySeconds; centralized application integration declaration.
  static const cooldownReadySeconds = 10;
  // APP-PLAYBACK-POLICY-WATERFALL-WINDOW-SIZE: PlaybackPolicy waterfallWindowSize; centralized application integration declaration.
  static const waterfallWindowSize = 3;
  // APP-PLAYBACK-POLICY-TRANSITION-RETAINED-NUMERATOR: PlaybackPolicy transitionRetainedNumerator; centralized application integration declaration.
  static const transitionRetainedNumerator = 2;
  // APP-PLAYBACK-POLICY-TRANSITION-RETAINED-DENOMINATOR: PlaybackPolicy transitionRetainedDenominator; centralized application integration declaration.
  static const transitionRetainedDenominator = 3;
}

abstract final class ScheduleFields {
  // APP-SCHEDULE-FIELDS-TYPES: ScheduleFields types canonical definition.
  static const types = "types";
  // APP-SCHEDULE-FIELDS-COURSE-TYPES: ScheduleFields courseTypes canonical definition.
  static const courseTypes = "courseTypes";
  // APP-SCHEDULE-FIELDS-COURSE: ScheduleFields course used by application adapters; centrally maintained.
  static const course = "course";
  // APP-SCHEDULE-FIELDS-SCRIPT: ScheduleFields script used by application adapters; centrally maintained.
  static const script = "script";
  // APP-SCHEDULE-FIELDS-BEGIN-TIME: ScheduleFields beginTime used by application adapters; centrally maintained.
  static const beginTime = "beginTime";
  // APP-SCHEDULE-FIELDS-DURATION: ScheduleFields duration used by application adapters; centrally maintained.
  static const duration = "duration";
  // APP-SCHEDULE-FIELDS-COURSE-NAME: ScheduleFields courseName used by application adapters; centrally maintained.
  static const courseName = "courseName";
  // APP-SCHEDULE-FIELDS-LOGO-MEDIA: ScheduleFields logoMedia used by application adapters; centrally maintained.
  static const logoMedia = "logoMedia";
  // APP-SCHEDULE-FIELDS-SET: ScheduleFields set used by application adapters; centrally maintained.
  static const set = "set";
  // APP-SCHEDULE-FIELDS-WORK: ScheduleFields work used by application adapters; centrally maintained.
  static const work = "work";
  // APP-SCHEDULE-FIELDS-REST: ScheduleFields rest used by application adapters; centrally maintained.
  static const rest = "rest";
  // APP-SCHEDULE-FIELDS-SWITCH-KEY: ScheduleFields switchKey used by application adapters; centrally maintained.
  static const switchKey = "switch";
  // APP-SCHEDULE-FIELDS-PORT: ScheduleFields port used by application adapters; centrally maintained.
  static const port = "port";
  // APP-SCHEDULE-FIELDS-LEADER: ScheduleFields leader used by application adapters; centrally maintained.
  static const leader = "leader";
  // APP-SCHEDULE-FIELDS-SCHEDULE-DISPLAY: ScheduleFields scheduleDisplay used by application adapters; centrally maintained.
  static const scheduleDisplay = "scheduleDisplay";
  // APP-SCHEDULE-FIELDS-DISPLAY-FIELDS: ScheduleFields displayFields used by application adapters; centrally maintained.
  static const displayFields = "displayFields";
  // APP-SCHEDULE-FIELDS-SITE-RULES: ScheduleFields siteRules used by application adapters; centrally maintained.
  static const siteRules = "siteRules";
  // APP-SCHEDULE-FIELDS-TV-DISPLAY: ScheduleFields tvDisplay used by application adapters; centrally maintained.
  static const tvDisplay = "tvDisplay";
  // APP-SCHEDULE-FIELDS-TV-SCHEDULE: ScheduleFields tvSchedule used by application adapters; centrally maintained.
  static const tvSchedule = "tvSchedule";
  // APP-SCHEDULE-FIELDS-CONTENT-CHECKSUM: ScheduleFields contentChecksum used by application adapters; centrally maintained.
  static const contentChecksum = "contentChecksum";
}

abstract final class ScheduleDisplayAliases {
  // APP-SCHEDULE-DISPLAY-ALIASES-SET: ScheduleDisplayAliases set canonical definition.
  static const set = <String>["set", "Set", "setText", "SetText", "manualSet", "scheduleSet"];
  // APP-SCHEDULE-DISPLAY-ALIASES-WORK: ScheduleDisplayAliases work canonical definition.
  static const work = <String>["work", "Work", "workText", "WorkText", "manualWork", "scheduleWork"];
  // APP-SCHEDULE-DISPLAY-ALIASES-REST: ScheduleDisplayAliases rest canonical definition.
  static const rest = <String>["rest", "Rest", "restText", "RestText", "manualRest", "scheduleRest"];
  // APP-SCHEDULE-DISPLAY-ALIASES-SWITCH-KEY: ScheduleDisplayAliases switchKey canonical definition.
  static const switchKey = <String>["switch", "Switch", "switchText", "SwitchText", "manualSwitch", "scheduleSwitch"];
  // APP-SCHEDULE-DISPLAY-ALIASES-PORT: ScheduleDisplayAliases port canonical definition.
  static const port = <String>["port", "Port", "portText", "PortText", "manualPort", "schedulePort"];
  // APP-SCHEDULE-DISPLAY-ALIASES-LEADER: ScheduleDisplayAliases leader canonical definition.
  static const leader = <String>["leader", "Leader", "leaderText", "LeaderText", "manualLeader", "scheduleLeader"];
}

abstract final class PlanFields {
  // APP-PLAN-FIELDS-ACTION-ID: PlanFields actionId canonical definition.
  static const actionId = "actionId";
  // APP-PLAN-FIELDS-ACTION-NAME: PlanFields actionName canonical definition.
  static const actionName = "actionName";
  // APP-PLAN-FIELDS-MEDIA-IDENTITY: PlanFields mediaIdentity canonical definition.
  static const mediaIdentity = "mediaIdentity";
  // APP-PLAN-FIELDS-STATION-LABEL: PlanFields stationLabel canonical definition.
  static const stationLabel = "stationLabel";
  // APP-PLAN-FIELDS-REPS: PlanFields reps canonical definition.
  static const reps = "reps";
  // APP-PLAN-FIELDS-CUE-TEXT: PlanFields cueText canonical definition.
  static const cueText = "cueText";
  // APP-PLAN-FIELDS-ROW: PlanFields row canonical definition.
  static const row = "row";
  // APP-PLAN-FIELDS-COLUMN: PlanFields column canonical definition.
  static const column = "column";
  // APP-PLAN-FIELDS-SOURCE-INDEX: PlanFields sourceIndex canonical definition.
  static const sourceIndex = "sourceIndex";
  // APP-PLAN-FIELDS-LAYOUT: PlanFields layout canonical definition.
  static const layout = "layout";
  // APP-PLAN-FIELDS-LABEL: PlanFields label canonical definition.
  static const label = "label";
  // APP-PLAN-FIELDS-STAGE-LABEL: PlanFields stageLabel canonical definition.
  static const stageLabel = "stageLabel";
  // APP-PLAN-FIELDS-SECONDARY-TEXT: PlanFields secondaryText canonical definition.
  static const secondaryText = "secondaryText";
  // APP-PLAN-FIELDS-CUE: PlanFields cue canonical definition.
  static const cue = "cue";
  // APP-PLAN-FIELDS-FULL-SCREEN: PlanFields fullScreen canonical definition.
  static const fullScreen = "fullScreen";
  // APP-PLAN-FIELDS-WORK: PlanFields work canonical definition.
  static const work = "work";
  // APP-PLAN-FIELDS-COMPLETED-DOTS: PlanFields completedDots canonical definition.
  static const completedDots = "completedDots";
  // APP-PLAN-FIELDS-TOTAL-DOTS: PlanFields totalDots canonical definition.
  static const totalDots = "totalDots";
  // APP-PLAN-FIELDS-ACTIVE-TILE-INDEX: PlanFields activeTileIndex canonical definition.
  static const activeTileIndex = "activeTileIndex";
  // APP-PLAN-FIELDS-WATERFALL-WINDOW-START: PlanFields waterfallWindowStart canonical definition.
  static const waterfallWindowStart = "waterfallWindowStart";
  // APP-PLAN-FIELDS-TILES: PlanFields tiles canonical definition.
  static const tiles = "tiles";
  // APP-PLAN-FIELDS-ROW-LAYOUTS: PlanFields rowLayouts canonical definition.
  static const rowLayouts = "rowLayouts";
  // APP-PLAN-FIELDS-ID: PlanFields id canonical definition.
  static const id = "id";
  // APP-PLAN-FIELDS-START-MS: PlanFields startMs canonical definition.
  static const startMs = "startMs";
  // APP-PLAN-FIELDS-DURATION-MS: PlanFields durationMs canonical definition.
  static const durationMs = "durationMs";
  // APP-PLAN-FIELDS-COUNTDOWN-END-MS: PlanFields countdownEndMs canonical definition.
  static const countdownEndMs = "countdownEndMs";
  // APP-PLAN-FIELDS-PHASE: PlanFields phase canonical definition.
  static const phase = "phase";
  // APP-PLAN-FIELDS-POD-INDEX: PlanFields podIndex canonical definition.
  static const podIndex = "podIndex";
  // APP-PLAN-FIELDS-ROUND-INDEX: PlanFields roundIndex canonical definition.
  static const roundIndex = "roundIndex";
  // APP-PLAN-FIELDS-SET-INDEX: PlanFields setIndex canonical definition.
  static const setIndex = "setIndex";
  // APP-PLAN-FIELDS-VIEW: PlanFields view canonical definition.
  static const view = "view";
  // APP-PLAN-FIELDS-TITLE: PlanFields title canonical definition.
  static const title = "title";
  // APP-PLAN-FIELDS-ITEMS: PlanFields items canonical definition.
  static const items = "items";
  // APP-PLAN-FIELDS-SCHEMA-VERSION: PlanFields schemaVersion canonical definition.
  static const schemaVersion = "schemaVersion";
  // APP-PLAN-FIELDS-PHYSICAL-SCREEN: PlanFields physicalScreen canonical definition.
  static const physicalScreen = "physicalScreen";
  // APP-PLAN-FIELDS-LOGICAL-SCREEN: PlanFields logicalScreen canonical definition.
  static const logicalScreen = "logicalScreen";
  // APP-PLAN-FIELDS-INFORMATION-ONLY: PlanFields informationOnly canonical definition.
  static const informationOnly = "informationOnly";
  // APP-PLAN-FIELDS-COURSE-ID: PlanFields courseId canonical definition.
  static const courseId = "courseId";
  // APP-PLAN-FIELDS-COURSE-NAME: PlanFields courseName canonical definition.
  static const courseName = "courseName";
  // APP-PLAN-FIELDS-COURSE-VERSION: PlanFields courseVersion canonical definition.
  static const courseVersion = "courseVersion";
  // APP-PLAN-FIELDS-TOTAL-MS: PlanFields totalMs canonical definition.
  static const totalMs = "totalMs";
  // APP-PLAN-FIELDS-TRAINING-START-MS: PlanFields trainingStartMs canonical definition.
  static const trainingStartMs = "trainingStartMs";
  // APP-PLAN-FIELDS-TRAINING-TOTAL-MS: PlanFields trainingTotalMs canonical definition.
  static const trainingTotalMs = "trainingTotalMs";
  // APP-PLAN-FIELDS-STAGES: PlanFields stages canonical definition.
  static const stages = "stages";
  // APP-PLAN-FIELDS-PREVIEW: PlanFields preview canonical definition.
  static const preview = "preview";
  // APP-PLAN-FIELDS-PREVIEW-REMAINING-MS: PlanFields previewRemainingMs canonical definition.
  static const previewRemainingMs = "previewRemainingMs";
  // APP-PLAN-FIELDS-COURSE-PLAN: PlanFields coursePlan canonical definition.
  static const coursePlan = "coursePlan";
  // APP-PLAN-FIELDS-WARNINGS: PlanFields warnings canonical definition.
  static const warnings = "warnings";
}

abstract final class TransportPolicy {
  // APP-TRANSPORT-POLICY-CONNECT-TIMEOUT-MS: TransportPolicy connectTimeoutMs; centralized application integration declaration.
  static const connectTimeoutMs = 8000;
  // APP-TRANSPORT-POLICY-SEND-TIMEOUT-MS: TransportPolicy sendTimeoutMs; centralized application integration declaration.
  static const sendTimeoutMs = 20000;
  // APP-TRANSPORT-POLICY-RECEIVE-TIMEOUT-MS: TransportPolicy receiveTimeoutMs; centralized application integration declaration.
  static const receiveTimeoutMs = 20000;
  // APP-TRANSPORT-POLICY-DOWNLOAD-TIMEOUT-MS: TransportPolicy downloadTimeoutMs; centralized application integration declaration.
  static const downloadTimeoutMs = 60000;
  // APP-TRANSPORT-POLICY-GET-MAX-ATTEMPTS: TransportPolicy getMaxAttempts; centralized application integration declaration.
  static const getMaxAttempts = 3;
  // APP-TRANSPORT-POLICY-GET-RETRY-DELAY-MS: TransportPolicy getRetryDelayMs; centralized application integration declaration.
  static const getRetryDelayMs = 1000;
  // APP-TRANSPORT-POLICY-MAX-PENDING-MEDIA: TransportPolicy maxPendingMedia; centralized application integration declaration.
  static const maxPendingMedia = 32;
  // APP-TRANSPORT-POLICY-MAX-MQTT-PAYLOAD-BYTES: TransportPolicy maxMqttPayloadBytes; centralized application integration declaration.
  static const maxMqttPayloadBytes = 262144;
}

abstract final class CourseFields {
  // APP-COURSE-FIELDS-SECTIONS: CourseFields sections; centralized application integration declaration.
  static const sections = "sections";
  // APP-COURSE-FIELDS-WARMUP: CourseFields warmup; centralized application integration declaration.
  static const warmup = "warmup";
  // APP-COURSE-FIELDS-COOLDOWN: CourseFields cooldown; centralized application integration declaration.
  static const cooldown = "cooldown";
  // APP-COURSE-FIELDS-PLAN: CourseFields plan; centralized application integration declaration.
  static const plan = "plan";
  // APP-COURSE-FIELDS-TRAINING-PANEL: CourseFields trainingPanel; centralized application integration declaration.
  static const trainingPanel = "trainingPanel";
  // APP-COURSE-FIELDS-READY-DURATIONS: CourseFields readyDurations; centralized application integration declaration.
  static const readyDurations = "readyDurations";
  // APP-COURSE-FIELDS-WARMUP-SECONDS: CourseFields warmupSeconds; centralized application integration declaration.
  static const warmupSeconds = "warmupSeconds";
  // APP-COURSE-FIELDS-WORKOUT-SECONDS: CourseFields workoutSeconds; centralized application integration declaration.
  static const workoutSeconds = "workoutSeconds";
  // APP-COURSE-FIELDS-COOLDOWN-SECONDS: CourseFields cooldownSeconds; centralized application integration declaration.
  static const cooldownSeconds = "cooldownSeconds";
  // APP-COURSE-FIELDS-ID: CourseFields id; centralized application integration declaration.
  static const id = "id";
  // APP-COURSE-FIELDS-NAME: CourseFields name; centralized application integration declaration.
  static const nameKey = "name";
  // APP-COURSE-FIELDS-VERSION: CourseFields version; centralized application integration declaration.
  static const version = "version";
  // APP-COURSE-FIELDS-CREATOR: CourseFields creator; centralized application integration declaration.
  static const creator = "creator";
  // APP-COURSE-FIELDS-DESCRIPTION: CourseFields description; centralized application integration declaration.
  static const description = "description";
  // APP-COURSE-FIELDS-TOPIC: CourseFields topic; centralized application integration declaration.
  static const topic = "topic";
  // APP-COURSE-FIELDS-SET-COUNT: CourseFields setCount; centralized application integration declaration.
  static const setCount = "setCount";
  // APP-COURSE-FIELDS-BREAK-COUNT: CourseFields breakCount; centralized application integration declaration.
  static const breakCount = "breakCount";
  // APP-COURSE-FIELDS-TITLE: CourseFields title; centralized application integration declaration.
  static const title = "title";
  // APP-COURSE-FIELDS-ITEMS: CourseFields items; centralized application integration declaration.
  static const items = "items";
  // APP-COURSE-FIELDS-ACTION-ID: CourseFields actionId; centralized application integration declaration.
  static const actionId = "actionId";
  // APP-COURSE-FIELDS-ACTION-NAME: CourseFields actionName; centralized application integration declaration.
  static const actionName = "actionName";
  // APP-COURSE-FIELDS-MEDIA-URL: CourseFields mediaUrl; centralized application integration declaration.
  static const mediaUrl = "mediaUrl";
  // APP-COURSE-FIELDS-SECONDS: CourseFields seconds; centralized application integration declaration.
  static const seconds = "seconds";
  // APP-COURSE-FIELDS-CUE: CourseFields cue; centralized application integration declaration.
  static const cue = "cue";
  // APP-COURSE-FIELDS-VIDEO-GROUPS: CourseFields videoGroups; centralized application integration declaration.
  static const videoGroups = "videoGroups";
  // APP-COURSE-FIELDS-SCREEN-COUNT: CourseFields screenCount; centralized application integration declaration.
  static const screenCount = "screenCount";
  // APP-COURSE-FIELDS-SCREENS: CourseFields screens; centralized application integration declaration.
  static const screens = "screens";
  // APP-COURSE-FIELDS-STATION-LABEL: CourseFields stationLabel; centralized application integration declaration.
  static const stationLabel = "stationLabel";
  // APP-COURSE-FIELDS-STATION-NUMBER: CourseFields stationNumber; centralized application integration declaration.
  static const stationNumber = "stationNumber";
  // APP-COURSE-FIELDS-TARGET: CourseFields target; centralized application integration declaration.
  static const target = "target";
  // APP-COURSE-FIELDS-TEXT: CourseFields text; centralized application integration declaration.
  static const text = "text";
  // APP-COURSE-FIELDS-LABEL: CourseFields label; centralized application integration declaration.
  static const label = "label";
  // APP-COURSE-FIELDS-DISPLAY: CourseFields display; centralized application integration declaration.
  static const display = "display";
  // APP-COURSE-FIELDS-DISPLAY-TEXT: CourseFields displayText; centralized application integration declaration.
  static const displayText = "displayText";
  // APP-COURSE-FIELDS-VALUE: CourseFields value; centralized application integration declaration.
  static const value = "value";
  // APP-COURSE-FIELDS-UNIT: CourseFields unit; centralized application integration declaration.
  static const unit = "unit";
  // APP-COURSE-FIELDS-VIDEO-GROUP-ID: CourseFields videoGroupId; centralized application integration declaration.
  static const videoGroupId = "videoGroupId";
  // APP-COURSE-FIELDS-SET-CONFIGS: CourseFields setConfigs; centralized application integration declaration.
  static const setConfigs = "setConfigs";
  // KEY-COURSEFIELDS-METADATA: CourseFields DTO field metadata; scope is distinct from other DTOs.
  static const metadata = "metadata";
  // KEY-COURSEFIELDS-TRAINING: CourseFields DTO field training; scope is distinct from other DTOs.
  static const training = "training";
  // KEY-COURSEFIELDS-PODS: CourseFields DTO field pods; scope is distinct from other DTOs.
  static const pods = "pods";
  // KEY-COURSEFIELDS-ENDING: CourseFields DTO field ending; scope is distinct from other DTOs.
  static const ending = "ending";
  // KEY-COURSEFIELDS-ENDING_SECONDS: CourseFields DTO field endingSeconds; scope is distinct from other DTOs.
  static const endingSeconds = "endingSeconds";
  // KEY-COURSEFIELDS-STATION_FLOW: CourseFields DTO field stationFlow; scope is distinct from other DTOs.
  static const stationFlow = "stationFlow";
  // KEY-COURSEFIELDS-STATION_RULES: CourseFields DTO field stationRules; scope is distinct from other DTOs.
  static const stationRules = "stationRules";
  // KEY-COURSEFIELDS-LOOP_COUNT: CourseFields DTO field loopCount; scope is distinct from other DTOs.
  static const loopCount = "loopCount";
  // KEY-COURSEFIELDS-SCREEN_INDEX: CourseFields DTO field screenIndex; scope is distinct from other DTOs.
  static const screenIndex = "screenIndex";
  // KEY-COURSEFIELDS-STATION_REST_SECONDS: CourseFields DTO field stationRestSeconds; scope is distinct from other DTOs.
  static const stationRestSeconds = "stationRestSeconds";
  // KEY-COURSEFIELDS-WORK_SECONDS: CourseFields DTO field workSeconds; scope is distinct from other DTOs.
  static const workSeconds = "workSeconds";
  // KEY-COURSEFIELDS-REST_SECONDS: CourseFields DTO field restSeconds; scope is distinct from other DTOs.
  static const restSeconds = "restSeconds";
  // KEY-COURSEFIELDS-DEFAULT_HYDRATE_SECONDS: CourseFields DTO field defaultHydrateSeconds; scope is distinct from other DTOs.
  static const defaultHydrateSeconds = "defaultHydrateSeconds";
  // KEY-COURSEFIELDS-ROTATION_TYPE: CourseFields DTO field rotationType; scope is distinct from other DTOs.
  static const rotationType = "rotationType";
  // KEY-COURSEFIELDS-ROW_LAYOUTS: CourseFields DTO field rowLayouts; scope is distinct from other DTOs.
  static const rowLayouts = "rowLayouts";
  // KEY-COURSEFIELDS-VIDEO_CARDS: CourseFields DTO field videoCards; scope is distinct from other DTOs.
  static const videoCards = "videoCards";
}

abstract final class IntegerCompatibilityPolicy {
  // POLICY-INTEGER-COMPATIBILITY-SIGNED-INT-BITS: Signed Java int width for explicit legacy retry failedAttempt subtraction/conversion only; preserve the characterized two's-complement wrap before exponent clamping.
  static const signedIntBits = 32;
  // POLICY-INTEGER-COMPATIBILITY-SIGNED-LONG-BITS: Signed Java long width for explicit legacy retry decimal parsing and millisecond multiplication/conversion only; derive the sign magnitude shift from signedLongBits - 1.
  static const signedLongBits = 64;
}

abstract final class TextCompatibilityPolicy {
  // POLICY-TEXT-COMPATIBILITY-MAX-TRIMMED-CODE-UNIT: Inclusive upper bound for leading and trailing UTF-16 code units removed by legacy Java String.trim(); remove U+0000 through U+0020 only, preserving interior code units.
  static const maxTrimmedCodeUnit = 32;
}

abstract final class TimeDisplayPolicy {
  // POLICY-TIME-DISPLAY-CLOCK-FIELD-MIN-DIGITS: Minimum decimal digits for padded minute/second clock fields; zero-pad short fields without truncating longer values. Compact sub-minute countdowns remain unpadded.
  static const clockFieldMinDigits = 2;
}

abstract final class MediaRetryPolicy {
  // MEDIA-RETRY-MAX-BACKOFF-EXPONENT: Caps the legacy shift exponent; without Retry-After the 1000ms base reaches 16000ms, distinct from the 30000ms overall ceiling.
  static const maxBackoffExponent = 4;
  // POLICY-MEDIA-RETRY-POLICY-MAX-ATTEMPTS-PER-URL: Total attempts per URL including initial request.
  static const maxAttemptsPerUrl = 3;
  // POLICY-MEDIA-RETRY-POLICY-BASE-DELAY-MS: Bounded exponential retry base.
  static const baseDelayMs = 1000;
  // POLICY-MEDIA-RETRY-POLICY-MAX-DELAY-MS: Delay ceiling; account for valid Retry-After.
  static const maxDelayMs = 30000;
  // POLICY-MEDIA-RETRY-POLICY-RETRYABLE-STATUSES: Only listed transient statuses eligible for retry.
  static const retryableStatuses = <int>[408, 425, 429, 500, 502, 503, 504];
}

abstract final class TrainingLayoutPolicy {
  // LAYOUT-VIDEO-ASPECT-WIDTH: Width component of the 16:9 video aspect ratio; preserve floating-point ratio arithmetic before rounding.
  static const videoAspectWidth = 16;
  // LAYOUT-VIDEO-ASPECT-HEIGHT: Height component of the 16:9 video aspect ratio; preserve floating-point ratio arithmetic before rounding.
  static const videoAspectHeight = 9;
  // LAYOUT-COMPACT-ROW-THRESHOLD: At or above this row count use compact spacing; not a maximum row count.
  static const compactRowThreshold = 5;
  // LAYOUT-MEDIUM-ROW-THRESHOLD: At or above this row count use medium spacing unless the compact threshold applies.
  static const mediumRowThreshold = 3;
  // LAYOUT-LEGACY-SINGLE-COLUMN-CARD-COUNT: Legacy absent-layout fallback for exactly three cards uses one column; distinct from spacing thresholds and HTTP retry attempts.
  static const legacySingleColumnCardCount = 3;
  // LAYOUT-DOUBLE-COLUMN-COUNT: Explicit double-column row width and grid split; not SWITCH pair width.
  static const doubleColumnCount = 2;
}

abstract final class TimelinePolicy {
  // TIMELINE-SWITCH-PAIR-CARD-COUNT: Two cards form an AB pair; loopCount remains a round count, not the number of pairs or layout columns.
  static const switchPairCardCount = 2;
}

abstract final class MqttTopics {
  // MQTT-TOPIC-CONTROL: Venue control subscription; namespace is normalized by adapter.
  static const control = "infini/tv/control/{namespace}";
  // MQTT-TOPIC-SESSION: Session notification subscription; fetch current for authority.
  static const session = "infini/tv/session/{namespace}";
  // MQTT-TOPIC-PAIRING: TV publication only, never subscribe.
  static const pairing = "infini/tv/pairing";
  // MQTT-UNBOUND: Unbound scope placeholder, not an authorized venue.
  static const unboundNamespace = "__unbound__";
  // MQTT-TOPIC-CONTROL-UNBOUND: Unbound exact subscription derived from template.
  static const controlUnbound = "infini/tv/control/__unbound__";
  // MQTT-TOPIC-SESSION-UNBOUND: Unbound exact subscription derived from template.
  static const sessionUnbound = "infini/tv/session/__unbound__";
}

abstract final class MqttPolicy {
  // POLICY-MQTT-POLICY-CONNECT-TIMEOUT-SECONDS: MQTT connection timeout, not milliseconds.
  static const connectTimeoutSeconds = 8;
  // POLICY-MQTT-POLICY-KEEP-ALIVE-SECONDS: MQTT keepalive, distinct from application heartbeat.
  static const keepAliveSeconds = 60;
  // POLICY-MQTT-POLICY-CLEAN-SESSION: Preserve clean-session connection behavior.
  static const cleanSession = true;
  // POLICY-MQTT-POLICY-AUTOMATIC-RECONNECT: Library reconnect enabled; no second unbounded retry loop.
  static const automaticReconnect = true;
  // POLICY-MQTT-POLICY-SUBSCRIPTION-QOS: TV requests QoS 1 on both scoped topics.
  static const subscriptionQos = 1;
  // POLICY-MQTT-POLICY-CONTROL-PUBLISH-QOS: Server control notification publication QoS, distinct from subscription.
  static const controlPublishQos = 0;
  // POLICY-MQTT-POLICY-SESSION-PUBLISH-QOS: Server session publication QoS.
  static const sessionPublishQos = 1;
  // POLICY-MQTT-POLICY-PAIRING-PUBLISH-QOS: TV presence and unbound publication QoS.
  static const pairingPublishQos = 0;
  // POLICY-MQTT-POLICY-PUBLISH-RETAIN: Server explicit false; pairing library default false remains baseline-unverified.
  static const publishRetain = false;
}

abstract final class SecureFallback {
  // POLICY-SECURE-FALLBACK-FAILURE-THRESHOLD: Count eligible failures separately per transport.
  static const failureThreshold = 2;
}

abstract final class CurrentSessionPolicy {
  // POLICY-CURRENT-SESSION-POLICY-MIN-INTERVAL-MS: Coalesce repeated current fetches, not preview TTL.
  static const minIntervalMs = 800;
  // POLICY-CURRENT-SESSION-POLICY-ERROR-BACKOFF-MS: Backoff after current fetch failure.
  static const errorBackoffMs = 2000;
}

abstract final class ScreenMapping {
  // POLICY-SCREEN-MAPPING-LOGICAL-TO-PHYSICAL: Index zero is logical screen one; only these screens cache video.
  static const logicalToPhysical = <int>[1, 3, 5];
  // POLICY-SCREEN-MAPPING-METADATA-ONLY: Information screens must not download MP4.
  static const metadataOnly = <int>[2, 4];
}

abstract final class HttpValues {
  // HTTP-CLIENT: Server-recognized client identity remains unchanged for new applicationId.
  static const client = "tv-android";
  // HTTP-PLATFORM: App package list platform query; does not authorize old package installation.
  static const platform = "tv";
  // HTTP-MEDIA-INTENT: Media download cache intent.
  static const mediaIntent = "cache";
}

abstract final class Headers {
  // HEADER-CLIENT: Legacy client header retained for protocol provenance. Now reserved by server browser-session auth; the shared Dart adapter must not emit it for TV.
  static const client = "X-Infini-Client";
  // HEADER-APPVERSION: HTTP AppVersion header name; values supplied by the shared Dart adapter.
  static const appVersion = "X-Infini-App-Version";
  // HEADER-DEVICEID: HTTP DeviceId header name; values supplied by the shared Dart adapter.
  static const deviceId = "X-Infini-Device-Id";
  // HEADER-SCREENNUMBER: HTTP ScreenNumber header name; values supplied by the shared Dart adapter.
  static const screenNumber = "X-Infini-Screen-Number";
  // HEADER-MEDIAINTENT: HTTP MediaIntent header name; values supplied by the shared Dart adapter.
  static const mediaIntent = "X-Infini-Media-Intent";
  // HEADER-MEDIACHECKSUM: HTTP MediaChecksum header name; values supplied by the shared Dart adapter.
  static const mediaChecksum = "X-Infini-Media-Checksum";
  // HEADER-NAMESPACE: HTTP Namespace header name; values supplied by the shared Dart adapter.
  static const namespace = "X-Infini-Namespace";
  // HEADER-PAIRTOKEN: HTTP PairToken header name; values supplied by the shared Dart adapter.
  static const pairToken = "X-Infini-Pair-Token";
  // HEADER-LOGID: HTTP LogId header name; values supplied by the shared Dart adapter.
  static const logId = "X-Infini-Log-Id";
}

abstract final class Query {
  // KEY-QUERY-DATE: Query DTO field date; scope is distinct from other DTOs.
  static const date = "date";
  // KEY-QUERY-TIME_ZONE: Query DTO field timeZone; scope is distinct from other DTOs.
  static const timeZone = "timeZone";
  // KEY-QUERY-ACCOUNT_NAMESPACE: Query DTO field accountNamespace; scope is distinct from other DTOs.
  static const accountNamespace = "accountNamespace";
  // KEY-QUERY-DEVICE_ID: Query DTO field deviceId; scope is distinct from other DTOs.
  static const deviceId = "deviceId";
  // KEY-QUERY-SCREEN_NUMBER: Query DTO field screenNumber; scope is distinct from other DTOs.
  static const screenNumber = "screenNumber";
  // KEY-QUERY-SCHEDULE_ID: Query DTO field scheduleId; scope is distinct from other DTOs.
  static const scheduleId = "scheduleId";
  // KEY-QUERY-PLATFORM: Query DTO field platform; scope is distinct from other DTOs.
  static const platform = "platform";
}

abstract final class MqttFields {
  // KEY-MQTTFIELDS-TYPE: MqttFields DTO field type; scope is distinct from other DTOs.
  static const type = "type";
  // KEY-MQTTFIELDS-VENUE_ID: MqttFields DTO field venueId; scope is distinct from other DTOs.
  static const venueId = "venueId";
  // KEY-MQTTFIELDS-ACCOUNT_NAMESPACE: MqttFields DTO field accountNamespace; scope is distinct from other DTOs.
  static const accountNamespace = "accountNamespace";
  // KEY-MQTTFIELDS-NAMESPACE: MqttFields DTO field namespace; scope is distinct from other DTOs.
  static const namespace = "namespace";
  // KEY-MQTTFIELDS-DEVICE_ID: MqttFields DTO field deviceId; scope is distinct from other DTOs.
  static const deviceId = "deviceId";
  // KEY-MQTTFIELDS-SCREEN_NUMBER: MqttFields DTO field screenNumber; scope is distinct from other DTOs.
  static const screenNumber = "screenNumber";
  // KEY-MQTTFIELDS-PACKAGE_ID: MqttFields DTO field packageId; scope is distinct from other DTOs.
  static const packageId = "packageId";
  // KEY-MQTTFIELDS-VERSION: MqttFields DTO field version; scope is distinct from other DTOs.
  static const version = "version";
  // KEY-MQTTFIELDS-DOWNLOAD_URL: MqttFields DTO field downloadUrl; scope is distinct from other DTOs.
  static const downloadUrl = "downloadUrl";
  // KEY-MQTTFIELDS-CHECKSUM: MqttFields DTO field checksum; scope is distinct from other DTOs.
  static const checksum = "checksum";
  // KEY-MQTTFIELDS-SESSION_ID: MqttFields DTO field sessionId; scope is distinct from other DTOs.
  static const sessionId = "sessionId";
  // KEY-MQTTFIELDS-STATE: MqttFields DTO field state; scope is distinct from other DTOs.
  static const state = "state";
  // KEY-MQTTFIELDS-SERVER_NOW_MS: MqttFields DTO field serverNowMs; scope is distinct from other DTOs.
  static const serverNowMs = "serverNowMs";
  // KEY-MQTTFIELDS-SCHEDULE_ID: MqttFields DTO field scheduleId; scope is distinct from other DTOs.
  static const scheduleId = "scheduleId";
  // KEY-MQTTFIELDS-COURSE_ID: MqttFields DTO field courseId; scope is distinct from other DTOs.
  static const courseId = "courseId";
  // KEY-MQTTFIELDS-COURSE_NAME: MqttFields DTO field courseName; scope is distinct from other DTOs.
  static const courseName = "courseName";
  // KEY-MQTTFIELDS-PLAYBACK_SESSION_ID: MqttFields DTO field playbackSessionId; scope is distinct from other DTOs.
  static const playbackSessionId = "playbackSessionId";
  // KEY-MQTTFIELDS-COURSE_PLAN: MqttFields DTO field coursePlan; scope is distinct from other DTOs.
  static const coursePlan = "coursePlan";
  // KEY-MQTTFIELDS-SCHEDULED_START_AT_MS: MqttFields DTO field scheduledStartAtMs; scope is distinct from other DTOs.
  static const scheduledStartAtMs = "scheduledStartAtMs";
  // KEY-MQTTFIELDS-BUNDLE_CHECKSUM: MqttFields DTO field bundleChecksum; scope is distinct from other DTOs.
  static const bundleChecksum = "bundleChecksum";
  // KEY-MQTTFIELDS-PLAYBACK_START_AT_MS: MqttFields DTO field playbackStartAtMs; scope is distinct from other DTOs.
  static const playbackStartAtMs = "playbackStartAtMs";
  // KEY-MQTTFIELDS-PAUSED_AT_MS: MqttFields DTO field pausedAtMs; scope is distinct from other DTOs.
  static const pausedAtMs = "pausedAtMs";
  // KEY-MQTTFIELDS-RESUMED_AT_MS: MqttFields DTO field resumedAtMs; scope is distinct from other DTOs.
  static const resumedAtMs = "resumedAtMs";
  // KEY-MQTTFIELDS-PAIR_TOKEN: MqttFields DTO field pairToken; scope is distinct from other DTOs.
  static const pairToken = "pairToken";
  // KEY-MQTTFIELDS-COMMAND_ID: MqttFields DTO field commandId; scope is distinct from other DTOs.
  static const commandId = "commandId";
  // KEY-MQTTFIELDS-LAST_COMMAND_ID: MqttFields DTO field lastCommandId; scope is distinct from other DTOs.
  static const lastCommandId = "lastCommandId";
  // KEY-MQTTFIELDS-TIMELINE: MqttFields DTO field timeline; scope is distinct from other DTOs.
  static const timeline = "timeline";
}

abstract final class ScreenStatusFields {
  // KEY-SCREENSTATUSFIELDS-ACCOUNT_NAMESPACE: ScreenStatusFields DTO field accountNamespace; scope is distinct from other DTOs.
  static const accountNamespace = "accountNamespace";
  // KEY-SCREENSTATUSFIELDS-DEVICE_ID: ScreenStatusFields DTO field deviceId; scope is distinct from other DTOs.
  static const deviceId = "deviceId";
  // KEY-SCREENSTATUSFIELDS-SCREEN_NUMBER: ScreenStatusFields DTO field screenNumber; scope is distinct from other DTOs.
  static const screenNumber = "screenNumber";
  // KEY-SCREENSTATUSFIELDS-PAIR_TOKEN: ScreenStatusFields DTO field pairToken; scope is distinct from other DTOs.
  static const pairToken = "pairToken";
  // KEY-SCREENSTATUSFIELDS-MQTT_CLIENT_ID: ScreenStatusFields DTO field mqttClientId; scope is distinct from other DTOs.
  static const mqttClientId = "mqttClientId";
  // KEY-SCREENSTATUSFIELDS-APP_VERSION: ScreenStatusFields DTO field appVersion; scope is distinct from other DTOs.
  static const appVersion = "appVersion";
  // KEY-SCREENSTATUSFIELDS-PLAYBACK_STATE: ScreenStatusFields DTO field playbackState; scope is distinct from other DTOs.
  static const playbackState = "playbackState";
  // KEY-SCREENSTATUSFIELDS-ACTIVE_SCHEDULE_ID: ScreenStatusFields DTO field activeScheduleId; scope is distinct from other DTOs.
  static const activeScheduleId = "activeScheduleId";
  // KEY-SCREENSTATUSFIELDS-PREVIEW_MODE: ScreenStatusFields DTO field previewMode; scope is distinct from other DTOs.
  static const previewMode = "previewMode";
  // KEY-SCREENSTATUSFIELDS-PLAYBACK_SESSION_ID: ScreenStatusFields DTO field playbackSessionId; scope is distinct from other DTOs.
  static const playbackSessionId = "playbackSessionId";
  // KEY-SCREENSTATUSFIELDS-SESSION_VERSION: ScreenStatusFields DTO field sessionVersion; scope is distinct from other DTOs.
  static const sessionVersion = "sessionVersion";
  // KEY-SCREENSTATUSFIELDS-BUNDLE_CHECKSUM: ScreenStatusFields DTO field bundleChecksum; scope is distinct from other DTOs.
  static const bundleChecksum = "bundleChecksum";
  // KEY-SCREENSTATUSFIELDS-PLAYBACK_ELAPSED_MS: ScreenStatusFields DTO field playbackElapsedMs; scope is distinct from other DTOs.
  static const playbackElapsedMs = "playbackElapsedMs";
  // KEY-SCREENSTATUSFIELDS-UPDATE_STATE: ScreenStatusFields DTO field updateState; scope is distinct from other DTOs.
  static const updateState = "updateState";
  // KEY-SCREENSTATUSFIELDS-UPDATE_TARGET_VERSION: ScreenStatusFields DTO field updateTargetVersion; scope is distinct from other DTOs.
  static const updateTargetVersion = "updateTargetVersion";
  // KEY-SCREENSTATUSFIELDS-UPDATE_PROGRESS_PERCENT: ScreenStatusFields DTO field updateProgressPercent; scope is distinct from other DTOs.
  static const updateProgressPercent = "updateProgressPercent";
  // KEY-SCREENSTATUSFIELDS-UPDATE_MESSAGE: ScreenStatusFields DTO field updateMessage; scope is distinct from other DTOs.
  static const updateMessage = "updateMessage";
  // KEY-SCREENSTATUSFIELDS-CACHE_BYTES: ScreenStatusFields DTO field cacheBytes; scope is distinct from other DTOs.
  static const cacheBytes = "cacheBytes";
  // KEY-SCREENSTATUSFIELDS-CACHE_FILE_COUNT: ScreenStatusFields DTO field cacheFileCount; scope is distinct from other DTOs.
  static const cacheFileCount = "cacheFileCount";
  // KEY-SCREENSTATUSFIELDS-CACHE_UPDATED_AT: ScreenStatusFields DTO field cacheUpdatedAt; scope is distinct from other DTOs.
  static const cacheUpdatedAt = "cacheUpdatedAt";
  // KEY-SCREENSTATUSFIELDS-PLATFORM: ScreenStatusFields DTO field platform; scope is distinct from other DTOs.
  static const platform = "platform";
}

abstract final class CurrentFields {
  // KEY-CURRENTFIELDS-DATA: CurrentFields DTO field data; scope is distinct from other DTOs.
  static const data = "data";
  // KEY-CURRENTFIELDS-SESSION: CurrentFields DTO field session; scope is distinct from other DTOs.
  static const session = "session";
  // KEY-CURRENTFIELDS-SERVER_NOW_MS: CurrentFields DTO field serverNowMs; scope is distinct from other DTOs.
  static const serverNowMs = "serverNowMs";
  // KEY-CURRENTFIELDS-ID: CurrentFields DTO field id; scope is distinct from other DTOs.
  static const id = "id";
  // KEY-CURRENTFIELDS-SESSION_ID: CurrentFields DTO field sessionId; scope is distinct from other DTOs.
  static const sessionId = "sessionId";
  // KEY-CURRENTFIELDS-STATE: CurrentFields DTO field state; scope is distinct from other DTOs.
  static const state = "state";
  // KEY-CURRENTFIELDS-VERSION: CurrentFields DTO field version; scope is distinct from other DTOs.
  static const version = "version";
  // KEY-CURRENTFIELDS-SCHEDULE_ID: CurrentFields DTO field scheduleId; scope is distinct from other DTOs.
  static const scheduleId = "scheduleId";
  // KEY-CURRENTFIELDS-COURSE_ID: CurrentFields DTO field courseId; scope is distinct from other DTOs.
  static const courseId = "courseId";
  // KEY-CURRENTFIELDS-BUNDLE_CHECKSUM: Current session selected-schedule content checksum. Compare with ScheduleFields.contentChecksum, never the daily bundle checksum.
  static const bundleChecksum = "bundleChecksum";
  // KEY-CURRENTFIELDS-SERVER_START_AT_MS: CurrentFields DTO field serverStartAtMs; scope is distinct from other DTOs.
  static const serverStartAtMs = "serverStartAtMs";
  // KEY-CURRENTFIELDS-PAUSED_ACCUMULATED_MS: CurrentFields DTO field pausedAccumulatedMs; scope is distinct from other DTOs.
  static const pausedAccumulatedMs = "pausedAccumulatedMs";
  // KEY-CURRENTFIELDS-PAUSED_AT_MS: CurrentFields DTO field pausedAtMs; scope is distinct from other DTOs.
  static const pausedAtMs = "pausedAtMs";
  // KEY-CURRENTFIELDS-ENDED_AT_MS: CurrentFields DTO field endedAtMs; scope is distinct from other DTOs.
  static const endedAtMs = "endedAtMs";
  // KEY-CURRENTFIELDS-TERMINATED_AT_MS: CurrentFields DTO field terminatedAtMs; scope is distinct from other DTOs.
  static const terminatedAtMs = "terminatedAtMs";
}

abstract final class RegistrationFields {
  // KEY-REGISTRATIONFIELDS-DATA: RegistrationFields DTO field data; scope is distinct from other DTOs.
  static const data = "data";
  // KEY-REGISTRATIONFIELDS-ACCOUNT_NAMESPACE: RegistrationFields DTO field accountNamespace; scope is distinct from other DTOs.
  static const accountNamespace = "accountNamespace";
  // KEY-REGISTRATIONFIELDS-SCREEN_NUMBER: RegistrationFields DTO field screenNumber; scope is distinct from other DTOs.
  static const screenNumber = "screenNumber";
  // KEY-REGISTRATIONFIELDS-DEVICE_ID: RegistrationFields DTO field deviceId; scope is distinct from other DTOs.
  static const deviceId = "deviceId";
  // KEY-REGISTRATIONFIELDS-ONLINE: RegistrationFields DTO field online; scope is distinct from other DTOs.
  static const online = "online";
  // KEY-REGISTRATIONFIELDS-SERVER_NOW_MS: RegistrationFields DTO field serverNowMs; scope is distinct from other DTOs.
  static const serverNowMs = "serverNowMs";
  // KEY-REGISTRATIONFIELDS-SESSION_OUTDATED: RegistrationFields DTO field sessionOutdated; scope is distinct from other DTOs.
  static const sessionOutdated = "sessionOutdated";
  // KEY-REGISTRATIONFIELDS-SESSION: RegistrationFields DTO field session; scope is distinct from other DTOs.
  static const session = "session";
}

abstract final class BundleFields {
  // KEY-BUNDLEFIELDS-DATE: BundleFields DTO field date; scope is distinct from other DTOs.
  static const date = "date";
  // KEY-BUNDLEFIELDS-CHECKSUM: BundleFields DTO field checksum; scope is distinct from other DTOs.
  static const checksum = "checksum";
  // KEY-BUNDLEFIELDS-RESOURCES: BundleFields DTO field resources; scope is distinct from other DTOs.
  static const resources = "resources";
  // KEY-BUNDLEFIELDS-SCHEDULES: BundleFields DTO field schedules; scope is distinct from other DTOs.
  static const schedules = "schedules";
  // KEY-BUNDLEFIELDS-SCHEDULE: BundleFields DTO field schedule; scope is distinct from other DTOs.
  static const schedule = "schedule";
  // KEY-BUNDLEFIELDS-SCHEDULE_COUNT: BundleFields DTO field scheduleCount; scope is distinct from other DTOs.
  static const scheduleCount = "scheduleCount";
  // KEY-BUNDLEFIELDS-COURSE_SCRIPT: BundleFields DTO field courseScript; scope is distinct from other DTOs.
  static const courseScript = "courseScript";
  // KEY-BUNDLEFIELDS-COURSE_PLAN: BundleFields DTO field coursePlan; scope is distinct from other DTOs.
  static const coursePlan = "coursePlan";
  // KEY-BUNDLEFIELDS-CONTENT_CHECKSUM: BundleFields DTO field contentChecksum; scope is distinct from other DTOs.
  static const contentChecksum = "contentChecksum";
}

abstract final class MediaFields {
  // KEY-MEDIAFIELDS-URL: MediaFields DTO field url; scope is distinct from other DTOs.
  static const url = "url";
  // KEY-MEDIAFIELDS-EXTENSION: MediaFields DTO field extension; scope is distinct from other DTOs.
  static const extension = "extension";
  // KEY-MEDIAFIELDS-KEY: MediaFields DTO field key; scope is distinct from other DTOs.
  static const key = "key";
  // KEY-MEDIAFIELDS-FILENAME: MediaFields DTO field filename; scope is distinct from other DTOs.
  static const filename = "filename";
  // KEY-MEDIAFIELDS-ACTION_NAME: MediaFields DTO field actionName; scope is distinct from other DTOs.
  static const actionName = "actionName";
  // KEY-MEDIAFIELDS-CHECKSUM: MediaFields DTO field checksum; scope is distinct from other DTOs.
  static const checksum = "checksum";
  // KEY-MEDIAFIELDS-SIZE_BYTES: MediaFields DTO field sizeBytes; scope is distinct from other DTOs.
  static const sizeBytes = "sizeBytes";
}

abstract final class PackageFields {
  // KEY-PACKAGEFIELDS-DATA: PackageFields DTO field data; scope is distinct from other DTOs.
  static const data = "data";
  // APP-PACKAGEFIELDS-PACKAGES: Package list inside the server data envelope.
  static const packages = "packages";
  // KEY-PACKAGEFIELDS-ID: PackageFields DTO field id; scope is distinct from other DTOs.
  static const id = "id";
  // KEY-PACKAGEFIELDS-VERSION: PackageFields DTO field version; scope is distinct from other DTOs.
  static const version = "version";
  // KEY-PACKAGEFIELDS-LABEL: PackageFields DTO field label; scope is distinct from other DTOs.
  static const label = "label";
  // KEY-PACKAGEFIELDS-FILENAME: PackageFields DTO field filename; scope is distinct from other DTOs.
  static const filename = "filename";
  // KEY-PACKAGEFIELDS-DOWNLOAD_PATH: PackageFields DTO field downloadPath; scope is distinct from other DTOs.
  static const downloadPath = "downloadPath";
  // KEY-PACKAGEFIELDS-CHECKSUM: PackageFields DTO field checksum; scope is distinct from other DTOs.
  static const checksum = "checksum";
  // KEY-PACKAGEFIELDS-SIZE_BYTES: PackageFields DTO field sizeBytes; scope is distinct from other DTOs.
  static const sizeBytes = "sizeBytes";
  // KEY-PACKAGEFIELDS-UPDATE_TIME: PackageFields DTO field updateTime; scope is distinct from other DTOs.
  static const updateTime = "updateTime";
}

abstract final class DiagnosticFields {
  // KEY-DIAGNOSTICFIELDS-ID: DiagnosticFields DTO field id; scope is distinct from other DTOs.
  static const id = "id";
  // KEY-DIAGNOSTICFIELDS-TYPE: DiagnosticFields DTO field type; scope is distinct from other DTOs.
  static const type = "type";
  // KEY-DIAGNOSTICFIELDS-CODE: DiagnosticFields DTO field code; scope is distinct from other DTOs.
  static const code = "code";
  // KEY-DIAGNOSTICFIELDS-MESSAGE: DiagnosticFields DTO field message; scope is distinct from other DTOs.
  static const message = "message";
  // KEY-DIAGNOSTICFIELDS-TIME: DiagnosticFields DTO field time; scope is distinct from other DTOs.
  static const time = "time";
  // KEY-DIAGNOSTICFIELDS-CONTEXT: DiagnosticFields DTO field context; scope is distinct from other DTOs.
  static const context = "context";
  // KEY-DIAGNOSTICFIELDS-DEVICE_ID: DiagnosticFields DTO field deviceId; scope is distinct from other DTOs.
  static const deviceId = "deviceId";
  // KEY-DIAGNOSTICFIELDS-ACCOUNT_NAMESPACE: DiagnosticFields DTO field accountNamespace; scope is distinct from other DTOs.
  static const accountNamespace = "accountNamespace";
  // KEY-DIAGNOSTICFIELDS-SCREEN_NUMBER: DiagnosticFields DTO field screenNumber; scope is distinct from other DTOs.
  static const screenNumber = "screenNumber";
  // KEY-DIAGNOSTICFIELDS-APP_VERSION: DiagnosticFields DTO field appVersion; scope is distinct from other DTOs.
  static const appVersion = "appVersion";
  // KEY-DIAGNOSTICFIELDS-LOG_ID: DiagnosticFields DTO field logId; scope is distinct from other DTOs.
  static const logId = "logId";
  // KEY-DIAGNOSTICFIELDS-DATA: DiagnosticFields DTO field data; scope is distinct from other DTOs.
  static const data = "data";
}

abstract final class Environment {
  // ENV-API-PRIMARY: Injected configuration only; missing required value must fail closed without logging its contents.
  static const apiPrimaryEnvKey = "TV_API_PRIMARY";
  // ENV-API-FALLBACK: Injected configuration only; missing required value must fail closed without logging its contents.
  static const apiFallbackEnvKey = "TV_API_FALLBACK";
  // ENV-MQTT-PRIMARY: Injected configuration only; missing required value must fail closed without logging its contents.
  static const mqttPrimaryEnvKey = "TV_MQTT_PRIMARY";
  // ENV-MQTT-FALLBACK: Injected configuration only; missing required value must fail closed without logging its contents.
  static const mqttFallbackEnvKey = "TV_MQTT_FALLBACK";
  // ENV-MQTT-USERNAME: Injected configuration only; missing required value must fail closed without logging its contents.
  static const mqttUsernameEnvKey = "TV_MQTT_USERNAME";
  // ENV-MQTT-PASSWORD: Injected configuration only; missing required value must fail closed without logging its contents.
  static const mqttPasswordEnvKey = "TV_MQTT_PASSWORD";
  // ENV-HTTP-CREDENTIAL: Injected configuration only; missing required value must fail closed without logging its contents.
  static const httpCredentialEnvKey = "TV_HTTP_CREDENTIAL";
  // ENV-PAIR-TOKEN: Injected configuration only; missing required value must fail closed without logging its contents.
  static const pairTokenEnvKey = "TV_PAIR_TOKEN";
  // ENV-DEBUG-VENUE-RULE: Injected configuration only; missing required value must fail closed without logging its contents.
  static const debugVenueRuleEnvKey = "TV_DEBUG_VENUE_RULE";
  // ENV-LEGACY-URL-RULES: Injected configuration only; missing required value must fail closed without logging its contents.
  static const legacyUrlRulesEnvKey = "TV_LEGACY_URL_RULES";
}

abstract final class LibraryReferences {
  // LIBRARY-PAHO-CONNECT-IN-PROGRESS: Use library-owned constant; observed numeric value 32110 is not duplicated in production constants.
  static const connectInProgress = "org.eclipse.paho.client.mqttv3.MqttException.REASON_CODE_CONNECT_IN_PROGRESS";
}

  // ENUM-MQTT-MESSAGE-TYPE: Thirteen inbound notifications plus two TV publications; unknown type has no business side effects.
enum MqttMessageType {
  valueRefreshChecksum("refresh_checksum"),
  valueAssignScreen("assign_screen"),
  valueUnbindScreen("unbind_screen"),
  valueVenueDeleted("venue_deleted"),
  valueClearCache("clear_cache"),
  valueInstallAppUpdate("install_app_update"),
  valueSessionUpdated("session_updated"),
  valueShowCoursePlan("show_course_plan"),
  valuePreviewCourse("preview_course"),
  valueStartCourse("start_course"),
  valuePauseCourse("pause_course"),
  valueResumeCourse("resume_course"),
  valueTerminateCourse("terminate_course"),
  valueTvPairingPresence("tv_pairing_presence"),
  valueTvUnbound("tv_unbound");
  const MqttMessageType(this.wireValue);
  final String wireValue;
  static MqttMessageType? fromWire(String? value) {
    for (final candidate in values) {
      if (candidate.wireValue == value) return candidate;
    }
    return null;
  }
}

  // ENUM-SERVER-SESSION-STATE: Authoritative current session state, distinct from local playback.
enum ServerSessionState {
  valuePreview("PREVIEW"),
  valueRunning("RUNNING"),
  valuePaused("PAUSED"),
  valueEnded("ENDED"),
  valueTerminated("TERMINATED");
  const ServerSessionState(this.wireValue);
  final String wireValue;
  static ServerSessionState? fromWire(String? value) {
    for (final candidate in values) {
      if (candidate.wireValue == value) return candidate;
    }
    return null;
  }
}

  // ENUM-HEARTBEAT-PLAYBACK-STATE: Locally reported heartbeat state; IDLE is not a server session state.
enum HeartbeatPlaybackState {
  valueIdle("IDLE"),
  valuePreview("PREVIEW"),
  valueRunning("RUNNING"),
  valuePaused("PAUSED");
  const HeartbeatPlaybackState(this.wireValue);
  final String wireValue;
  static HeartbeatPlaybackState? fromWire(String? value) {
    for (final candidate in values) {
      if (candidate.wireValue == value) return candidate;
    }
    return null;
  }
}

  // ENUM-LOCAL-PLAYBACK-STATUS: Shared Dart local playback projection; FINISHED does not imply every remote terminal state.
enum LocalPlaybackStatus {
  valueIdle("IDLE"),
  valuePreview("PREVIEW"),
  valueRunning("RUNNING"),
  valuePaused("PAUSED"),
  valueFinished("FINISHED");
  const LocalPlaybackStatus(this.wireValue);
  final String wireValue;
  static LocalPlaybackStatus? fromWire(String? value) {
    for (final candidate in values) {
      if (candidate.wireValue == value) return candidate;
    }
    return null;
  }
}

  // ENUM-TV-SURFACE: Navigation surface, never a playback state.
enum TvSurface {
  valueSelector("SELECTOR"),
  valueVerticalSchedule("VERTICAL_SCHEDULE"),
  valueHorizontalSchedule("HORIZONTAL_SCHEDULE"),
  valuePlayback("PLAYBACK"),
  valueSettings("SETTINGS"),
  valueUpdate("UPDATE"),
  valueCoursePlan("COURSE_PLAN"),
  valueFinish("FINISH");
  const TvSurface(this.wireValue);
  final String wireValue;
  static TvSurface? fromWire(String? value) {
    for (final candidate in values) {
      if (candidate.wireValue == value) return candidate;
    }
    return null;
  }
}

  // ENUM-TIMELINE-STAGE: Shared Dart timeline stage; POD_REST alone does not select a transition cue.
enum TimelineStage {
  valueWarmupWaterfall("WARMUP_WATERFALL"),
  valuePodWork("POD_WORK"),
  valuePodRest("POD_REST"),
  valuePodHydrate("POD_HYDRATE"),
  valuePodMoveZone("POD_MOVE_ZONE"),
  valuePodFinish("POD_FINISH"),
  valueCooldownWaterfall("COOLDOWN_WATERFALL");
  const TimelineStage(this.wireValue);
  final String wireValue;
  static TimelineStage? fromWire(String? value) {
    for (final candidate in values) {
      if (candidate.wireValue == value) return candidate;
    }
    return null;
  }
}

  // ENUM-TRANSITION-CUE: Shared Dart transition cue, including HYDRATE and REST observed in legacy Android controllers.
enum TransitionCue {
  valueSwitch("SWITCH"),
  valueMoveStation("MOVE_STATION"),
  valueMoveZone("MOVE_ZONE"),
  valueBreak("BREAK"),
  valueCongratulate("CONGRATULATE"),
  valueHydrate("HYDRATE"),
  valueRest("REST");
  const TransitionCue(this.wireValue);
  final String wireValue;
  static TransitionCue? fromWire(String? value) {
    for (final candidate in values) {
      if (candidate.wireValue == value) return candidate;
    }
    return null;
  }
}

  // ENUM-POD-ENDING: Known explicit pod endings; missing/other remains null and timeline owns legacy fallback.
enum PodEnding {
  valueHydrate("HYDRATE"),
  valueMoveZone("MOVE_ZONE");
  const PodEnding(this.wireValue);
  final String wireValue;
  static PodEnding? fromWire(String? value) {
    for (final candidate in values) {
      if (candidate.wireValue == value) return candidate;
    }
    return null;
  }
}

  // ENUM-STATION-FLOW: NORMAL is legacy parser fallback for absent field; unknown explicit value does not become SWITCH.
enum StationFlow {
  valueNormal("NORMAL"),
  valueSwitch("SWITCH");
  const StationFlow(this.wireValue);
  final String wireValue;
  static StationFlow? fromWire(String? value) {
    for (final candidate in values) {
      if (candidate.wireValue == value) return candidate;
    }
    return null;
  }
}

  // ENUM-MEDIA-POLICY: Resource requirement independent of UI state.
enum MediaPolicy {
  valueCacheRequired("CACHE_REQUIRED"),
  valueMetadataOnly("METADATA_ONLY");
  const MediaPolicy(this.wireValue);
  final String wireValue;
  static MediaPolicy? fromWire(String? value) {
    for (final candidate in values) {
      if (candidate.wireValue == value) return candidate;
    }
    return null;
  }
}

  // ENUM-DIAGNOSTIC-TYPE: Six server-supported diagnostic categories; do not add a Dart-specific wire category.
enum DiagnosticType {
  valuePlaybackError("PLAYBACK_ERROR"),
  valueNetworkError("NETWORK_ERROR"),
  valueApiError("API_ERROR"),
  valueDownloadError("DOWNLOAD_ERROR"),
  valueCrash("CRASH"),
  valueMqttError("MQTT_ERROR");
  const DiagnosticType(this.wireValue);
  final String wireValue;
  static DiagnosticType? fromWire(String? value) {
    for (final candidate in values) {
      if (candidate.wireValue == value) return candidate;
    }
    return null;
  }
}
