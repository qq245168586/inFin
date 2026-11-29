# 3. Gate 1 纯 Java 候选与旧测试映射

按用户最新协调：目标为 `native/tv-core` Java library，由 `android/settings.gradle.kts` include/projectDir 映射本仓库模块；不得引用旧源码目录。本文没有创建该模块，也没有开始 Gate 1；define gate 完成并由协调者批准后才可实施。

旧源根 `J`：`/Users/chenruixin/Documents/project/ai infini/apps/tv-android/app/src/main/java/com/infini/tv/`。
旧测试根 `T`：`/Users/chenruixin/Documents/project/ai infini/apps/tv-android/app/src/test/java/com/infini/tv/`。

## 优先迁移包：38 个测试

“纯 Java”分为纯计算与可在 JVM 运行的文件策略，不等于全部无 I/O。生产规则仅依赖 JDK 17/内部模型；JUnit 4.13.2 为测试依赖。先迁 Java，不改 Kotlin、不改公式、不在 Dart 复制规则。协议/策略常量先对应批准后的 define 生成符号，测试 expected 保持独立 fixture。

| 源类（相对 J） | 内部/外部依赖、注意事项 | 对应旧测试 / ID / 数量 | 建议目标业务包 |
| --- | --- | --- | --- |
| `model/CourseScript`、`model/PlaybackStep`、`model/TvScheduleItem` | JDK collection、java.time；模型中的可变 List 不可直接当跨线程不可变快照 | CourseScriptFixtures + 下游 timeline/progress；无独立 model test | schedule/model、timeline/model |
| `util/SwitchPodSequence` | JDK；供 TimelinePlanner、进度和 Activity 算法使用 | TIMELINE-005/006、PROGRESS-005/006/007 间接覆盖；无独立测试类 | timeline |
| `player/TimelinePlanner` | CourseScript、PlaybackStep、SwitchPodSequence | TimelinePlannerTest / LEG-TIMELINE-001..006 / 6 | timeline |
| `util/TrainingProgressCalculator` | CourseScript、同包 SwitchPodSequence、JDK collection | TrainingProgressCalculatorTest / LEG-PROGRESS-001..007 / 7 | timeline |
| `util/TrainingLayoutCalculator` | JDK collection，无 Android 尺寸 API | TrainingLayoutCalculatorTest / LEG-LAYOUT-001..005 / 5 | playbackmodel/layout（core 无 View） |
| `util/TimeDisplayFormatter` | java.util.Locale | TimeDisplayFormatterTest / LEG-FORMAT-001..003 / 3 | playbackmodel/format |
| `util/LocalVideoPlaybackPolicy` | java.io.File、java.net.URI；读取存在/可读/长度，需要临时文件测试 | LocalVideoPlaybackPolicyTest / LEG-LOCALVIDEO-001..002 / 2 | sync/policy |
| `util/ScreenMediaResourcePolicy` + `repository/MediaResourcePolicy` | 内部 enum；不能漏迁 enum 后再为编译引入整套 Repository | ScreenMediaResourcePolicyTest / LEG-MEDIAPOLICY-001..002 / 2 | sync/policy |
| `EffectivePodScreen` | 实际类体只用 CourseScript、List、ArrayList；源文件:3-67 有大量无用 Android/ZXing/Repository imports，原样 javac 不成立；删除新副本无用 imports，保留行为/包可见性测试 | EffectivePodScreenTest / LEG-SCREEN-001..002 / 2 | schedule/screen |
| `mvi/TvIntent`、`TvReducer`、`TvViewState`、`TvSurface`、`TvPlaybackStatus` | JDK/自身类型；是展示状态，不含完整权威 session reducer | TvReducerTest / LEG-REDUCER-001..003 / 3 | presentationmodel（避免冒充 runtime） |
| `repository/ConnectionFallbackPolicy` | JDK collection，地址全部从参数传入；包私有 | ConnectionFallbackPolicyTest / LEG-FALLBACK-001..004 / 4 | infrastructure/policy |
| `repository/MediaDownloadRetryPolicy` | JDK；策略数值接已批准 define；不能扩大重试范围 | MediaDownloadRetryPolicyTest / LEG-RETRY-001..002 / 2 | sync/policy |
| `repository/MediaDownloadRequestHeaders` | JDK Map；注入身份，不读取 prefs；header 符号由 define 对齐 | MediaDownloadRequestHeadersTest / LEG-MEDIAHEADERS-001..002 / 2 | infrastructure/http |

测试共享依赖：迁入 `T/testutil/CourseScriptFixtures.java`，被 EffectivePodScreen、TimelinePlanner、TrainingProgressCalculator 使用；它不应作为 production sourceSet。其余各类直接使用 JUnit；LocalVideo 测试有文件 I/O，需把临时文件输出定向到新仓库测试临时区，不使用旧缓存。

合计 11 个旧测试类、38 个方法。此集合没有 OkHttp/Paho/Flutter/Android/Robolectric 运行依赖。禁止为了保留无用 imports 添加 android.jar，也不要用 returnDefaultValues=true 使本应纯 Java 的模块假通过。迁包时 source/test 同步且只暴露必要 facade；包私有的 policy 不一律公开。

## 第二批：可 JVM 化的诊断核心，10 个测试

迁入 `diagnostics/DiagnosticEvent`、`DiagnosticOutbox`、`DiagnosticUploadPump`、`DiagnosticCrashHandler`。

- DiagnosticEvent：JDK URI/正则/UUID/java.time + org.json。
- DiagnosticOutbox：JDK File/Files/LongSupplier + org.json，负责真实本地文件，不是纯函数。
- DiagnosticUploadPump：LongSupplier、Supplier、Uploader 接口、Outbox/Event + org.json；保留 fake uploader，不接真实 HTTP。
- DiagnosticCrashHandler：JDK Thread.UncaughtExceptionHandler + Sink，无 Android；测试调用 handler 方法而不是制造真实进程崩溃。
- 测试：DiagnosticQueueTest 的 10 项，JUnit TemporaryFolder、原子计数/可控时钟。`org.json:json:20240303` 是旧测试锁定实现。

Java library 编译这些源码也需要 org.json compile classpath；若把该 jar 作为 implementation 打入 Android 可能与平台 org.json 重复。建议协调者审核 `compileOnly` 的 JSON 编译 API + `testImplementation` JVM 实现、Android 使用平台类；检查所用 API 的 Android 26 兼容性及 APK 重复类门禁。不能只是给 testImplementation 后宣称 production javac 已能编译。另一方案是先把 JSON codec 留适配层，此时不能声称 10 项原样已迁移。

这批与第一批共 48 项，不包含 `TvDiagnostics` 进程装配、`DiagnosticHttpEvents` 或 `PlayerDiagnostics`。无授权不得安装 crash handler、启动上传调度器或访问生产配置。

## 不能直接作为纯 Java 迁入的 24 项

| 测试集合 | 数量 | 源类实际外部依赖/处理 |
| --- | --- | --- |
| TvMqttMessageManagerTest / LEG-MQTT | 7 | MessageManager 继承 Client/Base/Contracts/Types；Paho、org.json、android.util.Log、ServerConfig/BuildConfig。先抽消息路由/codec/TopicBuilder，再由 fake Listener 保留原断言；不能整套连网类塞入 core |
| ApiClientTest / LEG-HTTP | 2 | ApiClient 含 OkHttp、org.json、Android Log、BuildConfig、TvDiagnostics/ServerConfig；测试只检验 fallback 状态，不证明实际 HTTP/TLS。先迁 ConnectionFallbackPolicy，传输留 Gate 2 |
| ServerConfigTest / LEG-CONFIG | 5 | BuildConfig + 环境/协议/凭据混放；只抽 normalization/topic/URL 兼容规则，真实配置注入。不得复制 ServerConfig 常量值或生产 fixture |
| DiagnosticUploadClientTest / LEG-UPLOAD | 6 | OkHttp/Okio、ApiClient、org.json、文件；旧测试使用 interceptor fake，不是真 MockWebServer 或真实服务。上传适配 Gate 2，保留请求次数/ack/失败断言 |
| DiagnosticHttpEventsTest / LEG-DIAGHTTP | 4 | 前 3 项 OkHttp EventListener + Sink，但默认构造引用 Android TvDiagnostics；第 4 项 PlayerDiagnostics 直接返回 MediaPlayer.OnErrorListener。可分离纯分类器后再迁，不能称整个类无 Android |

总计：38 + 10 + 24 = 72。这只是就绪度分组，不是迁移率或通过率；本轮全部 `inventoried / not-run`。

## 其他候选与缺口

- `TrainingPlaybackState` 类体是 Java 渲染载体，但与 EffectivePodScreen 一样有无用 Android imports，且没有独立旧测试。适合实际 evaluator 抽取时同行；不是已测试权威 session 模型。
- `RemoteScheduleAction`、`SilentInstallResult` 的小类体可清 imports，但前者仍绑定 Repository/Activity 的回调语义、后者属于安装功能；不为迁移数量先搬入 Gate 1。
- `TvScriptRepositoryCourseParser:110/144/165/183/263/288/310`、`TrainingParser:55/69/93/124/149/172` 可将 JSON 解析方法独立出来，但类本身继承 Android/HTTP/文件能力；需要 JSON fixtures、localization/FileResolver/Clock 边界后再迁，现有 72 项没有 parser 专项测试。
- `DisplayUtil`、`BitmapDecoder`、ImageLoader、PlaybackTheme、UI 组件、Activity controllers 不是本批纯业务。
- 72 项没有 session current 迟到/版本守卫、bridge attach/detach、Activity 重建、真实下载去重/取消、Surface 释放和长播测试。尤其 TimelinePlanner 虽可先迁，其 6 项不能替代 Activity 真实时间线。

## 全部 72 项方法映射

ID 沿用原需求 catalog H 节；每一项对应 `SMOKE-<LEG-ID>`。下列位置为 `@Test` 行，方法紧随其后或同一行。新测试目标保留原方法名和 ID 标签，由验收层补 input/mock/expected/配对证据；本审查不写入其台账目录，也不重定义 expected。

### EffectivePodScreenTest（T 根，第一批）
| ID | 方法 | 行 |
| --- | --- | --- |
| LEG-SCREEN-001 | constructor_filtersBlankCardsSoNoActionScreensRemainEmpty | 13 |
| LEG-SCREEN-002 | constructor_keepsPlayableCardsWithActionTextOrMedia | 33 |

### diagnostics/DiagnosticHttpEventsTest（适配层）
| ID | 方法 | 行 |
| --- | --- | --- |
| LEG-DIAGHTTP-001 | classifiesTransportAndHttpErrorsWithoutReadingBodies | 24 |
| LEG-DIAGHTTP-002 | excludesDiagnosticUploadAndCancelledCalls | 43 |
| LEG-DIAGHTTP-003 | brokenReporterCannotBreakRequests | 51 |
| LEG-DIAGHTTP-004 | playerAdapterPreservesExistingRecovery | 56 |

### diagnostics/DiagnosticQueueTest（第二批）
| ID | 方法 | 行 |
| --- | --- | --- |
| LEG-DIAGQUEUE-001 | redactsCredentialsAndSignedUrlsAndBoundsEvents | 34 |
| LEG-DIAGQUEUE-002 | outboxSurvivesRestartAndExpiresBySaveTime | 51 |
| LEG-DIAGQUEUE-003 | outboxCapsFileCountAndDeletesOldestNotForeignFiles | 63 |
| LEG-DIAGQUEUE-004 | outboxCapsTotalBytesAndRejectsOversizeOrTraversal | 73 |
| LEG-DIAGQUEUE-005 | uploadDeletesOnlyAcknowledgedFilesAndRetriesWithoutChangingId | 84 |
| LEG-DIAGQUEUE-006 | timeoutAuthAndOldServerFailuresRemainQueuedWithCappedBackoff | 98 |
| LEG-DIAGQUEUE-007 | corruptOrRejectedFilesDoNotBlockNewLogs | 117 |
| LEG-DIAGQUEUE-008 | unboundDeviceDoesNotUploadButStillCleansExpiredLogs | 127 |
| LEG-DIAGQUEUE-009 | rebindDiscardsOldVenueLogAndLimitsUploadsPerTick | 135 |
| LEG-DIAGQUEUE-010 | crashHandlerWritesBeforeDelegatingEvenWhenLogWriteFails | 146 |

### mqtt/TvMqttMessageManagerTest（适配层）
| ID | 方法 | 行 |
| --- | --- | --- |
| LEG-MQTT-001 | handleMessage_deliversAccountScopedRefreshOnlyForBoundVenue | 14 |
| LEG-MQTT-002 | handleMessage_deliversPairingAndUpdateCommandsWithoutAccountScope | 29 |
| LEG-MQTT-003 | handleMessage_deliversPlaybackCommandsOnlyForCurrentVenue | 52 |
| LEG-MQTT-004 | handleMessage_extractsNamespaceFromTopicWhenPayloadOmitsVenue | 77 |
| LEG-MQTT-005 | accountScope_rejectsUnboundOrUnmatchedMessages | 93 |
| LEG-MQTT-006 | publishPresenceEvents_normalizeIdentifiersAndClampScreenNumber | 109 |
| LEG-MQTT-007 | getSubscribedTopics_usesBoundOrUnboundRoutes | 130 |

### mvi/TvReducerTest（第一批）
| ID | 方法 | 行 |
| --- | --- | --- |
| LEG-REDUCER-001 | reduce_unknownIntentKeepsNoActionScreenStateUnchanged | 10 |
| LEG-REDUCER-002 | reduce_startPreviewMovesToPlaybackWithoutLosingScreenNumber | 23 |
| LEG-REDUCER-003 | reduce_finishPlaybackClearsActiveCourseAndShowsFinishSurface | 36 |

### player/TimelinePlannerTest（第一批）
| ID | 方法 | 行 |
| --- | --- | --- |
| LEG-TIMELINE-001 | build_singleScreenCourseMaterializesWorkForAllThreeScreens | 14 |
| LEG-TIMELINE-002 | build_placesHydrateAfterLongestMaterializedTrainingScreen | 31 |
| LEG-TIMELINE-003 | build_usesPodEndingSecondsInsteadOfCourseDefault | 47 |
| LEG-TIMELINE-004 | build_fallsBackToCourseDefaultForLegacyPod | 62 |
| LEG-TIMELINE-005 | build_switchRoundsRotatePairsAndMoveStationBetweenRounds | 77 |
| LEG-TIMELINE-006 | build_switchPodDisplaysSetRestAsSwitch | 100 |

### repository/ApiClientTest（适配层）
| ID | 方法 | 行 |
| --- | --- | --- |
| LEG-HTTP-001 | apiClient_addsBackupCandidatesAfterSecureFailures | 11 |
| LEG-HTTP-002 | apiClient_resetsBackupStateAfterPrimaryRecovery | 32 |

### repository/ConnectionFallbackPolicyTest（第一批）
| ID | 方法 | 行 |
| --- | --- | --- |
| LEG-FALLBACK-001 | shouldUseBackup_respectsFailureThresholdBoundary | 17 |
| LEG-FALLBACK-002 | resolveMediaUrlCandidates_keepsPrimaryOnlyBeforeFallback | 23 |
| LEG-FALLBACK-003 | resolveMediaUrlCandidates_rewritesRelativeAndAbsolutePrimaryUrlsForFallback | 31 |
| LEG-FALLBACK-004 | brokerUris_addsMqttBackupOnlyWhenRequested | 49 |

### repository/DiagnosticUploadClientTest（适配层）
| ID | 方法 | 行 |
| --- | --- | --- |
| LEG-UPLOAD-001 | productionUploaderCanInitializeWithoutMakingAnyRequest | 49 |
| LEG-UPLOAD-002 | sendsNdjsonFileWithBindingHeadersAndRequiresMatchingAcknowledgement | 53 |
| LEG-UPLOAD-003 | missingAcknowledgementRetainsFile | 72 |
| LEG-UPLOAD-004 | httpFailureReturnsStatusWithoutRetryingOverAnotherOrigin | 79 |
| LEG-UPLOAD-005 | transportFailureDoesNotRetryTheSameSecureOriginAsBackup | 86 |
| LEG-UPLOAD-006 | existingJsonRequestsKeepHeadersBodyParsingAndFallbackBehavior | 97 |

### repository/MediaDownloadRequestHeadersTest（第一批）
| ID | 方法 | 行 |
| --- | --- | --- |
| LEG-MEDIAHEADERS-001 | create_includesStableTvMediaIdentity | 10 |
| LEG-MEDIAHEADERS-002 | create_omitsUnknownOptionalIdentity | 22 |

### repository/MediaDownloadRetryPolicyTest（第一批）
| ID | 方法 | 行 |
| --- | --- | --- |
| LEG-RETRY-001 | isRetryableStatus_onlyAllowsTemporaryFailures | 10 |
| LEG-RETRY-002 | delayMs_prefersRetryAfterAndBoundsExponentialDelay | 18 |

### repository/ServerConfigTest（适配层）
| ID | 方法 | 行 |
| --- | --- | --- |
| LEG-CONFIG-001 | normalizeAccountNamespace_trimsAndLowercasesVenueIds | 9 |
| LEG-CONFIG-002 | buildTopics_useUnboundTopicWhenNamespaceIsMissing | 15 |
| LEG-CONFIG-003 | buildTopics_appendNormalizedBoundNamespace | 21 |
| LEG-CONFIG-004 | mqttBrokerUris_keepsPrimaryFirstAndBackupSecond | 27 |
| LEG-CONFIG-005 | normalizeRemoteUrl_upgradesLegacyProductionHttpUrls | 37 |

### util/LocalVideoPlaybackPolicyTest（第一批）
| ID | 方法 | 行 |
| --- | --- | --- |
| LEG-LOCALVIDEO-001 | rejectsRemoteAndMissingMedia | 11 |
| LEG-LOCALVIDEO-002 | acceptsReadableLocalMedia | 18 |

### util/ScreenMediaResourcePolicyTest（第一批）
| ID | 方法 | 行 |
| --- | --- | --- |
| LEG-MEDIAPOLICY-001 | infoScreensUseMetadataOnly | 9 |
| LEG-MEDIAPOLICY-002 | videoScreensRequireCachedMedia | 15 |

### util/TimeDisplayFormatterTest（第一批）
| ID | 方法 | 行 |
| --- | --- | --- |
| LEG-FORMAT-001 | formatCountdownSeconds_clampsNegativeAndKeepsSubMinuteCompact | 8 |
| LEG-FORMAT-002 | formatCountdownSeconds_formatsMinuteBoundaries | 15 |
| LEG-FORMAT-003 | formatClockCountdown_usesStableMinuteSecondWidth | 22 |

### util/TrainingLayoutCalculatorTest（第一批）
| ID | 方法 | 行 |
| --- | --- | --- |
| LEG-LAYOUT-001 | normalizeRowLayouts_usesLegacySingleColumnForThreeCards | 11 |
| LEG-LAYOUT-002 | normalizeRowLayouts_respectsProvidedSingleAndDoubleRowsUntilCardsConsumed | 18 |
| LEG-LAYOUT-003 | calculateVideoRowHeights_preservesSixteenByNineForWideAndGridRows | 25 |
| LEG-LAYOUT-004 | calculateRowHeights_scalesMixedRowsToFitViewport | 31 |
| LEG-LAYOUT-005 | calculateRowGap_compactsDenseLayouts | 48 |

### util/TrainingProgressCalculatorTest（第一批）
| ID | 方法 | 行 |
| --- | --- | --- |
| LEG-PROGRESS-001 | buildHorizontalWorkTimeline_skipsRestAndMarksHydrateBreak | 14 |
| LEG-PROGRESS-002 | getFormalTrainingTotalSeconds_excludesHydrateBreaks | 29 |
| LEG-PROGRESS-003 | resolveFormalTrainingElapsedSeconds_freezesDuringHydrateBreak | 37 |
| LEG-PROGRESS-004 | resolveHorizontalWorkElapsedSeconds_freezesDuringRestAndClampsAfterEnd | 47 |
| LEG-PROGRESS-005 | buildHorizontalWorkTimings_switchPairSeparatesRealRestFromWorkProgress | 57 |
| LEG-PROGRESS-006 | buildHorizontalWorkTimings_reportsRealStartOffsetsAcrossSwitchRest | 72 |
| LEG-PROGRESS-007 | buildHorizontalWorkTimings_switchRoundsDoNotMultiplyByPairCount | 85 |

## Gate 1 准备好的实施边界（尚未授权）

协调者已确认建立 Java library 构建、JDK17/JUnit4.13.2/JaCoCo0.8.12、`:tv-core` 映射与 `contracts/generated/java` sources；本任务不再改构建文件。仍需等待 define 生成 Java API 门禁、源清单和 `native/tv-core` 写权限批准。保留 38 项方法和独立 expected，先记录 baseline characterization 结果，再写新增边界 Red、迁入 Green、清理 imports/拆包 Refactor。先后差分证据不能用编译失败冒充业务 Red。没有新 APK/bridge/Activity/MQTT/下载/安装代码属于本 Gate。

原测试运行在 Android app 的 stub classpath；新 Java library 需要实际证明不导入 Android，所有源文件纳入 JaCoCo，保留未执行项。新增 parser、实际训练 evaluator、session 测试是另立任务，不能因先迁 38 项而缩小 72 项追踪分母。
