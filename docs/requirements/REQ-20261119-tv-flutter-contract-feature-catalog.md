# Flutter TV: 协议常量、Feature 与 TDD 对照台账

> 架构更新：参见 [共享 Dart 核心修订](REQ-20261119-tv-flutter-dart-shared-core.md)。稳定 Feature/Test ID 和原版来源保持不变，候选实现/运行证据改为 Dart；Java 对照记录不表示新项目仍保留 Java 业务实现。

## 2026-11-29 公开单仓集成状态

当前工程入口为 [apps/infini-tv-flutter](../../apps/infini-tv-flutter/)，已纳入公开单仓，不再依赖独立 Git 仓库或 submodule。它是新 Flutter 应用，不替换或覆盖原生 `apps/tv-android`；独立包名、私有数据、绑定及更新渠道边界继续有效。共享 Dart 是业务/runtime 唯一所有者，Android 仅执行播放和系统能力。

当前测试/导入基线以应用内 [PUBLIC_IMPORT](../../apps/infini-tv-flutter/docs/application-integration/PUBLIC_IMPORT.md)、[实现状态](../../apps/infini-tv-flutter/docs/IMPLEMENTATION_STATUS.md)、[应用代码地图](../../apps/infini-tv-flutter/docs/CODEMAP.md) 和 [测试台账](../../apps/infini-tv-flutter/docs/testing/README.md) 为准。2026-11-29 的 `node scripts/verify.mjs --layer=all` 应用门禁 **20/20 通过**；它是检查项通过数，不是 131 项台账全部完成。台账含 27 个 Feature / 131 个 Case，**paired units 仍为 38/131，本轮 paired device smoke 为 `not-run`**。历史真机记录不能转记为本次 public checkout 的实测。

本次文档集成不安装应用或操作生产，不携带旧私有配置、凭据、签名或真实场馆/设备标识。主代理已完成 root coverage 9/9 检查；GitHub hosted CI 结果单独记录。平台性能、旧版一对一视觉/播放、签名发布与 Windows/iOS 宿主仍需单独验收。

## A. 历史盘点范围与当前阅读方式

- Status: In progress，2026-11-19 用户批准按层 TDD 实施。
- 项目现位于 `apps/infini-tv-flutter`，执行进度以应用 docs 为准。以下原版源码盘点、设计样本及逐方法表保留 2026-11-19 的范围与状态，不把静态登记、历史 not-run 或旧生成目标当作当前实现结论。
- 主规范: [独立重构开发规范与验收方案](REQ-20261119-tv-flutter-native-rebuild.md)。本文是该需求的可追溯附录，不是另一项实现需求。
- 本轮只读检查当前新版 Android 与相关 Server/MQTT 发布代码，不改它们的行为。
- 2026-11-19 盘点代码 HEAD: `503ce5ae47802228cb4c6a4d2170ccb3d0b927fc`。只表示此次盘点源码版本，不表示最终冻结基线 APK 或测试通过。
- 初始盘点登记 17 个测试类的 72 个 `@Test` 方法，当时仅记为 `inventoried / not-run`。下文 H 表保留该历史快照；当前 131 Case 的执行状态和 38 个 paired units 以应用 manifest/报告为准，不从此表推导最新成绩。
- Feature 清单是代码入口与需求交叉盘点的初稿。历史人工验收证据、每个复杂用例的完整 fixtures 和真实桥接执行器仍需在开发前补齐，不能把本文当作“全功能已覆盖”证明。
- 定义区的值分为“当前观察”与“拟定治理”。抽取常量不得改变现有 wire value、QoS、时间单位和兼容含义。

## B. 唯一 Define 文件规范

### B.1 单一来源与生成物

```text
contracts/tv_define.yaml             # 唯一人工维护入口，按业务分组
          |
          +-> Kotlin/Java TvDefine / 类型化枚举 / TopicBuilder 规格
          +-> Dart TvDefine / 必需的展示枚举
          +-> Pigeon 需要的共享枚举声明（不手写第二份）
          +-> docs/generated/PROTOCOL_DEFINITIONS.md
```

生成脚本使用标准 YAML parser 和 schema validator，不用正则解析 YAML。协议方法签名仍在 `pigeons/tv_api.dart`；生成器将共享枚举作为 Pigeon 输入的一部分，schema 和消息值不可各维护一份。生成代码带源 defineId 注释并由 CI 重生成核对。

每项字段: `defineId / symbol / kind / value or envKey / unit / description / source / consumers / compatibility / sensitive / featureIds / testIds`。可以分组引用统一元数据，但每项在生成文档里必须完整展开。

示例，仅展示一种定义，完整文件在建项阶段根据此台账实现:

```yaml
schemaVersion: 1
mqtt:
  controlTopic:
    defineId: MQTT-TOPIC-CONTROL
    symbol: MqttTopics.control
    kind: topicTemplate
    value: "infini/tv/control/{namespace}"
    unit: none
    description: 场馆控制通知；未绑定使用约定占位，禁止通配订阅。
    source: ServerConfig.buildControlTopic
    consumers: [NativeMqttRouting]
    compatibility: wire value 不变；topic 本身不是业务授权依据。
    sensitive: false
    featureIds: [FEAT-TV-MQTT]
    testIds: [MQTT-01, MQTT-02, MQTT-03]
```

`namespace`、deviceId、课程 ID 是数据，不是常量，不能枚举场馆名称硬编码业务。现有测试场馆特例要作为带理由的配置规则显式登记，未来是否改规则另提需求。

### B.2 定义注释必须回答的问题

1. 这个值是什么业务含义，生产者和消费者分别是谁？
2. 是协议线值、内部状态、策略默认值、环境配置，还是用户数据？
3. 时间单位是秒还是毫秒，大小单位是 byte 还是 MiB？
4. 缺失、未知、非法值如何处理，有没有旧别名？
5. 修改它会影响哪些 Feature 和 Test ID，是否涉及服务端？
6. 原始来源在哪里，不能改的兼容约束是什么？

禁止“常量的注释=常量名称中文翻译”却没有语义和影响说明。新增协议/策略必须同时增加 define、测试和用途文档。

## C. MQTT 已核实的 Topic 与订阅

来源: [ServerConfig](../../apps/tv-android/app/src/main/java/com/infini/tv/repository/ServerConfig.java)、[消息管理](../../apps/tv-android/app/src/main/java/com/infini/tv/mqtt/TvMqttMessageManager.java)、[连接实现](../../apps/tv-android/app/src/main/java/com/infini/tv/mqtt/TvMqttClient.java)、[服务端发布](../../apps/server/src/services/tv-control.ts)。

| Define ID | Topic | TV 方向 | 已观察到的 QoS / retain | 语义与验收 |
| --- | --- | --- | --- | --- |
| MQTT-TOPIC-CONTROL | `infini/tv/control/{namespace}` | 订阅 | TV 请求 QoS 1；Server 控制发布 QoS 0、retain=false | 已绑定当前场馆控制；消息仍需身份/作用域校验 |
| MQTT-TOPIC-SESSION | `infini/tv/session/{namespace}` | 订阅 | TV 请求 QoS 1；Server session 发布 QoS 1、retain=false | 提示拉 current，不直接以 MQTT payload 代替权威状态 |
| MQTT-TOPIC-CONTROL-UNBOUND | `infini/tv/control/__unbound__` | 未绑定时订阅 | TV 请求 QoS 1 | 控制 topic 模板加未绑定占位生成，不重复手写完整值 |
| MQTT-TOPIC-SESSION-UNBOUND | `infini/tv/session/__unbound__` | 未绑定时订阅 | TV 请求 QoS 1 | 同上；未绑定不能执行场馆播放控制 |
| MQTT-TOPIC-PAIRING | `infini/tv/pairing` | 发布 | TV QoS 0；代码未显式设 retain，应在库版本契约测试确认默认 false | 上报配对 presence 与解绑事件，不是 TV 的订阅 topic |

订阅 QoS 与发布 QoS 必须分别命名，不能用一个 `MQTT_QOS` 混在一起。重构不把全部消息统一成 0 或 1，也不改 retain。未绑定占位 `__unbound__` 独立定义，完整路由由模板生成。

当前 namespace 规范化为 trim + lowercase；deviceId/pairToken 上报有 trim + uppercase。新实现需用固定 locale 的适配器并验证旧输入行为。topic 允许字符、空白、`/`、`+`、`#` 和 payload/topic 冲突必须有明确拒绝测试，不能借常量抽取静默放宽订阅范围。

切换绑定要取消旧订阅、建立新订阅，并检查所有迟到消息的上下文。退订失败不能使旧场馆消息继续被执行业务。设备定向 assign/unbind/update 的解析入口不做场馆过滤不等于可以无条件执行，最终 deviceId、screenNumber、绑定资格必须在业务入口验证。

### C.1 MQTT 消息类型清单

| 拟定枚举成员 | 现有 wire `type` | 已读取的主要字段 | 归属与关键行为 |
| --- | --- | --- | --- |
| RefreshChecksum | `refresh_checksum` | venueId/accountNamespace/topic namespace | SYNC；合并刷新，完成后重查 current |
| AssignScreen | `assign_screen` | deviceId, screenNumber, venueId/accountNamespace | BINDING；设备定向配对 |
| UnbindScreen | `unbind_screen` | deviceId | BINDING；设备定向解除 |
| VenueDeleted | `venue_deleted` | namespace, deviceId | BINDING；当前场馆删除后回到配对 |
| ClearCache | `clear_cache` | deviceId | CACHE；设备校验及在用文件保护 |
| InstallAppUpdate | `install_app_update` | deviceId, screenNumber, packageId, version, downloadUrl, checksum | UPDATE；新应用渠道与包身份校验 |
| SessionUpdated | `session_updated` | sessionId, version, state, serverNowMs | SESSION；通知触发 current |
| ShowCoursePlan | `show_course_plan` | scheduleId, courseId, courseName, playbackSessionId, coursePlan | PLAN；显示课程计划 |
| PreviewCourse | `preview_course` | scheduleId, courseId, scheduledStartAtMs, playbackSessionId, bundleChecksum | SESSION；资源与最新状态核对 |
| StartCourse | `start_course` | 上述字段及 playbackStartAtMs, serverNowMs | SESSION；校时后应用 |
| PauseCourse | `pause_course` | scheduleId, courseId, pausedAtMs, playbackSessionId | SESSION；暂停状态收敛 |
| ResumeCourse | `resume_course` | scheduleId, courseId, resumedAtMs, playbackSessionId | SESSION；恢复状态收敛 |
| TerminateCourse | `terminate_course` | scheduleId, courseId, playbackSessionId | SESSION；取消旧 pending |
| PairingPresence | `tv_pairing_presence` | deviceId, pairToken | TV 发布配对在线信息 |
| Unbound | `tv_unbound` | deviceId, venueId, screenNumber, pairToken | TV 发布解绑信息 |

消息类型、字段 key、字段别名都进入 define。Server 目前还会在 session 通知中发送 commandId/lastCommandId、时间线等附加字段，但当前 TV 通知入口不全部消费；必须在 wire fixture 保留兼容样本，不能因为发现这些字段就新增另一套 commandId 去重算法。

错误 JSON、未知 type、字段类型错误、错设备、错场馆均要定义无副作用行为。消息 parse 失败应记录脱敏分类日志，但不能把配对 token 或整份带凭据 payload 打印出来。

### C.2 MQTT 策略定义

| Define 分组 | 当前观察值 | 注意 |
| --- | --- | --- |
| MqttPolicy.connectTimeoutSeconds | 8 秒 | 秒，不能误当毫秒 |
| MqttPolicy.keepAliveSeconds | 60 秒 | 与应用 heartbeat 周期不同 |
| MqttPolicy.cleanSession | true | 不在迁移中改持久会话策略 |
| MqttPolicy.automaticReconnect | true | 应用层不能再叠一个无界重连循环 |
| MqttErrors.connectInProgress | 当前比较数字 32110 | 优先引用 Paho 对应常量，并用锁定版本确认值 |
| SecureFallback.failureThreshold | 2 次 | HTTP/MQTT 适用规则分别测试，不能认为所有失败都计数 |

## D. 其他硬编码/常量盘点

### D.1 HTTP 路由与请求字段

以下是当前 repository 直接访问的主要路由，相对原生 `API_BASE_URL`；由 URI builder 管理编码，不能把 `?` 拼接散落业务类。

| 拟定 ApiRoute | 方法 / 路径 | 已知参数与作用 |
| --- | --- | --- |
| DailyBundle | GET `/tv/daily-bundle` | 日期及场馆/设备上下文；详细 query 在迁移 fixture 锁定 |
| DailyChecksum | GET `/tv/daily-checksum` | 日期及绑定上下文 |
| ScheduleBundle | GET `/tv/schedule-bundle` | scheduleId，单课程资源兜底 |
| CurrentSession | GET `/tv/playback-sessions/current` | accountNamespace, deviceId, screenNumber |
| BindScreen | POST `/tv/screens/bind` | 绑定、配对和设备状态 body |
| ScreenHeartbeat | POST `/tv/screens/heartbeat` | 播放/版本/更新状态 body，返回 sessionOutdated 等 |
| AppPackages | GET `/app-packages` | platform=tv；新 app 不可直接接受旧渠道包 |
| Diagnostics | POST `/tv/diagnostics` | NDJSON 文件和身份 headers |

`X-Infini-Client / X-Infini-App-Version / X-Infini-Device-Id / X-Infini-Screen-Number / X-Infini-Media-Intent / X-Infini-Media-Checksum / X-Infini-Namespace / X-Infini-Pair-Token / X-Infini-Log-Id` 为已观察到的自定义 header，集中定义。标准 header/MIME 优先库内能力；业务代码不重复手写字符串。

原始盘点中的 client 标识为 `tv-android`，但后续 Flutter 实际接入已确认该浏览器选择 header 需要省略，不能照搬旧值或随 applicationId 猜新值。当前 header/响应包装与无 session 计划兼容以应用内 PUBLIC_IMPORT、统一 define 和真实请求回归为准；下表历史协议字段登记不是要求每个客户端全部发送。

查询/body/响应字段须分 DTO 定义，不能仅做一个全局 `KEY_STATE` 就假定所有 state 含义相同。当前 current 解析接受顶层 `session/serverNowMs` 或 `data` 包装，session ID 接受 `id` 或 `sessionId`；这些兼容必须保留在唯一 codec，不散落 Flutter 页面。

### D.2 状态不是一个大枚举

| 定义域 | 已观察到的值 | 不能混淆的语义 |
| --- | --- | --- |
| ServerSessionState | PREVIEW, RUNNING, PAUSED, ENDED, TERMINATED | current 权威状态；未知值明确拒绝/待同步，不猜为 RUNNING |
| HeartbeatPlaybackState | IDLE, PREVIEW, RUNNING, PAUSED | 本机上报，不把 IDLE 当服务器 session 必有的实体 |
| LocalPlaybackStatus | IDLE, PREVIEW, RUNNING, PAUSED, FINISHED | 来自 TvPlaybackStatus，FINISHED 不直接等于所有终态 |
| TvSurface | SELECTOR, VERTICAL_SCHEDULE, HORIZONTAL_SCHEDULE, PLAYBACK, SETTINGS, UPDATE, COURSE_PLAN, FINISH | 页面枚举，不是播放状态 |
| TimelineStage | WARMUP_WATERFALL, POD_WORK, POD_REST, POD_HYDRATE, POD_MOVE_ZONE, POD_FINISH, COOLDOWN_WATERFALL | 播放步骤 stage |
| TransitionCue | SWITCH, MOVE_STATION, MOVE_ZONE, BREAK, CONGRATULATE | 覆盖层/音效语义；POD_REST 可显示 SWITCH，不能只看 stage 判文案 |
| PodEnding / StationFlow | HYDRATE, MOVE_ZONE / SWITCH 等 | 课程字段各有自己的类型域，其余取值在完整解析扫描补齐 |
| MediaPolicy | CACHE_REQUIRED, METADATA_ONLY | 是否需要视频文件，与 UI 状态无关 |
| DiagnosticType | PLAYBACK_ERROR, NETWORK_ERROR, API_ERROR, DOWNLOAD_ERROR, CRASH, MQTT_ERROR | 现有六类；Flutter 错误不能随意新增服务端不识别的 type |

所有枚举必须有 wire codec、未知值策略、解释性注释和对应测试。不用枚举 ordinal 作为服务端协议值。

### D.3 策略、环境与安全

| 定义域 | 当前观察值/规则 | 归属与备注 |
| --- | --- | --- |
| CurrentSessionPolicy.minIntervalMs | 800ms | 合并重复请求 |
| CurrentSessionPolicy.errorBackoffMs | 2000ms | 失败后退避，不是预览 TTL |
| MediaRetryPolicy.maxAttemptsPerUrl | 3 | 每 URL 总尝试次数，不是额外重试次数 |
| MediaRetryPolicy.maxDelayMs | 30000ms | 上限，尊重有效 Retry-After |
| MediaRetryPolicy.retryableStatuses | 408, 425, 429, 500, 502, 503, 504 | 集中业务策略；测试永久失败不会循环 |
| MediaRetryPolicy.baseDelayMs | 1000ms | 指数回退基值；单位明确 |
| DiagnosticPolicy.retentionMs | 10 天折算毫秒 | 按现行保存时间清理，不能与 OSS 30 天混用 |
| DiagnosticPolicy.maxFiles / maxBytes | 128 / 2 MiB | 原生 outbox 的本地上限，不代表服务端全局额度 |
| CourseTimeZone | Asia/Shanghai | 课程业务日期，不是使用盒子当前时区猜测 |
| ScreenMapping | 逻辑 1/2/3 -> 物理 1/3/5；2/4 信息屏 | 类型化映射表，不在页面复制 if(screen==2) |
| DebugVenueRule | 既有指定测试场馆才显示正式组时间 | 定义配置引用与测试，不能将一个场馆规则散落各页面 |
| Environment | API 主/备地址、MQTT 主/备地址、旧 URL 兼容规则 | 单一受控配置；不是复制源码里的旧 IP/域名 |
| Credentials | MQTT/配对/HTTP 凭据来源 | 发现现有配置含内嵌凭据；不在本文重印，不迁进公共 define，接入安全注入 |

这是已核实清单，不声称已经穷尽所有 literal。开工前静态扫描整个新迁入范围，补齐更新状态、缓存 key、错误 code、时间常量、文件路径和偏好 key；每项有处置结论（define、typed DTO、库常量、配置、资源、无业务意义字面量），没有分类完成不能进入该 Feature 实现。

## E. Feature 主清单与 Test ID

`FEAT-TV-*` 是功能身份，不因目录移动而改变。每个 Feature 的详细行为用例可多条，下列覆盖点不是“一个测试足够”的意思。人工验收证据待补项必须公开。

| Feature ID | 功能边界 | 初始用例入口 / 需补充证据 |
| --- | --- | --- |
| FEAT-TV-DEFINE | 协议/策略的单一来源、生成和禁魔法值 | DEFINE-01~05 |
| FEAT-TV-PAIRING | 启动、二维码、presence、凭据与未绑定显示 | MQTT-04/06，LEG-MQTT、UI-01；补真实配对卡 |
| FEAT-TV-BINDING | 指定设备分屏、解绑、场馆删除、切作用域 | MQTT-02/05，SESSION-08，ID-01 |
| FEAT-TV-SCHEDULE | 日期课表、checksum、单课兜底、空和错误页 | HTTP-01/02，CACHE-01，UI-01；补日期边界 |
| FEAT-TV-PLAN | 计划展示、课程说明、计划消息 | MQTT-04，BRIDGE-01，UI-01；补真实计划对照 |
| FEAT-TV-SESSION | 预览/开始/暂停/恢复/结束与本地重入 | SESSION-01~09，LEG-REDUCER |
| FEAT-TV-HEARTBEAT | 在线状态、过期会话纠正 | SESSION-05，HTTP-02，MQTT-07 |
| FEAT-TV-CLOCK | RTT 校时、单调时间、重启恢复 | TIME-01~04 |
| FEAT-TV-TIMELINE | 热身/正式/冷身、Pod 独立补水和显示字段 | COURSE-04/05/06，LEG-TIMELINE |
| FEAT-TV-SWITCH | AB 轮次、SWITCH/MOVE STATION/MOVE ZONE | COURSE-03，LEG-TIMELINE、LEG-PROGRESS |
| FEAT-TV-SCREEN | 三屏映射、有效屏幕和信息屏策略 | COURSE-01，LEG-SCREEN、LEG-MEDIAPOLICY |
| FEAT-TV-LAYOUT | 行增删、单/双视频、混排、缩放 | COURSE-02，LEG-LAYOUT，UI-01 |
| FEAT-TV-WATERFALL | 热身/冷身列表、当前窗口与资源释放 | PLAYER-01/02，PERF-01；补窗口移动边界 |
| FEAT-TV-PLAYER | 本地 VideoView、准备、错误、退出与复用 | PLAYER-01/02，CACHE-02，LEG-LOCALVIDEO |
| FEAT-TV-CACHE | 资源计划、复用、校验、下载、清理、取消 | CACHE-01~06，LEG-RETRY、LEG-MEDIAHEADERS |
| FEAT-TV-HTTP | 请求头、类型化请求、响应兼容、fallback | HTTP-01~05，LEG-HTTP、LEG-FALLBACK、LEG-UPLOAD |
| FEAT-TV-MQTT | topic、订阅、发布、路由、重连 | MQTT-01~08，LEG-MQTT、LEG-CONFIG |
| FEAT-TV-PROGRESS | 横屏进度、elapsed/total、倒计时格式 | COURSE-07，TIME-04，LEG-PROGRESS、LEG-FORMAT |
| FEAT-TV-NAV | 页面切换、返回、焦点与生命周期恢复 | LIFE-01/02，BRIDGE-03，UI-01 |
| FEAT-TV-SETTINGS | 配置读取/校验、确认框、持久化 | BRIDGE-04，UI-01；补设置逐项清单 |
| FEAT-TV-UPDATE | 更新列表、通知、下载验证和安装 | UPDATE-01，HTTP-05，MQTT-04；补权限和取消 |
| FEAT-TV-SYSTEM | 全屏、自启、后台、音效、安装权限 | LIFE-03，PLAYER-02；补不同盒子权限证据 |
| FEAT-TV-DIAGNOSTICS | 六类错误、脱敏、文件限额、补传 | LOG-01/02，LEG-DIAGQUEUE、LEG-DIAGHTTP、LEG-UPLOAD |
| FEAT-TV-I18N | 所有页面语言、长文本和视觉一致 | UI-01，截图矩阵与手工对照 |
| FEAT-TV-ISOLATION | 两版身份、数据、topic 与更新隔离 | ID-01，UPDATE-01，MQTT-05 |
| FEAT-TV-BRIDGE | DTO、快照、顺序、超时、插件生命周期 | BRIDGE-01~04 |
| FEAT-TV-PERFORMANCE | 多路播放、资源预算和耐久 | PERF-01，性能报告和配对设备烟测 |

每个 ID 在后续机器可读 case manifest 中必须有 exactly one 主 Feature，可列 relatedFeatureIds。一个旧方法包含多条断言时，主 ID 不拆丢断言；如拆成多用例，建立子 ID 和完整父映射，覆盖率分母仍保留原方法。

### E.1 新增协议/网络用例

| Test ID | 输入 / Mock | 预期 response / state / effects | 配对 Smoke ID |
| --- | --- | --- | --- |
| DEFINE-01 | 有效 define 与缺少单位/来源/测试引用的 define | 合法生成；非法 schema 失败；错误指向 defineId | SMOKE-DEFINE-01 |
| DEFINE-02 | 两端生成物、共享枚举、重复符号或线值 | 一致且可编译；非法重复失败；不使用 ordinal 发协议 | SMOKE-DEFINE-02 |
| DEFINE-03 | 业务类直接写 topic/state/策略数字与合法生成引用 | 禁魔法值检查拒绝违规；fixture 不被误判 | SMOKE-DEFINE-03 |
| DEFINE-04 | secret 注入缺失、日志含敏感字段 | 无默认明文凭据回退；报明确配置错误；不泄密 | SMOKE-DEFINE-04 |
| DEFINE-05 | 改一个 wire 常量但未改独立批准 fixture | 契约对照失败，不让生产常量同时生成 expected | SMOKE-DEFINE-05 |
| MQTT-01 | 已绑定 venue-test / 未绑定 | 仅订阅各自两条精确 topic，QoS 1；不订阅 pairing/#/+ | SMOKE-MQTT-01 |
| MQTT-02 | namespace A->B，旧 topic 消息迟到，退订失败 | 新订阅正确；旧消息不执行；不重复客户端 | SMOKE-MQTT-02 |
| MQTT-03 | 空格/大小写/非法 namespace，payload 与 topic 冲突 | 合法规范化；非法/冲突明确拒绝，防串场馆 | SMOKE-MQTT-03 |
| MQTT-04 | 13 种入站 type 的有效 payload 与缺字段版本 | 正确映射到各自意图；非法不执行危险操作 | SMOKE-MQTT-04 |
| MQTT-05 | assign/unbind/update/clear_cache 指向另一设备 | 可解析但不能对本机执行；不能仅靠场馆过滤 | SMOKE-MQTT-05 |
| MQTT-06 | presence/unbound 的混合大小写标识 | 正确规范化的 JSON，pairing topic、QoS 0、retain false | SMOKE-MQTT-06 |
| MQTT-07 | MQTT 重复/断线/恢复，心跳落后，Flutter 重建 | 单一连接、订阅恢复、current 合并，不重复开课 | SMOKE-MQTT-07 |
| MQTT-08 | 坏 JSON、未知 type、未知 state | 无 start 等业务副作用；有界脱敏错误/诊断 | SMOKE-MQTT-08 |
| HTTP-01 | MockWebServer 收到 current 请求，含特殊字符参数 | 路径/query 编码及统一 headers 正确；解析为约定 DTO | SMOKE-HTTP-01 |
| HTTP-02 | 同 session 顶层与 data 包装，id/sessionId 别名 | 兼容 adapter 得到相同业务对象，Flutter 无重复解析 | SMOKE-HTTP-02 |
| HTTP-03 | 429/503/超时/401/无效 JSON/取消 | 错误分类和重试次数符合显式策略，不把暂时错误当解绑 | SMOKE-HTTP-03 |
| HTTP-04 | 下载大文件、断流、checksum 错误、请求取消 | streaming；无桥接字节传输；半文件不进入可播缓存 | SMOKE-HTTP-04 |
| HTTP-05 | 副作用请求在连接失败/备用切换/桥接超时 | 不因多层库重试重复执行；请求次数和最终结果可解释 | SMOKE-HTTP-05 |

原始行为存在安全缺口（例如 payload/topic 冲突）时先记录 approved deviation 和基线差异，不能因为旧版缺校验就把它作为新项目的正确 expected；也不能在未评估兼容后偷偷改变线上行为。

## F. 每个 Test Case 的输入输出契约

### F.1 固定文件格式

```text
test_support/fixtures/cases/<Test ID>/
  case.yaml                   # Feature、来源、前置条件、操作、断言与归一化
  input.json                  # 用户操作/消息/初始本地状态
  mocks/http/*.json            # 原始 status/headers/body 与投递顺序
  mocks/mqtt/*.json            # topic、payload、QoS、是否重复/丢失
  mocks/files.json             # 路径别名、大小、校验/可读性/在用状态
  expected.json               # DTO、最终状态、副作用序列与次数
  smoke.yaml                  # SMOKE-<Test ID>，边界、步骤和预期
```

所有案例在开发前写清这些语义；没有 HTTP/文件等依赖的案例明确 `notApplicable`，不用为了凑格式创建空样本。正文以下只给设计样本，不伪称这些文件已经生成。

```yaml
caseId: MQTT-01
featureId: FEAT-TV-MQTT
source: TvMqttMessageManager.getSubscribedTopics
preconditions:
  accountBound: true
  accountNamespace: " Venue-Test "
input:
  event: CONNECTED
mocks:
  broker: recordingFake
expected:
  subscriptionSet:
    - {topic: "infini/tv/control/venue-test", qos: 1}
    - {topic: "infini/tv/session/venue-test", qos: 1}
  forbiddenSubscriptions: ["#", "infini/tv/#", "infini/tv/pairing"]
  businessEffects: []
comparison:
  ignoreSubscriptionOrder: true
  ignoreQos: false
smokeId: SMOKE-MQTT-01
smokeBoundary: isolatedBrokerWithRealMqttAdapter
status: specified-not-run
```

### F.2 HTTP 样本与精确 expected

`HTTP-02` 先锁解析行为，再测 session 应用，避免一个用例同时改全部层。以下使用匿名假数据:

```json
{
  "caseId": "HTTP-02",
  "request": {
    "method": "GET",
    "path": "/tv/playback-sessions/current",
    "query": {"accountNamespace": "venue-test", "deviceId": "TV-TEST-1", "screenNumber": "1"}
  },
  "mockResponse": {
    "status": 200,
    "body": {
      "serverNowMs": 100000,
      "session": {
        "id": "session-test-a", "state": "RUNNING", "version": 2,
        "scheduleId": "schedule-test-a", "courseId": 101,
        "bundleChecksum": "fixture-bundle-a", "serverStartAtMs": 70000,
        "pausedAccumulatedMs": 0, "pausedAtMs": 0, "endedAtMs": 0, "terminatedAtMs": 0
      }
    }
  },
  "expected": {
    "serverNowMs": 100000,
    "session": {
      "id": "session-test-a", "state": "RUNNING", "version": 2,
      "scheduleId": "schedule-test-a", "courseId": 101,
      "bundleChecksum": "fixture-bundle-a", "serverStartAtMs": 70000,
      "pausedAccumulatedMs": 0, "pausedAtMs": 0, "endedAtMs": 0, "terminatedAtMs": 0
    },
    "httpRequestCount": 1,
    "playerStartCount": 0
  }
}
```

`playerStartCount=0` 是此解析边界的断言，不是 RUNNING 会话不播放；播放属于 SESSION-01。第二个 variant 将相同内容包装到 `data` 并用 `sessionId`，应得到同样业务结果。RTT 和 request monotonic 时间另外通过 FakeClock 指定，不以“忽略所有时间字段”绕过校时验证。

错误 variant 必须写具体 status、body、次数和结果，例如 `503 -> HTTP_TEMPORARY_FAILURE` 是拟定内部错误类别，需先进入 define，不能在测试里暗自制造另一套错误码。

### F.3 结果不能由实现倒灌

- expected 由需求规则、人工计算和审核过的原生输出建立，不能运行新实现后“更新快照”覆盖差异。
- 旧版本正确行为作为 characterization 基线；已知缺陷独立记录偏差，并经批准再修复。
- Mock 只模拟外部接口，不模拟待验证业务；HTTP smoke 使用真实 OkHttp/Retrofit + MockWebServer，而不是直接返回仓库对象。
- MQTT smoke 使用隔离 broker 和真实 SDK，终止/开始用假的播放端口保护设备；需要真实渲染的 case 才进入测试盒子。
- 定义类和纯函数的对应 smoke 是组件装配/协议集成，不冒称为端到端设备测试。

## G. 一对一、冒烟与 TDD 台账

```text
Feature ID
  -> Test ID + input/mock/expected hash
      -> baseline adapter/APK result
      -> candidate adapter/APK result
      -> normalized diff (字段白名单受审阅)
      -> SMOKE-<Test ID> baseline + candidate result
      -> Red / Green / Refactor evidence
```

- 对照用同一 Test ID，不创建两个无法关联的“旧版测试名/新版测试名”。执行目标用 `implementation=baseline|candidate` 区分。
- 每条 case 有一条配对 smoke 记录；同一设备操作可验证多个 case，但报告必须逐项引用证据和断言，不一张截图批量标通过。
- 基线缺失、无法控制实际时间、没有硬件或无法合法操作真实环境时标 blocked/not-run，而不是跳过后算完成。
- 每个 Feature 的 happy flow、bad flow、边界和可适用的竞态均有 case；“全部功能”完成判定必须基于已审阅完整入口清单，不能以 72 个旧单测通过为充分条件。
- TDD ledger 包含 `featureId/caseId/fixtureHash/baselineCommit/candidateCommit/redReason/redEvidence/greenEvidence/refactorEvidence/smokeResult/reviewer`。Red 不必进入 Git 主分支，但必须有可追溯输出；已存在代码的 characterization 记录其类型和有效性验证。
- 新代码通过但与原生差异尚未批准，该 Feature 状态为 `parity-blocked`，不得标 done。

## H. 原生已有测试逐方法映射

扫描口径: 当前 `apps/tv-android/app/src/test/java` 内 `@Test` 标注方法，不将 Listener 回调或 helper 算成测试。17 类、72 方法；下表分配稳定 ID，后续只追加，不能重新按排序生成 ID。方法名是当前可追踪输入线索，具体原始断言仍须在迁移前读入 case/fixture。

每条 `LEG-*` 的配对冒烟 ID 均为 `SMOKE-<LEG-ID>`。表中只记录既有测试映射，**不是 72 项完整 input/mock/expected 已完成**；新仓库实施前逐方法补齐原始 fixture/断言与新增边界，然后 Red/Green，不能直接勾选迁移完成。

### H.1 EffectivePodScreenTest

来源: [EffectivePodScreenTest.java](../../apps/tv-android/app/src/test/java/com/infini/tv/EffectivePodScreenTest.java)。主 Feature: `FEAT-TV-SCREEN`；共 2 项；状态均为 `inventoried / not-run`。

| Test ID | 原生方法 | 配对 Smoke ID |
| --- | --- | --- |
| LEG-SCREEN-001 | `constructor_filtersBlankCardsSoNoActionScreensRemainEmpty` | SMOKE-LEG-SCREEN-001 |
| LEG-SCREEN-002 | `constructor_keepsPlayableCardsWithActionTextOrMedia` | SMOKE-LEG-SCREEN-002 |

### H.2 DiagnosticHttpEventsTest

来源: [DiagnosticHttpEventsTest.java](../../apps/tv-android/app/src/test/java/com/infini/tv/diagnostics/DiagnosticHttpEventsTest.java)。主 Feature: `FEAT-TV-DIAGNOSTICS`；共 4 项；状态均为 `inventoried / not-run`。

| Test ID | 原生方法 | 配对 Smoke ID |
| --- | --- | --- |
| LEG-DIAGHTTP-001 | `classifiesTransportAndHttpErrorsWithoutReadingBodies` | SMOKE-LEG-DIAGHTTP-001 |
| LEG-DIAGHTTP-002 | `excludesDiagnosticUploadAndCancelledCalls` | SMOKE-LEG-DIAGHTTP-002 |
| LEG-DIAGHTTP-003 | `brokenReporterCannotBreakRequests` | SMOKE-LEG-DIAGHTTP-003 |
| LEG-DIAGHTTP-004 | `playerAdapterPreservesExistingRecovery` | SMOKE-LEG-DIAGHTTP-004 |

### H.3 DiagnosticQueueTest

来源: [DiagnosticQueueTest.java](../../apps/tv-android/app/src/test/java/com/infini/tv/diagnostics/DiagnosticQueueTest.java)。主 Feature: `FEAT-TV-DIAGNOSTICS`；共 10 项；状态均为 `inventoried / not-run`。

| Test ID | 原生方法 | 配对 Smoke ID |
| --- | --- | --- |
| LEG-DIAGQUEUE-001 | `redactsCredentialsAndSignedUrlsAndBoundsEvents` | SMOKE-LEG-DIAGQUEUE-001 |
| LEG-DIAGQUEUE-002 | `outboxSurvivesRestartAndExpiresBySaveTime` | SMOKE-LEG-DIAGQUEUE-002 |
| LEG-DIAGQUEUE-003 | `outboxCapsFileCountAndDeletesOldestNotForeignFiles` | SMOKE-LEG-DIAGQUEUE-003 |
| LEG-DIAGQUEUE-004 | `outboxCapsTotalBytesAndRejectsOversizeOrTraversal` | SMOKE-LEG-DIAGQUEUE-004 |
| LEG-DIAGQUEUE-005 | `uploadDeletesOnlyAcknowledgedFilesAndRetriesWithoutChangingId` | SMOKE-LEG-DIAGQUEUE-005 |
| LEG-DIAGQUEUE-006 | `timeoutAuthAndOldServerFailuresRemainQueuedWithCappedBackoff` | SMOKE-LEG-DIAGQUEUE-006 |
| LEG-DIAGQUEUE-007 | `corruptOrRejectedFilesDoNotBlockNewLogs` | SMOKE-LEG-DIAGQUEUE-007 |
| LEG-DIAGQUEUE-008 | `unboundDeviceDoesNotUploadButStillCleansExpiredLogs` | SMOKE-LEG-DIAGQUEUE-008 |
| LEG-DIAGQUEUE-009 | `rebindDiscardsOldVenueLogAndLimitsUploadsPerTick` | SMOKE-LEG-DIAGQUEUE-009 |
| LEG-DIAGQUEUE-010 | `crashHandlerWritesBeforeDelegatingEvenWhenLogWriteFails` | SMOKE-LEG-DIAGQUEUE-010 |

### H.4 TvMqttMessageManagerTest

来源: [TvMqttMessageManagerTest.java](../../apps/tv-android/app/src/test/java/com/infini/tv/mqtt/TvMqttMessageManagerTest.java)。主 Feature: `FEAT-TV-MQTT`；共 7 项；状态均为 `inventoried / not-run`。

| Test ID | 原生方法 | 配对 Smoke ID |
| --- | --- | --- |
| LEG-MQTT-001 | `handleMessage_deliversAccountScopedRefreshOnlyForBoundVenue` | SMOKE-LEG-MQTT-001 |
| LEG-MQTT-002 | `handleMessage_deliversPairingAndUpdateCommandsWithoutAccountScope` | SMOKE-LEG-MQTT-002 |
| LEG-MQTT-003 | `handleMessage_deliversPlaybackCommandsOnlyForCurrentVenue` | SMOKE-LEG-MQTT-003 |
| LEG-MQTT-004 | `handleMessage_extractsNamespaceFromTopicWhenPayloadOmitsVenue` | SMOKE-LEG-MQTT-004 |
| LEG-MQTT-005 | `accountScope_rejectsUnboundOrUnmatchedMessages` | SMOKE-LEG-MQTT-005 |
| LEG-MQTT-006 | `publishPresenceEvents_normalizeIdentifiersAndClampScreenNumber` | SMOKE-LEG-MQTT-006 |
| LEG-MQTT-007 | `getSubscribedTopics_usesBoundOrUnboundRoutes` | SMOKE-LEG-MQTT-007 |

### H.5 TvReducerTest

来源: [TvReducerTest.java](../../apps/tv-android/app/src/test/java/com/infini/tv/mvi/TvReducerTest.java)。主 Feature: `FEAT-TV-SESSION`；共 3 项；状态均为 `inventoried / not-run`。

| Test ID | 原生方法 | 配对 Smoke ID |
| --- | --- | --- |
| LEG-REDUCER-001 | `reduce_unknownIntentKeepsNoActionScreenStateUnchanged` | SMOKE-LEG-REDUCER-001 |
| LEG-REDUCER-002 | `reduce_startPreviewMovesToPlaybackWithoutLosingScreenNumber` | SMOKE-LEG-REDUCER-002 |
| LEG-REDUCER-003 | `reduce_finishPlaybackClearsActiveCourseAndShowsFinishSurface` | SMOKE-LEG-REDUCER-003 |

### H.6 TimelinePlannerTest

来源: [TimelinePlannerTest.java](../../apps/tv-android/app/src/test/java/com/infini/tv/player/TimelinePlannerTest.java)。主 Feature: `FEAT-TV-TIMELINE`；共 6 项；状态均为 `inventoried / not-run`。

| Test ID | 原生方法 | 配对 Smoke ID |
| --- | --- | --- |
| LEG-TIMELINE-001 | `build_singleScreenCourseMaterializesWorkForAllThreeScreens` | SMOKE-LEG-TIMELINE-001 |
| LEG-TIMELINE-002 | `build_placesHydrateAfterLongestMaterializedTrainingScreen` | SMOKE-LEG-TIMELINE-002 |
| LEG-TIMELINE-003 | `build_usesPodEndingSecondsInsteadOfCourseDefault` | SMOKE-LEG-TIMELINE-003 |
| LEG-TIMELINE-004 | `build_fallsBackToCourseDefaultForLegacyPod` | SMOKE-LEG-TIMELINE-004 |
| LEG-TIMELINE-005 | `build_switchRoundsRotatePairsAndMoveStationBetweenRounds` | SMOKE-LEG-TIMELINE-005 |
| LEG-TIMELINE-006 | `build_switchPodDisplaysSetRestAsSwitch` | SMOKE-LEG-TIMELINE-006 |

### H.7 ApiClientTest

来源: [ApiClientTest.java](../../apps/tv-android/app/src/test/java/com/infini/tv/repository/ApiClientTest.java)。主 Feature: `FEAT-TV-HTTP`；共 2 项；状态均为 `inventoried / not-run`。

| Test ID | 原生方法 | 配对 Smoke ID |
| --- | --- | --- |
| LEG-HTTP-001 | `apiClient_addsBackupCandidatesAfterSecureFailures` | SMOKE-LEG-HTTP-001 |
| LEG-HTTP-002 | `apiClient_resetsBackupStateAfterPrimaryRecovery` | SMOKE-LEG-HTTP-002 |

### H.8 ConnectionFallbackPolicyTest

来源: [ConnectionFallbackPolicyTest.java](../../apps/tv-android/app/src/test/java/com/infini/tv/repository/ConnectionFallbackPolicyTest.java)。主 Feature: `FEAT-TV-HTTP`；共 4 项；状态均为 `inventoried / not-run`。

| Test ID | 原生方法 | 配对 Smoke ID |
| --- | --- | --- |
| LEG-FALLBACK-001 | `shouldUseBackup_respectsFailureThresholdBoundary` | SMOKE-LEG-FALLBACK-001 |
| LEG-FALLBACK-002 | `resolveMediaUrlCandidates_keepsPrimaryOnlyBeforeFallback` | SMOKE-LEG-FALLBACK-002 |
| LEG-FALLBACK-003 | `resolveMediaUrlCandidates_rewritesRelativeAndAbsolutePrimaryUrlsForFallback` | SMOKE-LEG-FALLBACK-003 |
| LEG-FALLBACK-004 | `brokerUris_addsMqttBackupOnlyWhenRequested` | SMOKE-LEG-FALLBACK-004 |

### H.9 DiagnosticUploadClientTest

来源: [DiagnosticUploadClientTest.java](../../apps/tv-android/app/src/test/java/com/infini/tv/repository/DiagnosticUploadClientTest.java)。主 Feature: `FEAT-TV-DIAGNOSTICS`；共 6 项；状态均为 `inventoried / not-run`。

| Test ID | 原生方法 | 配对 Smoke ID |
| --- | --- | --- |
| LEG-UPLOAD-001 | `productionUploaderCanInitializeWithoutMakingAnyRequest` | SMOKE-LEG-UPLOAD-001 |
| LEG-UPLOAD-002 | `sendsNdjsonFileWithBindingHeadersAndRequiresMatchingAcknowledgement` | SMOKE-LEG-UPLOAD-002 |
| LEG-UPLOAD-003 | `missingAcknowledgementRetainsFile` | SMOKE-LEG-UPLOAD-003 |
| LEG-UPLOAD-004 | `httpFailureReturnsStatusWithoutRetryingOverAnotherOrigin` | SMOKE-LEG-UPLOAD-004 |
| LEG-UPLOAD-005 | `transportFailureDoesNotRetryTheSameSecureOriginAsBackup` | SMOKE-LEG-UPLOAD-005 |
| LEG-UPLOAD-006 | `existingJsonRequestsKeepHeadersBodyParsingAndFallbackBehavior` | SMOKE-LEG-UPLOAD-006 |

### H.10 MediaDownloadRequestHeadersTest

来源: [MediaDownloadRequestHeadersTest.java](../../apps/tv-android/app/src/test/java/com/infini/tv/repository/MediaDownloadRequestHeadersTest.java)。主 Feature: `FEAT-TV-CACHE`；共 2 项；状态均为 `inventoried / not-run`。

| Test ID | 原生方法 | 配对 Smoke ID |
| --- | --- | --- |
| LEG-MEDIAHEADERS-001 | `create_includesStableTvMediaIdentity` | SMOKE-LEG-MEDIAHEADERS-001 |
| LEG-MEDIAHEADERS-002 | `create_omitsUnknownOptionalIdentity` | SMOKE-LEG-MEDIAHEADERS-002 |

### H.11 MediaDownloadRetryPolicyTest

来源: [MediaDownloadRetryPolicyTest.java](../../apps/tv-android/app/src/test/java/com/infini/tv/repository/MediaDownloadRetryPolicyTest.java)。主 Feature: `FEAT-TV-CACHE`；共 2 项；状态均为 `inventoried / not-run`。

| Test ID | 原生方法 | 配对 Smoke ID |
| --- | --- | --- |
| LEG-RETRY-001 | `isRetryableStatus_onlyAllowsTemporaryFailures` | SMOKE-LEG-RETRY-001 |
| LEG-RETRY-002 | `delayMs_prefersRetryAfterAndBoundsExponentialDelay` | SMOKE-LEG-RETRY-002 |

### H.12 ServerConfigTest

来源: [ServerConfigTest.java](../../apps/tv-android/app/src/test/java/com/infini/tv/repository/ServerConfigTest.java)。主 Feature: `FEAT-TV-HTTP`；共 5 项；状态均为 `inventoried / not-run`。

| Test ID | 原生方法 | 配对 Smoke ID |
| --- | --- | --- |
| LEG-CONFIG-001 | `normalizeAccountNamespace_trimsAndLowercasesVenueIds` | SMOKE-LEG-CONFIG-001 |
| LEG-CONFIG-002 | `buildTopics_useUnboundTopicWhenNamespaceIsMissing` | SMOKE-LEG-CONFIG-002 |
| LEG-CONFIG-003 | `buildTopics_appendNormalizedBoundNamespace` | SMOKE-LEG-CONFIG-003 |
| LEG-CONFIG-004 | `mqttBrokerUris_keepsPrimaryFirstAndBackupSecond` | SMOKE-LEG-CONFIG-004 |
| LEG-CONFIG-005 | `normalizeRemoteUrl_upgradesLegacyProductionHttpUrls` | SMOKE-LEG-CONFIG-005 |

### H.13 LocalVideoPlaybackPolicyTest

来源: [LocalVideoPlaybackPolicyTest.java](../../apps/tv-android/app/src/test/java/com/infini/tv/util/LocalVideoPlaybackPolicyTest.java)。主 Feature: `FEAT-TV-PLAYER`；共 2 项；状态均为 `inventoried / not-run`。

| Test ID | 原生方法 | 配对 Smoke ID |
| --- | --- | --- |
| LEG-LOCALVIDEO-001 | `rejectsRemoteAndMissingMedia` | SMOKE-LEG-LOCALVIDEO-001 |
| LEG-LOCALVIDEO-002 | `acceptsReadableLocalMedia` | SMOKE-LEG-LOCALVIDEO-002 |

### H.14 ScreenMediaResourcePolicyTest

来源: [ScreenMediaResourcePolicyTest.java](../../apps/tv-android/app/src/test/java/com/infini/tv/util/ScreenMediaResourcePolicyTest.java)。主 Feature: `FEAT-TV-SCREEN`；共 2 项；状态均为 `inventoried / not-run`。

| Test ID | 原生方法 | 配对 Smoke ID |
| --- | --- | --- |
| LEG-MEDIAPOLICY-001 | `infoScreensUseMetadataOnly` | SMOKE-LEG-MEDIAPOLICY-001 |
| LEG-MEDIAPOLICY-002 | `videoScreensRequireCachedMedia` | SMOKE-LEG-MEDIAPOLICY-002 |

### H.15 TimeDisplayFormatterTest

来源: [TimeDisplayFormatterTest.java](../../apps/tv-android/app/src/test/java/com/infini/tv/util/TimeDisplayFormatterTest.java)。主 Feature: `FEAT-TV-PROGRESS`；共 3 项；状态均为 `inventoried / not-run`。

| Test ID | 原生方法 | 配对 Smoke ID |
| --- | --- | --- |
| LEG-FORMAT-001 | `formatCountdownSeconds_clampsNegativeAndKeepsSubMinuteCompact` | SMOKE-LEG-FORMAT-001 |
| LEG-FORMAT-002 | `formatCountdownSeconds_formatsMinuteBoundaries` | SMOKE-LEG-FORMAT-002 |
| LEG-FORMAT-003 | `formatClockCountdown_usesStableMinuteSecondWidth` | SMOKE-LEG-FORMAT-003 |

### H.16 TrainingLayoutCalculatorTest

来源: [TrainingLayoutCalculatorTest.java](../../apps/tv-android/app/src/test/java/com/infini/tv/util/TrainingLayoutCalculatorTest.java)。主 Feature: `FEAT-TV-LAYOUT`；共 5 项；状态均为 `inventoried / not-run`。

| Test ID | 原生方法 | 配对 Smoke ID |
| --- | --- | --- |
| LEG-LAYOUT-001 | `normalizeRowLayouts_usesLegacySingleColumnForThreeCards` | SMOKE-LEG-LAYOUT-001 |
| LEG-LAYOUT-002 | `normalizeRowLayouts_respectsProvidedSingleAndDoubleRowsUntilCardsConsumed` | SMOKE-LEG-LAYOUT-002 |
| LEG-LAYOUT-003 | `calculateVideoRowHeights_preservesSixteenByNineForWideAndGridRows` | SMOKE-LEG-LAYOUT-003 |
| LEG-LAYOUT-004 | `calculateRowHeights_scalesMixedRowsToFitViewport` | SMOKE-LEG-LAYOUT-004 |
| LEG-LAYOUT-005 | `calculateRowGap_compactsDenseLayouts` | SMOKE-LEG-LAYOUT-005 |

### H.17 TrainingProgressCalculatorTest

来源: [TrainingProgressCalculatorTest.java](../../apps/tv-android/app/src/test/java/com/infini/tv/util/TrainingProgressCalculatorTest.java)。主 Feature: `FEAT-TV-PROGRESS`；共 7 项；状态均为 `inventoried / not-run`。

| Test ID | 原生方法 | 配对 Smoke ID |
| --- | --- | --- |
| LEG-PROGRESS-001 | `buildHorizontalWorkTimeline_skipsRestAndMarksHydrateBreak` | SMOKE-LEG-PROGRESS-001 |
| LEG-PROGRESS-002 | `getFormalTrainingTotalSeconds_excludesHydrateBreaks` | SMOKE-LEG-PROGRESS-002 |
| LEG-PROGRESS-003 | `resolveFormalTrainingElapsedSeconds_freezesDuringHydrateBreak` | SMOKE-LEG-PROGRESS-003 |
| LEG-PROGRESS-004 | `resolveHorizontalWorkElapsedSeconds_freezesDuringRestAndClampsAfterEnd` | SMOKE-LEG-PROGRESS-004 |
| LEG-PROGRESS-005 | `buildHorizontalWorkTimings_switchPairSeparatesRealRestFromWorkProgress` | SMOKE-LEG-PROGRESS-005 |
| LEG-PROGRESS-006 | `buildHorizontalWorkTimings_reportsRealStartOffsetsAcrossSwitchRest` | SMOKE-LEG-PROGRESS-006 |
| LEG-PROGRESS-007 | `buildHorizontalWorkTimings_switchRoundsDoNotMultiplyByPairCount` | SMOKE-LEG-PROGRESS-007 |

## I. 初始盘点交付与后续门禁（历史）

- 2026-11-19 初始盘点完成: 源码 topic/消息/关键常量核查、27 个 Feature 草案、18 个新增协议/网络测试设计、72 个既有测试方法 ID 登记、输入输出和一对一模板、主规范 TDD 修订。
- 初始盘点时未完成（不是当前实现状态，当前状态见文首应用 docs）: 真实执行原生测试、完整手工验收资料收集、所有案例可执行 fixture、define 文件生成器、Flutter/原生项目、设备 smoke、任何生产操作。
- 开工门禁: 逐 Feature 入口签收，所有既有测试映射完整，input/mock/expected 和 smoke 定义审核，define 引用完整；阶段实现必须遵守先测试后实现。
- 保留主规范前版所有 Test ID，不因为新增台账重编号。案例状态与功能完成度在报告中分别计算。
