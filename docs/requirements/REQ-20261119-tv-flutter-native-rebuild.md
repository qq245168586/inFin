# REQ-20261119-tv-flutter-native-rebuild: Flutter TV 独立重构开发规范与验收方案

> 2026-11-19 架构修订：[共享 Dart 核心](REQ-20261119-tv-flutter-dart-shared-core.md) 已获用户确认。下文关于 Java 核心、原生 runtime/HTTP/MQTT 唯一所有权的旧设计已被该修订替代；共享业务和唯一 runtime 改为 Dart，原生仅承担播放与系统能力。其他隔离、协议、TDD 和验收要求继续有效，历史 Java 测试结果不是新的 Dart 验收结果。

## 2026-11-29 公开单仓集成状态

当前工程入口为 [apps/infini-tv-flutter](../../apps/infini-tv-flutter/)，已纳入公开单仓，不再依赖独立 Git 仓库或 submodule。它是新 Flutter 应用，不替换或覆盖原生 `apps/tv-android`；独立包名、私有数据、绑定及更新渠道边界继续有效。共享 Dart 是业务/runtime 唯一所有者，Android 仅执行播放和系统能力。

当前测试/导入基线以应用内 [PUBLIC_IMPORT](../../apps/infini-tv-flutter/docs/application-integration/PUBLIC_IMPORT.md)、[实现状态](../../apps/infini-tv-flutter/docs/IMPLEMENTATION_STATUS.md)、[应用代码地图](../../apps/infini-tv-flutter/docs/CODEMAP.md) 和 [测试台账](../../apps/infini-tv-flutter/docs/testing/README.md) 为准。2026-11-29 的 `node scripts/verify.mjs --layer=all` 应用门禁 **20/20 通过**；它是检查项通过数，不是 131 项台账全部完成。台账含 27 个 Feature / 131 个 Case，**paired units 仍为 38/131，本轮 paired device smoke 为 `not-run`**。历史真机记录不能转记为本次 public checkout 的实测。

本次文档集成不安装应用或操作生产，不携带旧私有配置、凭据、签名或真实场馆/设备标识。主代理已完成 root coverage 9/9 检查；GitHub hosted CI 结果单独记录。平台性能、旧版一对一视觉/播放、签名发布与 Windows/iOS 宿主仍需单独验收。

## 0. 文档状态与阅读说明

- Status: In progress，2026-11-19 用户批准按团队分工和 TDD 分层实施。
- Created / Updated: 2026-11-19。
- 目标项目: `apps/infini-tv-flutter`，公开单仓内的独立工程、独立 Android 应用；不是 submodule，也不是原生应用的替代发布。
- 本次范围: 仅同步根需求文档和导航；不改 Flutter/原生代码、不安装、不提交、不发布。当前完整应用基线及测试结果见文首应用 docs。
- 下文第 2 至 14 节保留原设计和验收约束；其中 Java 核心、原生 HTTP/MQTT/runtime、JVM 业务测试及旧目录布局属于已被 Dart 修订替代的历史方案，不得用来反向重建第二套业务状态。实际模块、桥接与命令以应用 CODEMAP 和 PUBLIC_IMPORT 为准。设计阈值不代表已测成绩。
- 标记为“必须”的条款是开发约束；拟定阈值在第一阶段真机基线报告中确认，不能在失败后单方面降低。
- 审阅重点: 第 2 节功能分工、第 3 节架构、第 4 节目录、第 9 至 12 节测试与交付。
- 本轮补充: 强制集中 define、MQTT topic/消息清单、Feature 驱动 TDD、稳定 Test ID、原生/新版一对一及配对冒烟。详见 [协议常量与 Feature/TDD 台账](REQ-20261119-tv-flutter-contract-feature-catalog.md)。
- 执行进度以应用 `docs/IMPLEMENTATION_STATUS.md` 和最新 PUBLIC_IMPORT 为准；已登记用例不等于已经执行。API 的 method/path/query/header/body/response 声明集中在同一个 `contracts/tv_define.yaml`，业务代码只引用生成常量。
- 历史首批 Java 实施结果（不是当前公开集成成绩）：Gate 0 及 Gate 1 首批纯业务通过；38 项旧方法对照、27 项新增边界，共 65 项原生测试通过，已迁入业务行覆盖率 98.81%、分支 90.44%。现有 Android 174 个源码文件指纹不变。当时 runtime、实际播放 evaluator、桥接和页面尚未完成、APK 仅骨架；当前代码已有这些模块，但全功能、真机/目标板性能与替换发布仍未验收。

## 1. 需求、目标与非目标

### 1.1 需求摘要

建立新的 Flutter TV 项目，普通页面使用 Flutter，播放相关页面和播放器使用 Android 原生实现，通过类型安全桥接连接。以当前新版安卓 TV 的页面与业务行为为基准，不使用早期 Flutter 项目作为实现基础。现有安卓项目继续独立构建、发布和维护，新项目不得改变它的源码、缓存、设备绑定和升级渠道。

“页面一致”包括布局、色彩、字体、信息层级、视频显示比例、状态文案、焦点、遥控器操作及横竖屏行为，不仅是大致相似。播放性能以同一盒子、同一素材、同一场景下的现有安卓版为对照，不能以改用 Flutter 或原生桥接为由承诺天然相同。

### 1.2 Goals

1. 保持当前 TV 的完整页面与课程控制功能，不新增课程规则。
2. 避免跨语言重复维护 MQTT、下载、session、校时、课程时长和播放状态。
3. 在新仓库内按业务拆分原生内核，使业务单测不依赖 Activity 和播放器实机。
4. 桥接只传命令和状态，不传视频帧，不驱动逐帧倒计时。
5. 提交必须走自动检查，交付有 HTML 测试与覆盖率报告、可追溯测试用例及真机验收证据。
6. 先登记原生版所有功能及已有测试，写定输入、Mock、预期输出和禁止副作用，再逐 Feature 执行 Red -> Green -> Refactor；禁止实现完成后补几个测试就称为 TDD。
7. 协议和业务魔法值必须集中定义、注释和审查，生产业务代码不得散落 topic、状态字符串、路径、阈值或手写重复常量。

### 1.3 Non-goals

- 不重构旧 Flutter 项目，不更改当前 `apps/tv-android`。
- 不顺便更换当前播放器为 IJK、Media3 或其他播放框架。
- 不新增多分辨率转码、不修改上传素材或课程数据库。
- 不更改 session 协议、MQTT QoS/topic、课程脚本格式和现有课程规则。
- 第一阶段不做 iOS TV、Web、桌面跨平台播放，也不追求全部逻辑迁移到 Dart。
- 不把所有 UI 控件纳入单元测试；UI 通过独立视觉、导航及真机验收覆盖。

### 1.4 关联需求与可信基线

| 现有文档 / 实现 | 必须继承的约束 |
| --- | --- |
| [Current Session 同步收敛](REQ-20260626-tv-current-session-sync.md) | MQTT 为通知；current 为权威；同步后重查；终止取消旧意图；校时追进度 |
| [本地视频播放](REQ-20260714-tv-local-video-only-playback.md) | 只播本地文件；屏幕 2/4 不下载 MP4 |
| [媒体传输保护](REQ-20260715-tv-media-delivery-protection.md) | 身份请求头、有限退避、避免重复下载 |
| [SWITCH 轮转](REQ-20260719-switch-pod-ab-round-rotation.md) | loopCount 独立于卡片数量；SWITCH / MOVE STATION / MOVE ZONE 不混用 |
| [独立 Pod 补水](REQ-20260719-pod-ending-duration.md) | 每个 Pod endingSeconds 独立；旧字段回退；stationRules 仅展示 |
| [显式视频行布局](REQ-20260624-explicit-three-screen-video-rows.md) | 最多五行，一行一个或两个；删除后不能自动补行 |
| [横屏训练时长](REQ-20260702-tv-horizontal-formal-training-time.md) | 正式训练时长口径及指定测试场馆显示规则 |
| [TV 诊断日志](REQ-20260826-tv-diagnostic-log-upload.md) | 六类错误、脱敏、文件补传、服务端保留十天 |
| [TV 视觉升级](REQ-20260902-tv-visual-system-refresh.md) | 页面和动态布局对照，不采用早期设计稿替代实际基线 |
| [443 传输](REQ-20260903-production-443-only-transport.md) | 生产 HTTPS/WSS，禁止明文和跳过证书验证 |
| [代码地图](../CODEMAP.md) | 现有职责与模块入口 |

文档中部分需求仍为 Ready for QA，不能据此宣称现有功能已全部验收。开工时固定原生项目 commit SHA、APK SHA256、版本号、设备配置及页面截图；遇到代码、文档和现场行为冲突，单独记录差异并确认，不静默复制缺陷，也不扩大本次修复范围。

## 2. 功能划分与页面归属

| 功能 / 页面 | Flutter 职责 | Android 原生职责 |
| --- | --- | --- |
| 启动、未绑定、二维码、选择屏幕 | 页面、遥控器焦点、绑定状态展示 | 设备身份、二维码绑定数据、配对通信及持久化 |
| 竖屏和横屏课表 | 列表、日期和课程信息展示、选择意图 | 课表获取、解析、缓存与权限上下文 |
| 课程计划 | 静态课程内容、分组说明 | 提供详情；需要视频演示时打开原生预览 |
| 设置 | 表单、确认框、连接及缓存状态展示 | 配置校验、持久化、重新绑定和系统操作 |
| 资源同步 / 更新提示 | 进度、失败提示、重试入口 | 下载、校验、空间检测、更新包验证和安装 |
| 课程预览、热身、正式训练、冷身 | 不绘制播放区域 | 整个页面，包括视频、标题、计时、进度、覆盖层 |
| 暂停、补水、换站、换区、结束页 | 第一阶段不接管 | 与训练时间线一起处理和绘制 |
| 横屏训练信息页 | 不复制计时逻辑 | 复用原生时间线、进度条及显示规则 |
| MQTT、心跳、current session | 只显示快照 | 唯一连接、统一请求、校时、状态收敛 |
| 网络请求、课程解析、媒体缓存 | 不另建 Dio/HTTP 业务客户端 | 复用请求封装、解析和文件管理 |
| 日志 | 捕获 Dart/桥接错误交给原生 | 原生错误捕获、脱敏、限额、文件队列、上传 |
| 开机、保活、音效、安装、全屏 | 展示必要提示 | Android 能力和生命周期适配 |

页面枚举须覆盖现有 `SELECTOR / VERTICAL_SCHEDULE / HORIZONTAL_SCHEDULE / PLAYBACK / SETTINGS / UPDATE / COURSE_PLAN / FINISH`，还须逐一覆盖每个页面的空、加载、成功、失败、断网、长文本等状态。

### 2.1 播放页面边界

- 使用同一应用、同一进程内的独立 `NativePlaybackActivity`，不是启动旧应用。
- 视频、倒计时、进度条、动作名、音效和状态遮罩均在原生页面内部完成。
- 第一阶段不采用每个格子一个 `AndroidView`，不把多路播放器嵌入 Flutter 列表。
- 不通过桥接传 Bitmap、视频帧、MP4 字节或高频逐帧进度。
- Flutter 页面退到后台时停止非必要动画和页面定时任务，但不能关闭原生 MQTT、下载和 session 核心。
- Activity 只拥有渲染资源，不拥有权威课程状态；页面重建后从内核恢复，不能重新开始课程。
- “返回键”是导航意图，不能被默认翻译成向全场馆发送 terminate；沿用基线规则，返回、退出与教练结束课程分别测试。

## 3. 架构与开发原则

### 3.1 架构决策

采用 feature-first 目录，Flutter 为轻量 MVVM，原生内核为单向状态流（Intent -> Reducer -> Effect -> State），基础设施通过接口注入。不是每个类都强制套五层，而是把可变外部依赖和纯业务决策分开。

```text
Flutter Page -> Feature ViewModel -> TvGateway
                                      |
                            Pigeon 类型安全桥接
                                      |
                           NativeBridgeAdapter
                                      |
                           TvRuntime / Dispatcher
                          /           |           \
                   Session业务     Sync业务      Timeline业务
                          \           |           /
                      Ports -> HTTP / MQTT / File / Clock
                                      |
                             PlaybackCoordinator
                                      |
                       NativePlaybackActivity / VideoView
```

- Flutter 使用不可变展示状态，ViewModel 通过 SDK 的 Listenable/ChangeNotifier 发布小范围状态变更；先不同时引入 Bloc、Riverpod、GetX 等多套状态管理。
- ViewModel 可以保存选中项、焦点、筛选条件和 loading，但不能保存另一套“真实课程正在播放”的业务状态。
- 原生进程内只有一个 `TvRuntime`；不因为新开 Activity、重连桥接或旋转屏幕再启动一个实例。
- 核心状态变更串行处理，HTTP、文件校验、下载在有界后台执行器运行，View 操作回主线程。
- 新桥接及 Android 适配层优先 Kotlin；迁入的 Java 业务先保留，不为了统一语言同时重写。
- 分发器不能承担全部业务。session、同步、时间线、设备、诊断各自有清晰接口和测试。

### 3.2 强制开发原则

1. 单一状态所有权: current session 为服务端权威；原生负责本地应用；Flutter 只投影。
2. 按业务归属命名: 禁止 `chunk001`、业务代码 `.txt`、不断增长的 `Manager/Utils` 杂物类；新增方法说明业务职责，关联稳定 Feature ID。
3. 不复制规则: Dart 不重算训练时长、SWITCH 轮转、屏幕映射或缓存有效性。
4. 不复制通信: Flutter 不建立第二条 MQTT、心跳或同接口自动重试链。
5. 请求边界统一: header、认证、URL 解析、兼容字段和网络错误分类只在原生请求适配层处理。
6. 并发可解释: 每个异步请求有上下文和取消/过期策略；不得依靠固定延时猜测页面或下载已完成。
7. 生命周期可恢复: 进程死亡后重新校时、拉 current；不重放上次持久化的 start/preview 命令。
8. 不增加隐藏播放负载: 只绑定当前需要的原生播放器；被替换的媒体及时释放；同一资源不重复 prepare。
9. UI 不做同步 I/O: 文件扫描、checksum、JSON 大对象解析和日志上传不得阻塞主线程。
10. API 的 transport DTO、业务模型和 Flutter 展示 DTO 分开，不能把完整课程或 Token 随快照广播。
11. 依赖显式注入: 时钟、HTTP、MQTT、文件、播放器可替换为 fake；禁止在业务方法里偷偷创建单例客户端。
12. 国际化与资源集中: 中英俄文案走资源；视频中的文字和用户课程名不是翻译对象；禁止屏幕类散落颜色和尺寸常量。
13. 注释解释约束: 公共接口说明线程、所有权、输入输出、异常与幂等性；复杂方法说明原因，不逐行翻译语句。
14. 所有 Feature 和每个 bug 必须先写可失败的用例、Mock 和明确 expected，再实现；测试不得只 mock 被测方法的返回值，已存在实现先以 characterization test 锁住正确行为。
15. 不通过关闭校验、吞异常、无限重试、硬编码生产账号来实现“能运行”。

### 3.3 应用与后台生命周期

`TvRuntime` 使用 application context，不持有销毁的 Activity。播放协调器通过可撤销的宿主连接展示原生页面，Flutter 和原生的附着/脱离不会改变服务端 session。

保活和后台拉起不能仅靠“application 单例一直在”。迁入现有 Service/Receiver 策略后，按目标 Android 版本、设备 kiosk/device-owner 能力和权限逐项验证。前台服务启动、后台 Activity 拉起、开机恢复及静默安装都有系统约束，不能假定所有盒子都允许。没有权限时必须明确提示并走受支持的路径，不能循环拉起。

### 3.4 强制 define 与协议治理

新仓库使用 `contracts/tv_define.yaml` 作为协议/业务常量的唯一人工维护入口，内部按 MQTT、HTTP、状态、时间、缓存、设备、诊断、更新分组，生成 Dart/Kotlin/Java 的带类型常量或枚举。各语言禁止再手写第二份同义定义。不是创建一个包含所有逻辑的巨大 Define 类；define 只声明值与语义，计算和校验仍在对应 Feature。

每项必须包含稳定 defineId、符号名、类型、wire value 或默认值、单位、业务含义、来源、使用方、兼容约束、是否敏感以及 Feature/Test ID。变更时必须说明影响，不得把 `800` 换成一个没有含义的 `VALUE_800` 就算完成。

生产端 topic 必须经 TopicBuilder 生成；状态经 codec 转为类型化枚举；HTTP URL 经 Retrofit/OkHttp 构造；禁止业务层拼接协议字符串。未知类型/状态不能默认映射成 START/RUNNING，缺字段和未知值的行为先写测试。

环境地址和凭据是运行/构建配置，不是公共常量值。define 只声明配置键和验证规则，实际 secret 不入仓库。UI 文案由 l10n 管理、视觉 token 由 design 管理，不把翻译全文和密钥塞进 define；这些受管理资源也不能在业务代码里硬写。

禁止的是有协议/业务含义的魔法值，而不是要求把所有数组下标、数学运算中的 0/1 都命名。第三方库已有的标准状态/错误常量优先直接引用，不重建一份。协议 fixture 为独立校验 oracle 可以保留原始 wire 字面量，但必须位于审阅过的 fixture/契约测试目录，不从生产 define 动态生成 expected，避免两边一起改错仍通过。

静态门禁检查业务代码中的 topic 前缀、路由、JSON key、状态字面量和策略数字；只允许生成文件、fixture、资源及批准的适配边界。门禁要有自己的违规/合法样本测试，不能仅靠全文 grep 宣称彻底防止硬编码。新增例外必须登记用途、位置和审核理由。

术语说明: 当前既定桥接是 Pigeon，不是 Protobuf。本文先把用户提出的协议归纳需求落实为统一 define，HTTP/MQTT 仍兼容现有 JSON。若“Protobuf 这一版”确实指要求改成 `.proto`/二进制传输，需要另外确认范围、服务端兼容和发布顺序；不能默认为本轮已批准线上协议切换。

## 4. 初始目录规划与当前工程位置

当前工程为公开单仓 `apps/infini-tv-flutter`；不另建仓库，不复制原独立仓库的 Git 历史或私有配置。旧原生项目仅作显式只读行为基线，不能成为新应用运行所需的软链接、submodule 或隐式构建输入。

下面目录树保留初始 Java/native 方案的历史设计，不是当前文件清单；实际 Dart 包、Pigeon 和平台模块见应用 CODEMAP。

```text
infini-tv-flutter/
  README.md
  pubspec.yaml
  pubspec.lock
  contracts/
    tv_define.yaml             # 唯一人工维护的协议/业务常量定义
    tv_define.schema.json      # 类型、单位、来源、Feature/Test 引用校验
    generated/                 # 生成常量/枚举及协议文档，不手改
  lib/
    app/                      # 启动、依赖装配、导航、应用级展示恢复
    design/                   # 字体、颜色、尺寸、焦点、基础视觉组件
    l10n/                     # 中英俄 ARB 与生成资源
    features/
      pairing/                # 每个功能只包含该功能页面和展示逻辑
        presentation/
        application/
      screen_selection/
      schedule/
      course_plan/
      settings/
      sync_status/
      app_update/
    core/                     # 只放确实跨功能的展示错误/订阅工具
  packages/infini_tv_bridge/
    pubspec.yaml
    pigeons/tv_api.dart        # 唯一桥接协议定义
    lib/src/generated/        # 生成，不手改
    lib/src/tv_gateway.dart    # Flutter 可替换接口与适配
    android/src/main/kotlin/   # 插件、生成代码、桥接适配
    test/                     # DTO/映射/异常和订阅契约测试
  android/
    app/                      # 宿主 Activity、Manifest、装配、构建配置
    tv-core/
      src/main/java/.../
        runtime/              # Dispatcher、快照、Effect 调度
        session/              # current、迟到响应、终止、应用策略
        timing/               # 服务端校时、单调时钟
        schedule/             # 课表、课程解析、屏幕映射
        sync/                 # checksum、媒体计划、缓存和下载
        timeline/             # 正式组、SWITCH、补水、总时长
        device/               # 身份、配对、绑定配置
        diagnostics/          # 错误模型、脱敏、文件 outbox
        update/               # 更新资格、包校验、安装决策
        infrastructure/       # HTTP/MQTT/File/Android 系统适配
      src/test/               # 与业务目录对应的 JVM 测试
    tv-playback/
      src/main/java/.../
        host/                 # 原生播放 Activity 与生命周期
        coordinator/          # 将 runtime 状态应用到播放视图
        player/               # VideoView 适配和播放错误入口
        vertical/             # 竖屏训练卡、热身冷身瀑布流
        horizontal/           # 横屏信息、进度和环形计时
      src/main/res/           # 原生播放视觉与国际化资源
      src/test/               # 非 UI 的播放器策略/协调器测试
      src/androidTest/        # 真实 View、Activity、播放器测试
  test/                       # Dart 非 UI 业务单测，与 lib 功能对应
  integration_test/           # Flutter 导航及桥接真机烟测
  test_support/
    fixtures/                 # 匿名 JSON/诊断/协议样本及预期结果
      cases/                  # 按稳定 Test ID 存 input/mock/expected
    media/                    # 有授权的小视频与 manifest，不放生产素材
  scripts/                    # bootstrap、verify、报告、打包环境检查
  .githooks/pre-commit
  .github/workflows/          # 持续集成，补强可被本地跳过的 hook
  docs/
    requirements/
    architecture/
    migration/source-manifest.md
    CODEMAP.md
    TESTCASES.md
    FEATURES.md               # Feature ID、入口、行为、测试与完成度
    TDD_LEDGER.md             # Red/Green/Refactor 与证据记录
    tests/legacy-test-map.md   # 现有每个 @Test 到新用例的映射
    VISUAL_BASELINE.md
    PERFORMANCE_BASELINE.md
  outputs/                    # 本地报告产物，gitignore
```

目录依赖规则:

- Flutter feature 依赖 `TvGateway`，不能 import 原生生成协议来绕过统一适配，更不能直接操作文件缓存。
- `tv-core` 不依赖 Flutter、Activity、VideoView 或 `tv-playback`；通过 ports 触发播放和系统操作。
- `tv-playback` 依赖 `tv-core` 的模型/契约，不调用 HTTP 或 MQTT。
- bridge 依赖 core 的公开 facade；app 负责装配 core、playback 和 bridge，避免 core/playback 相互依赖。
- `design` 不知道 session 和下载；`core` 不能成为业务垃圾箱。仅一个功能使用的类放回该功能。
- Android 模块包含不同职责的代码时，以 package 定义业务覆盖率范围；禁止把所有东西塞进 Activity 再整体排除测试。

### 4.1 现有实现迁移映射

| 当前新版入口 | 新项目归属 | 迁移方式 |
| --- | --- | --- |
| `MainActivitySessionInfrastructureController`、`MainActivityRemotePlaybackController` | `tv-core/session`、`timing` | 在新仓库抽离 Activity、注入时钟与传输，保留行为并补竞态测试 |
| `repository/ApiClient`、HTTP transport、`ServerConfig` | `tv-core/infrastructure/http` | 保留错误/兼容边界，环境显式注入 |
| `mqtt/*` | `tv-core/infrastructure/mqtt` 与 session 输入适配 | 一条连接，避免两套自动重连 |
| 课程解析器、`model/*`、`EffectivePodScreen` | `schedule`、`timeline` | 迁移现有测试，增加契约 fixtures |
| `TimelinePlanner`、`SwitchPodSequence`、`TrainingProgressCalculator` | `timeline` | 与基线逐步骤对照，Dart 不重写 |
| `TvScriptRepositoryMediaCache`、下载与本地路径策略 | `sync` | 校验、复用、取消与最终错误集中 |
| `MainActivityTrainingCardRendererController`、瀑布流及进度组件 | `tv-playback` | 复用布局/资源，去除宿主业务依赖 |
| `diagnostics/*` | `diagnostics` 与桥接错误入口 | 现有六类不变，Flutter 来源放兼容上下文 |
| `BootCompletedReceiver`、`KeepAliveService`、安装控制器 | `app` 系统入口与 core ports | 权限/生命周期策略单独验收 |

不能直接把当前 `MainActivity*Controller` 继承链换个目录即宣称完成拆分。方法必须归属到具体业务，Activity 最终只保留绑定视图、生命周期和操作转发。

## 5. 桥接协议、状态与竞态处理

### 5.1 拟定桥接接口

以下为协议草案，不是可直接复制运行的 Pigeon 源码。

```text
TvHostApi:
  getSnapshot() -> RuntimeSnapshot
  attachClient(clientInstanceId) -> RuntimeSnapshot
  detachClient(clientInstanceId)
  selectScreen(screenNumber) -> CommandResult
  requestScheduleRefresh() -> CommandResult
  getCoursePlan(scheduleId) -> CoursePlanDto
  requestOpenPlayback(scheduleId, requestedMode) -> CommandResult
  requestLeavePlayback() -> CommandResult
  updateSettings(SettingsChange) -> CommandResult
  retrySync() -> CommandResult
  requestInstallVerifiedUpdate(packageId) -> CommandResult
  reportDartError(SanitizedError) -> CommandResult

TvFlutterApi:
  onRuntimeChanged(RuntimeSnapshot)
  onOperationFinished(OperationResult)
```

- `requestOpenPlayback` 是操作意图，不能凭 scheduleId 和 PREVIEW 字符串绕过 current session 校验。沿用基线合法入口；如基线存在独立本地演示，其权限和状态必须单独建模，不混入远程课程状态。
- `CommandResult` 区分“已受理”“实际完成”“拒绝”“失败”；桥接 Future 返回不代表所有视频已经可播放。
- 状态 DTO 返回必要的课程摘要、同步状态、连接状态、屏幕号和错误；课程详情按需读取，不每次广播完整脚本。
- 不向 Flutter 暴露认证 Token、账户密钥、无必要的本地绝对路径或整份 HTTP header。
- 明确每个方法的超时和是否可取消；超时后不能盲目重发安装、重新绑定等有副作用的命令。
- 所有消息生成器版本固定，Dart 与 Kotlin/Java 生成物来自同一次生成；CI 校验无未提交生成差异。

### 5.2 快照顺序与重连

桥接使用本地 `runtimeInstanceId + revision` 标识快照顺序。这是进程内 UI 同步元数据，不写 DB，不加入服务器 session，不引入新的 MQTT commandId。

同一实例内忽略旧 revision；新实例通过重新 attach 建立上下文。页面先注册回调再获取快照，两个通道即使先后到达也只能应用较新快照。旧客户端 detach 不能移除新客户端的回调。回调是状态提示，重连必须获取完整快照，不能假设回调从未丢失。

下载进度建议最多每秒 2 次，最终成功/失败立即通知；连接、session、页面状态变化立即通知。训练逐帧状态只在原生内部更新。桥接列表长度和 payload 大小需在初始契约中设上限，避免把全量媒体列表反复传给 Flutter。

### 5.3 会话、资源与时间伪代码

```pseudo
on MqttHint or HeartbeatOutdated:
  requestCurrentCoalesced(reason)

on CurrentResponse(response, requestContext):
  if binding/package/requestContext is stale: discard
  updateServerClockFromValidatedSample(response, monotonicRequestTimes)
  applyExistingSessionOrderingAndTerminalGuards(response)
  if current is terminal or empty:
    cancelPendingPlayback()
    playback.stopOrFinishAccordingToBaseline()
  else if requiredResourcesNotReady:
    markNeedsReconcileAfterSync()   // 不是保存旧 start 命令稍后执行
  else:
    playback.applyLatestSession(current, calibratedClock)

on SyncCompleted:
  requestCurrentCoalesced("sync_complete")

on FlutterHostAttached:
  return latestPresentationSnapshot()  // 不重连 MQTT，不重新下载

on ProcessRestart:
  restoreBindingAndValidatedCache()
  establishNewMonotonicClockBase()
  requestCurrentCoalesced("process_restore")
```

保留原有 request 合并、错误退避、终止优先和同 session 本地状态校验，不能只判断服务端 state 字符串相同就忽略。桥接返回、播放器准备回调、下载完成回调都要验证其所属 session/媒体绑定代次，旧回调不得覆盖新状态。

时间使用现有服务端时间采样与 RTT 修正，以 `elapsedRealtime` 推进。用户修改系统时间不能让课程跳进度；进程或设备重启后不能复用旧的单调时钟基点。

## 6. 播放、资源与视觉约束

### 6.1 播放与缓存

- 保留当前原生 VideoView 播放路径；实际 codec 和硬件加速能力要记录，不能将 VideoView 等同于硬解保证。
- 屏幕 1/3/5 只下载分配给自身的必要视频；2/4 仅同步元数据，包括 fallback 入口。
- 对远程 URL、缺失、不可读、空文件拒绝播放，显示既有占位并分类记录错误；不得自动退回网络播放。
- 既有缓存按现行媒体身份、size/checksum 复用；同资源的并发请求合并，损坏和版本变化才重新获取。
- 下载临时文件与可播放文件分开，完成校验后原子替换；正在使用的文件不能被清理任务直接删除。
- 下载或缓存完成不自动开始旧课程，必须重新确认 current。
- 所有可见视频按课程显示，不以隐藏某几路的方式制造“性能通过”；不要引入原项目没有的转码或清晰度降级。
- start/preview 切换不能重复下载已有媒体，退出页面必须释放 Surface/播放器，音效也不能残留。

### 6.2 布局和视觉基线

1. 固定原生基线 APK，并建立 `VISUAL_BASELINE.md`: 页面 ID、场景、分辨率、density、字体倍率、语言、基线截图与审核人。
2. 按设备实际输出覆盖横屏/竖屏、1080p 和现场存在的其他分辨率，不能只验收模拟器窗口。
3. 覆盖 1 至 5 行、每行 1/2 视频、混排行、长动作名、缺失视频；内容不能重叠、裁掉关键信息或自动补回删除的行。
4. Flutter 不直接套默认 Material 外观；明确字体资产、字重、间距、圆角、颜色、焦点与过渡行为。原生和 Flutter 的视觉值通过有版本的对照清单保持一致。
5. 文案与布局按中文、英文、俄文校验。每个功能新增文案必须同时补资源，不依赖占位中文兜底发布。
6. 动态视频区域不进行盲目整屏像素比较；静态区域做截图差异图，视频区域单独检查比例、裁剪、边框、位置和实际帧推进。
7. 抗锯齿差异可人工审阅；重要元素错位、缺失、遮挡和焦点不可达不能以截图阈值掩盖。

## 7. 环境、安全与影响边界

| 项目 | 第一阶段影响 | 后续注意 |
| --- | --- | --- |
| 新 `infini-tv-flutter` | 新建代码、文档、测试和 APK | 唯一实施仓库 |
| 现有 `apps/tv-android` | 只读对照，不改文件、不改构建 | 保持原发布线和签名 |
| Server / MQTT gateway | 复用现有协议，不改业务 | 新 APK 独立更新渠道若不支持，再单独提需求 |
| Course / Coach / Admin | 不改页面与课程逻辑 | 测试绑定使用既有授权流程 |
| Ops | 复用诊断上传协议和现有分类 | 新来源字段须先验证兼容，不能偷偷扩枚举 |
| DB / 生产媒体 | 不做 schema、回填、课程迁移、重编码 | 测试设备绑定仍是数据写入，必须使用测试场馆 |
| 下载站 / APK 登记 | 第一阶段不发布 | 不将新 APK 登记为现有原生应用的默认更新 |

### 7.1 身份和更新隔离

- 拟定 applicationId: `com.infini.tv.flutter`，开工前核对唯一性；包名、签名、版本号不复用旧应用身份。
- 身份来自新应用自身存储，不能仅依赖硬件 ID 推断隔离；deviceId 和 MQTT clientId 必须检查不会与旧版冲突。
- 独立 applicationId 仅隔离本地数据，不隔离场馆 topic。测试只绑定授权测试场馆；同一物理盒子切换测试版本前 force-stop 另一版本并处理自启，避免同时接收现场指令。
- 不复制旧应用 Token、配对状态、私有缓存，不使用 sharedUserId 或放宽文件权限。
- 更新入口保留页面，但第一阶段不得调用旧版升级结果直接安装。无法识别应用渠道时显示不可用，不能猜测。
- 正式更新必须校验 packageName、版本、签名和校验摘要；静默安装权限不足时走系统安装确认，不宣称所有盒子支持。

### 7.2 环境与仓库安全

- 生产 API/MQTT 地址通过一份构建环境配置提供给原生，Flutter 只显示脱敏后的环境标识；不在本文固化可能过期的域名或 IP。
- test 默认指向本地 fake，不因缺失变量自动回落生产；生产必须显式选择，HTTPS/WSS 与证书校验强制开启。
- Secret、签名私钥、访问凭据、生产日志和真实账号 fixture 不进入 GitHub；依赖锁文件、协议、测试和脱敏文档进入仓库。
- 仓库迁移来源写入 `source-manifest.md`: 文件来源、commit SHA、许可证、迁入方式、相关测试和后续修复跟踪项。
- 复用代码后的修复必须评估是否也影响旧项目，但不能自动回写旧仓库；两条发布线独立审核。

## 8. 技术栈与依赖管理

| 层 | 选择 | 原则 |
| --- | --- | --- |
| Flutter UI | Flutter SDK、Dart、SDK 状态通知、gen_l10n | 固定经设备验证的 stable 版本；不追逐未经验证的新渲染特性 |
| 桥接 | Pigeon + 本地 plugin package | Pub 管理，锁定生成器；生成代码不手改 |
| Android | 现有 Java 核心 + Kotlin 新适配层、Android View | Gradle wrapper 和依赖版本固定，不整体改 Compose |
| HTTP / MQTT | OkHttp + Retrofit 类型化 API，迁入 MQTT SDK 封装 | 共用 OkHttp；旧解析在兼容 adapter 保留；不在 Flutter 重建第二套 SDK |
| Dart 业务测试 | flutter_test，显式 fake | 不渲染 UI 也可测试 ViewModel/状态映射 |
| 原生业务测试 | JUnit、JaCoCo；MockWebServer 用于 HTTP 边界 | 纯业务注入时钟/文件/播放器；必要 Android 适配再引入 Robolectric |
| 跨端集成 | Flutter integration_test + Android instrumentation/UI Automator | Flutter 测试不能替代原生 Activity 和 Surface 验证 |
| 报告 | Dart LCOV HTML、JaCoCo HTML、JUnit XML、统一 HTML 索引 | 功能结果与覆盖率分开；Allure 仅在适配验证后作为聚合展示 |

版本在建项时以兼容矩阵锁定并记录，不把“最新”作为版本号。Pub 处理 Dart/Pigeon，Gradle 处理 Android；不将手工下载的未知 AAR 当依赖管理方案。

### 8.1 HTTP 第三方库的边界

- OkHttp 负责连接池、TLS、取消、流式传输和统一 interceptor/EventListener；Retrofit 负责声明式 API 和参数绑定，不手写 HTTP/TLS/URL 编码。
- 新请求返回类型化 transport DTO；课程 JSON 的旧兼容解析先保留在 adapter，并用原始 response fixture 锁住行为，不能顺便更换字段默认语义。
- 媒体大文件使用 streaming response/body，禁止整段 MP4 读入字符串、byte array 或桥接消息。
- 请求头、认证和环境由统一工厂配置。诊断上传可有独立超时/无递归上报配置，但共享基础设施，不能各页面 new client。
- 重试必须由显式策略控制，逐项区分库内连接重试、业务重试与备用地址切换；用 MockWebServer 断言真实请求次数，防止层层重试相乘。安装/绑定等副作用请求不得盲目自动重发。
- Retrofit/OkHttp 在新仓库先做 contract test 再接入；旧安卓库和代码不升级，不影响现有发布线。

## 9. 测试设计与实现方法

### 9.0 Feature 驱动 TDD，先结果再过程

**顺序强制调整为: Feature 清单 -> Test ID -> input/mock/expected -> 原生基线验证 -> 新版 Red -> 最小实现 Green -> Refactor -> 同 ID 一对一及冒烟。** 前一版 41 条用例是起点，不是“全功能已经覆盖”的结论。

先建立 `FEATURES.md`，按页面、遥控器操作、API、MQTT 消息、系统回调、异常恢复和既有测试六类入口交叉核对。每个功能必须有稳定 Feature ID、前置条件、可观察结果、禁用副作用、来源文件、依赖 define、Test ID、对应冒烟及实现归属。已有人工验收找不到记录时记 `evidence-missing`，重新补采，不能口头视为已通过。

现有测试静态扫描为 17 个 `*Test.java`、72 个 `@Test`，逐方法清单见 [台账](REQ-20261119-tv-flutter-contract-feature-catalog.md)。本轮仅登记，没有重跑原生测试。新功能盘点不能只根据这 72 个方法推导，因为部分系统入口和页面尚无自动测试。

每个 Feature 的开发步骤:

1. **Specify**: 写输入、Mock response、预期 response/state/effect、请求次数、错误与边界。无 HTTP response 的功能写状态/播放/文件副作用，不强行造 response。
2. **Baseline**: 在隔离环境让原生基线跑相同 case，保存输入和实际输出。对已知错误单独建立 approved deviation，不把错误录成永久规范。
3. **Red**: 在新项目写测试，确认缺少目标行为时失败且失败原因正确；测试脚手架故障或缺 SDK 不算业务 Red。迁入已有可用实现的 characterization test 可以先绿，但须通过局部撤掉行为/受控变异证明测试能捕捉回归，不能伪造 Red 记录。
4. **Green**: 只实现使该 Feature 用例通过的必要逻辑；不能返回 mock 常量、绕过真实 adapter 或删除断言。
5. **Refactor**: 提取业务/define，保持用例全绿，再跑受影响跨 Feature 回归。
6. **Parity + Smoke**: 同一 Test ID 在原生和新版各跑一次，对比结果；对应 `SMOKE-<Test ID>` 在约定边界做轻量验证，不能仅跑伪 gateway 即称冒烟完成。
7. **Record**: TDD ledger 写 test ID、输入 fixture hash、Red/Green 证据、baseline/candidate commit、结果和审阅人。最终提交必须全绿，不要求往主分支提交失败代码。

ID 规则: 已发布到本文的 `SESSION-03` 等 41 个 ID 保持不变；新增回归用递增、不重排的 ID，既有方法用 `LEG-<测试类域>-NNN` 稳定登记。Feature 使用 `FEAT-TV-<业务名>`。一个功能可以有多条 case，但每条 case 必须有同 ID 的 baseline/candidate 结果和唯一 `SMOKE-<Test ID>` 对应项。纯策略可用组件集成冒烟，用户操作必须有设备冒烟，不能声称每个 helper 都是 UI E2E。

迁入时原生旧工程不打补丁: 在新仓库通过 fixture/公开边界适配器、基线 APK 和 source-manifest 对照；暂时无法建立某条基线适配时明确 blocked，不默认为一致。所有 ID 不复用、不删除，废弃保留原因和替代 ID。

一对一不是要求 Java 和 Dart 文件数量相同，而是同一输入、同一环境约束下的可观察行为相同。动态时间/随机 ID 只能经白名单规则归一化；状态、视频身份、步骤顺序、业务字段、错误码和副作用次数不允许忽略。所有已批准偏差要有独立回归和用户认可。

### 9.1 分层与执行位置

| 层 | 测什么 | 怎么执行 | 不证明什么 |
| --- | --- | --- | --- |
| Dart 单测 | ViewModel、DTO 映射、错误映射、订阅和导航意图 | `flutter test --coverage`，fake gateway | 不证明原生播放器正常 |
| JVM 单测 | session、时间、脚本、缓存策略、重试、诊断、播放决策 | JUnit + fake ports + JaCoCo | 不证明硬解/真实 Surface |
| 协议测试 | Pigeon DTO、空值、错误、迟到事件和生成一致性 | Dart/JVM 加真实桥接烟测 | 两端独立 mock 不代表桥接已打通 |
| 本地集成 | HTTP、MQTT 适配、文件队列与下载校验 | MockWebServer、隔离 broker、临时目录 | 不证明生产网络和设备权限 |
| 设备集成 | Flutter/原生页面往返、生命周期、真实播放与安装权限 | 测试盒子、instrumentation、UI Automator | 模拟器不能证明盒子性能 |
| 视觉 / 手工 E2E | 页面一致、焦点、横竖屏、多屏同步和坏流 | 截图差异、步骤、记录 | 不计为业务单元测试覆盖率 |
| 性能 / 耐久 | 六/八/十路、内存、codec、掉帧、温度、长播 | 真机 release/profile 基线对比 | UI FPS 不等于视频输出 FPS |

UI 组件不做全面单测；测试重点是其展示状态和背后的业务决策。不得为了好看的 JaCoCo 数字把写在 Activity 里的业务也排除，必须先迁到可测业务模块。

### 9.2 Fake 与 fixture 规范

- `FakeMonotonicClock`: 手动推进，不调用 sleep；可单独模拟系统 wall clock 跳变、进程重启和 RTT。
- `FakeSessionApi`: 用可控 Deferred/Future 指定每次响应完成顺序，可让旧 RUNNING 晚于 TERMINATED 返回。
- `FakeMqttPort`: 注入重复、丢失、乱序、断线事件，统计连接、订阅、重连次数。
- `FakeMediaCache`: 表达 present/verified/missing/corrupt/in-use；真实文件边界另用临时目录测试。
- `FakePlayerPort`: 记录 bind/start/seek/stop/release，主动触发 onPrepared/onError 和旧绑定回调。
- `FakeBridgeGateway`: Dart 端注入快照、断线、重连和命令结果，不启动播放器。
- fixture 使用明确的匿名 ID，不复制生产 DB；每个样本含 schema、测试用途和预期输出。
- 时间线 fixture 必须写出手算的步骤与时长，不用被测实现自己生成 expected。
- 小媒体文件来自自制或有授权资源，含文件 hash、分辨率、帧率、编码说明。坏文件测试可以使用字节样本，但真实播放测试必须使用有效视频。
- 同一个 fixture 驱动原生和新项目对照测试，不把“结果和旧代码一致”作为唯一标准，已知规则同时人工核对。

### 9.3 竞态测试示例

以下为测试设计伪代码，不是已经存在的可执行 API。

```pseudo
test("SESSION-03: 同步期间终止，迟到准备回调不得启动"):
  runtime = createRuntime(fakeClock, controlledApi, missingCache, fakePlayer)
  api.completeCurrent(PREVIEW(sessionA))
  assert player.startCalls == 0
  api.completeCurrent(TERMINATED(sessionA))
  cache.completeDownloads()
  api.completeLatestCurrent(TERMINATED(sessionA))
  player.emitPreparedForOldBinding(sessionA)
  assert runtime.pendingPlayback == null
  assert player.startCalls == 0
  assert runtime.surface == SCHEDULE

test("BRIDGE-02: 回调先到，较旧初始快照后到"):
  gateway.beginAttach()
  gateway.emit(snapshot(instanceX, revision=8, surface=SCHEDULE))
  gateway.completeAttach(snapshot(instanceX, revision=7, surface=PLAYBACK))
  assert viewModel.surface == SCHEDULE
  assert viewModel.revision == 8
```

重要业务测试同时断言“正确事情发生”和“错误副作用没发生”，例如没有第二次下载、没有多建 MQTT client、没有终止后 start，而不只检查一个布尔结果。

### 9.4 核心用例矩阵

P0 阻断发布；P1 必须在完整验收完成，未执行不能计为通过。实现后在 `TESTCASES.md` 为每个 ID 关联测试文件、方法、报告和人工证据。

| ID / 优先级 | Given / When | Then / 关键断言 | 层 |
| --- | --- | --- | --- |
| SESSION-01 P0 | 已校验资源；current RUNNING 已开始 30 秒 | 追到对应步骤；不是从零开始；相同状态再次拉取不重复 prepare | JVM + 设备 |
| SESSION-02 P0 | 缺资源时收到预览；下载后 current 仍为 PREVIEW | 下载前不播放；完成后重查 current，再进入一次预览 | JVM |
| SESSION-03 P0 | 同步中终止；旧 prepare/下载回调迟到 | 清 pending；不再次 start；停留正确非播放界面 | JVM + 设备 |
| SESSION-04 P0 | 旧 RUNNING 请求晚于新的终止响应返回 | 旧响应不覆盖新状态、不重新进播放页 | JVM |
| SESSION-05 P0 | 丢 MQTT；心跳报告 sessionOutdated | 通过同一 current 路径收敛；无第二套应用逻辑 | JVM + 本地集成 |
| SESSION-06 P0 | 服务端仍 PREVIEW，本地已退出；再次收到提示 | 按基线重新核对本地状态；不能因字符串相同永久不响应 | JVM + 设备 |
| SESSION-07 P0 | 同一提示短时重复；API 暂时失败 | 请求合并、有界退避；恢复后可收敛；无请求风暴 | JVM + HTTP |
| SESSION-08 P0 | 切换绑定/课程包后旧请求返回 | 旧场馆/旧包数据丢弃；旧资源不触发播放 | JVM |
| SESSION-09 P0 | current 为 null/ENDED/TERMINATED | 按各自基线处理；无旧 start 补执行 | JVM |
| TIME-01 P0 | 1/3/5 屏 wall clock 不同，服务端采样一致 | 相同单调时间推进得到一致训练位置 | JVM + 多设备 |
| TIME-02 P0 | 播放中修改系统时间 | 课程进度不跳；倒计时不突然加减 | JVM + 设备 |
| TIME-03 P0 | 进程重启，旧 monotonic 基点失效 | 新采样后恢复；不直接重用上次时差基点 | JVM + 设备 |
| TIME-04 P0 | 暂停/恢复和训练边界时刻 | 不错误累计暂停时间；边界步骤无漏播/重播，含 0/1 秒与超长值 | JVM |
| COURSE-01 P0 | 逻辑屏幕 1/2/3，物理 1/3/5 | 每台只取正确动作；2/4 不下载 MP4 | JVM + HTTP |
| COURSE-02 P0 | 五行双视频删除末两行，保存再读取 | 保留三行；不补第四/第五行；混排行顺序正确 | JVM + 视觉 |
| COURSE-03 P0 | SWITCH 两轮、两对 AB | work -> switch -> work -> move station -> work -> switch -> work -> move zone；时长与人工 fixture 一致 | JVM |
| COURSE-04 P0 | 不同 Pod endingSeconds，旧课程缺字段 | 分别使用独立值；缺失才回退；不互相覆盖 | JVM |
| COURSE-05 P0 | 只改 stationRules 展示值 | 播放步骤和总时长不变；展示变化正确 | JVM |
| COURSE-06 P0 | 非 SWITCH 课程以及 warmup/cooldown | 时间线与基线一致；正式总时长排除规定的非正式段 | JVM |
| COURSE-07 P1 | 测试场馆与普通场馆 | 正式训练 debug 时间仅在既有允许场馆显示 | JVM + 视觉 |
| CACHE-01 P0 | 已有有效本地缓存，重复 start/preview | 对应 MP4 HTTP 请求增量为零 | JVM + HTTP |
| CACHE-02 P0 | URL、空、缺失、不可读本地文件 | 不调用远程播放；占位和分类错误；无无限重试 | JVM + 设备 |
| CACHE-03 P0 | 两个入口请求同一媒体 | 只执行一个下载；消费者取消不误杀仍需下载的任务 | JVM |
| CACHE-04 P0 | 媒体 checksum/size 改变或损坏 | 重新获取并校验后替换；半成品不可播放 | 临时文件集成 |
| CACHE-05 P0 | 429/5xx/断网/磁盘满/取消 | 有界退避；空间错误不无休止重试；临时文件清理；可恢复 | JVM + HTTP/文件 |
| CACHE-06 P0 | 播放文件清理与切课程并发 | 在用文件不被提前删除；旧下载不应用于新课程 | JVM + 设备 |
| PLAYER-01 P0 | 相同文件重复应用；换为不同文件 | 相同不重复 prepare；换资源后释放旧绑定；有效实例数正确 | JVM + 设备 |
| PLAYER-02 P0 | 退出/终止后 onPrepared 或 onError 迟到 | 不恢复旧视频；Surface、音效和播放器释放 | JVM + 设备 |
| BRIDGE-01 P0 | 可空字段、枚举、中文俄文、64 位时间值及错误 | 两端一致；未知/无效输入明确失败，不误转成 start | 协议 + 真桥接 |
| BRIDGE-02 P0 | 回调与 attach 快照乱序 | revision 不倒退；重连得到完整最新状态 | Dart + 真桥接 |
| BRIDGE-03 P0 | Flutter 重建、旧客户端迟到 detach | 不重建 MQTT/下载；新订阅不被误删；无重复 listener | Dart/JVM + 设备 |
| BRIDGE-04 P1 | 命令超时、原生拒绝、插件未连接 | loading 可退出；错误可辨识；不自动重复危险操作 | Dart |
| LIFE-01 P0 | 课表到播放再返回 50 次 | 单一 runtime/client；焦点恢复；无重复 Activity 堆叠和持续资源增长 | 设备 |
| LIFE-02 P0 | 进程死亡后重新进入；断网再联网 | 重新获取 current；不回放持久化旧命令；缓存复用 | 设备 |
| LIFE-03 P1 | 开机、自启受限、后台拉起受限 | 支持则恢复；不支持则明确提示/记录，不死循环 | 真机手工 |
| LOG-01 P0 | HTTP、下载、播放、MQTT、Dart/Java crash | code/type/message/time/context 完整；敏感数据不落盘 | JVM/Dart + 集成 |
| LOG-02 P0 | 日志上传本身失败、断网、队列满 | 不递归上报；有界占用；重启补传；不阻塞课程 | JVM + 文件/HTTP |
| UPDATE-01 P0 | 返回旧原生包或错误签名/错误摘要 APK | 拒绝安装，不覆盖当前或旧版；失败提示明确 | JVM + 设备 |
| ID-01 P0 | 同盒子安装两版，测试环境绑定新版本 | 数据与 clientId 独立；旧版停止；没有真实场馆串控 | 设备手工 |
| UI-01 P1 | 所有页面和语言、长文本、横竖屏 | 对照截图与焦点路径无遗漏、遮挡或不可达 | 视觉/手工 |
| PERF-01 P0 | 同盒子、同素材，六/八/十路长播 | 满足第 10 节基线门禁，所有可见视频实际推进 | 真机性能 |

### 9.5 手工 E2E 操作卡

所有控制测试在独立测试场馆，不复用营业中的场馆 namespace。记录 APK hash、设备、测试时间、用例 ID、预期和实际，不只写“点过没问题”。

**E2E-A / 正常流程**: 安装新包并绑定测试场馆屏幕 1；下载完成；Coach 显示计划、预览、开始、暂停、恢复、结束。预期: 页面与基线一致、视频仅本地、暂停和总时长正确、结束后无残留声音，重复开始不重新下载 MP4。

**E2E-B / 慢屏终止**: 测试屏幕 1/3/5 中人为限制一台下载速度；预览后立即结束；解除限速。预期: 慢屏加载完也不进入旧预览，最终依据最新 current 收敛。

**E2E-C / 导航与重建**: 播放中按返回键、切换宿主、重建 Activity，再进入；重复 50 次。预期: 按基线导航语义，不向全场馆误发结束，不重新从零播放，不重复 MQTT 连接。

**E2E-D / 资源错误**: 在测试缓存中模拟丢失、损坏和磁盘不足。预期: 明确占位/错误，可恢复；不能转为远程串流或无限重试。

**E2E-E / 时间和断网**: 三台设备系统时间不同，开始课程；断网再恢复并查询 current。预期: 使用服务端校时，不因本机时间分叉；离线期间遵循基线，不凭空推断服务端已终止或开始。

**E2E-F / 更新和回滚**: 向测试入口提供不匹配包名的 APK，确认拒绝；停止新应用，启动原生旧应用并恢复测试绑定。预期: 两版数据不互删，旧版仍可正常运行，不要求降级覆盖安装。

## 10. 真机性能验证与门禁

### 10.1 对照实验

- 原生基线和新应用在同一盒子依次测试，不能在两个不同型号上各跑一次就宣称性能相同。
- 使用相同素材 hash、输出分辨率、density、视频路数、网络缓存状态、课程步骤和温度区间；先确认文件全部缓存。
- 覆盖单路、六路、八路、十路、混排行、热身冷身瀑布流、横屏信息页，以及快速动作素材。
- 每组预热后采样至少 5 分钟、重复 3 次；完整课程和至少 2 小时耐久另测。数字为拟定最低测试规模，不是已完成结果。
- Flutter 分析用 profile，最终性能验收用 release；不以 debug 结果判定，不默认开启录屏干扰负载。
- 采集每路实际解码器、可获得的解码/呈现指标、有效播放器数量、CPU/线程调度、PSS、频率/温度、请求量和资源释放情况。
- 老系统拿不到某项 GPU/掉帧计数必须写 unavailable，不记为零；可用受控帧序号视频和外部拍摄辅助观察，不能只看 Flutter FPS。

### 10.2 拟定发布标准

1. 零崩溃、零 ANR、零误播旧 session、零意外远程视频流；2/4 MP4 请求为零。
2. 所有可见视频持续推进，无单路冻结；不得暂停几路来换性能达标。
3. 可获得同口径掉帧率时，相对原生基线恶化不得超过 1 个百分点；播放延迟与 UI/渲染耗时 P95 不超过基线 10%。若基线本身不可接受，先记录并确认，不用差基线放行。
4. Flutter engine 可能增加内存，不能要求与纯原生完全相等；第一阶段在最低内存盒子确定明确的 PSS 预算和可用内存余量。完成 50 次切换和耐久后不应持续增长，预算未确认不能发布。
5. 新项目长播的 CPU/温度/降频不应出现与卡顿相关的明显退化。异常必须有 trace 和解释，不能只报平均 CPU。
6. 多屏同步误差不劣于基线，具体容差结合既有校时误差测量确认；新增 UI 层不得改变课程时间口径。

阈值确认后写入 `PERFORMANCE_BASELINE.md`。业务测试全绿不能替代此门禁；拿不到旧基线或目标盒子时，报告为 blocked/not-run，不写性能已通过。

## 11. 提交、覆盖率与报告规范

### 11.1 脚本入口约定

以下为初始脚本命名约定，不是当前实际命令清单。当前完整应用入口是 `node scripts/verify.mjs --layer=all`，从 `apps/infini-tv-flutter` 执行；本次文档任务不执行它，最新结果见 PUBLIC_IMPORT。

```text
scripts/bootstrap           # 安装锁定依赖、配置 hooksPath、检查 SDK
scripts/verify              # 完整无设备门禁；pre-commit 和 CI 同一入口
scripts/verify-device       # 明确选择测试设备，执行跨端/原生集成
scripts/report              # 汇总结果、覆盖率、未执行项和证据索引
scripts/build-apk           # 显式环境、包名、签名和更新渠道校验
```

`verify` 顺序: Feature/Test/Smoke 引用完整性 -> define schema/生成/禁止魔法值检查 -> 格式检查 -> Dart analyze -> Android 编译/lint -> Pigeon 重新生成并检查差异 -> 全量 Dart/JVM/契约测试 -> 覆盖率门禁 -> HTML 报告。首阶段项目规模允许时每次提交跑全量无设备测试，不以只测 staged 文件代替跨模块验证。

pre-commit 不自动 stage、不修改用户代码、不带 `--no-verify`；有 unstaged 的被测业务变更时要求先明确整理提交快照，避免测试内容与提交内容不同。CI 对准确 commit 重新执行，任何失败非零退出；本地 hook 可被跳过，因此远端 required checks 和分支保护需单独配置并验证权限。

真机测试不强制在每次本地 commit 自动操作盒子，但涉及 bridge、播放、时间线、生命周期和系统能力的 PR，以及所有发布，都必须提供对应设备测试结果。

### 11.2 覆盖率口径

| 范围 | 拟定门禁 | 排除项 |
| --- | --- | --- |
| 原生 session/timing/timeline/cache policy 等关键纯业务 | 行 >= 90%，分支 >= 85% | 仅生成类与无逻辑载体；具体清单受审阅 |
| 原生其余业务与请求/诊断策略 | 行 >= 85%，分支 >= 75% | View、Activity 绘制、Android 系统不可测 glue；业务不能藏进排除目录 |
| Dart ViewModel、快照/错误映射和 gateway 适配 | 行 >= 90% | widgets、theme、l10n 与 Pigeon 生成物 |
| 真桥接、设备与视觉 | 用例完成度，不以源码覆盖率替代 | 无设备时标记未执行 |

Dart 分支覆盖率仅在工具链确实支持且验证后报告，否则显示 N/A。JaCoCo 显式 include 业务包，不用全项目 UI 数量稀释业务指标；排除清单随报告输出。除了比例，还要保证全部计划内业务源文件都纳入，未执行文件不能从分母消失。变更不能降低已批准基线或通过新增排除掩盖缺口。

### 11.3 HTML 报告内容

```text
outputs/test-results/<timestamp>-<commit>/
  index.html                  # 总览，可点击进入各报告
  manifest.json               # commit、dirty 状态、工具版本、环境与设备
  dart/coverage/              # LCOV 转 HTML，源文件逐行可查
  android/coverage/           # JaCoCo HTML/XML，行/分支/类级
  results/                    # JUnit XML、Dart machine 结果与汇总
  acceptance/                 # 用例状态、截图、差异图、手工签收
  performance/                # 基线、实测表、trace、设备/媒体信息
```

- 覆盖率是“执行到的业务代码比例”；通过率是“通过 / 已执行”；完成度是“已完成执行 / 计划用例”，三个指标分别显示。
- 失败、未执行、blocked、skipped、flaky 分列；skipped 不计为通过，重跑通过也保留首次失败证据。
- 没执行原生真机测试的全绿单测报告，标题必须注明“未完成设备验收”。
- 每条 case 展示 Feature ID、define 引用、原生结果、新版结果、diff、对应 SMOKE ID 与结果，以及 TDD 证据；不能拿单元测试通过率替代一对一完成率。
- Feature 覆盖完成率 = 已完成全部必需用例及冒烟的 Feature / 已确认全部 Feature。既有测试迁移率 = 已映射并验证的原生测试方法 / 已盘点原生方法，初始分母为 72；新增发现项追加，不缩小分母。
- Allure 可复用现有报告习惯，但需实现并测试结果适配，不能只有漂亮空壳；最小交付始终有可打开的 HTML 总览、LCOV 和 JaCoCo。
- GitHub CI 存储脱敏报告 artifacts，拟定保留 30 天；不把视频、Token、生产日志和大报告提交到公开仓库，不向自建 Git 服务器传源码。

## 12. 阶段、风险与发布回滚

### 12.1 实施阶段与退出条件

| 阶段 | 工作 | 退出条件 |
| --- | --- | --- |
| P0 设计与用例先行 | 本文、完整 Feature 清单、稳定 ID、define 台账、已有测试/人工证据、input/mock/expected、设备清单 | 用户确认；用例先于实现；无无主 Feature、无漏映射旧测试；不创建生产绑定 |
| P1 最小技术验证 | 先为桥接/播放往返建测试与基线，再建最小工程实现、生成 define 和提交门禁 | Red/Green 可追溯；同盒子六/八/十路对比，页面往返和释放通过；不修改播放框架 |
| P2 内核按 Feature 迁移 | session、校时、脚本、缓存、HTTP/MQTT、诊断；每个 Feature 走 TDD 和同 ID 对照 | 关键业务和竞态用例通过；一份权威本地状态；既有测试逐项映射 |
| P3 普通页面迁移 | 所有 Flutter 页面、语言、焦点、截图对照 | 页面状态矩阵无漏项，播放页面保持一致 |
| P4 系统与全面回归 | 自启、更新资格、日志、断网、重启、多屏、长播 | P0 用例全通过，P1 完成，覆盖率与性能报告齐全 |
| P5 授权试运行 | 独立测试场馆、独立 APK 渠道 | 现场验收，回滚演练，用户再批准发布 |

P1 如果发现整页原生播放仍有无法接受的性能或生命周期问题，先停止扩大迁移，给出数据和替代方案，不先把全部页面重写完再验证。

### 12.2 风险清单

| 风险 | 控制与验收 |
| --- | --- |
| 当前 Activity 继承链拆分时丢失隐含行为 | 迁入前建立行为/截图基线，先保留逻辑后拆职责，差分与手算 fixture 双验 |
| Flutter/原生两份状态导致过期启动 | 原生唯一内核、串行决策、请求上下文、终止守卫，SESSION-03/04 |
| Activity 重建导致 MQTT 重连、重复下载或倒计时归零 | application runtime + 可撤销宿主连接，LIFE-01/02 |
| 旧视频回调覆盖新 session | session/绑定代次校验，PLAYER-02 |
| Flutter engine 常驻增加内存 | 最低配置真机预算，耐久与切换测试，不宣称零成本 |
| 后台拉起、保活、安装权限不同 | 设备版本矩阵实测，能力不足明确提示，不能绕系统限制 |
| 新旧应用共存但共享场馆 MQTT | 独立身份和测试绑定、停止旧版，不能仅凭包名保证安全 |
| 新应用被旧更新渠道覆盖 | 发布前独立渠道，包名/签名/hash 校验，UPDATE-01 |
| 双仓库后续修复分叉 | 来源清单、变更影响审查、独立移植测试；不建立共享源码隐式依赖 |
| 报告漏算未执行业务 | 明确覆盖率 include、源文件清单和计划用例分母；不能用 UI 排除掩盖业务 |
| 生产数据误写或日志泄密 | 默认 fake 环境、测试场馆、脱敏与 secret scan，业务 DB 不迁移 |

### 12.3 发布与回滚

- 本次不发布、不安装、不创建远端仓库。后续设备测试仍须明确授权，不能向全部场馆推送，也不能把本轮 docs 或 GitHub ADMIN 只读确认理解为安装/发布权限。
- 接入线上 APK 管理前核对后端是否支持独立应用身份/更新渠道；不支持时单独新增需求与测试，不偷偷改变现有接口含义。
- 回滚为停止新应用及其自启，启动旧应用，按授权流程恢复测试设备绑定；不是把两个不同包名的 APK 互相覆盖。
- 两版缓存隔离会增加磁盘占用，测试前检查空间；禁止清理旧版数据来让新版本安装成功。
- 新版不依赖服务器部署源码；生产如需分发只上传已审核的 APK 和必要的版本元数据。

## 13. 交付清单与审阅决策

- [ ] 用户批准普通页面 Flutter、整个播放页原生的边界。
- [ ] 确认独立仓库名、路径、applicationId、签名和测试设备身份。
- [ ] 固定当前安卓 commit/APK/截图/行为基线与设备清单。
- [ ] 建立源代码迁移清单、桥接协议、代码地图与状态所有权说明。
- [ ] 统一 define 含 MQTT topic、消息、HTTP、状态和策略的类型/注释/来源；无业务魔法值，secret 不进入 define。
- [ ] Feature 入口盘点、72 项既有测试、人工验收记录均完成映射；每个 case 的 input/mock/expected 在实现前审阅。
- [ ] TDD ledger 有真实 Red/Green/Refactor 证据，baseline/candidate 一对一和配对冒烟全部完成或明确阻塞，不以覆盖率代替功能完整性。
- [ ] 确认截图一致性验收标准、性能阈值和内存预算。
- [ ] 所有用例 ID 映射到测试或手工证据，HTML 报告可打开，未执行项明确。
- [ ] pre-commit 与 GitHub CI 的测试门禁安装和验证完成。
- [ ] 测试场馆完整验收、更新渠道隔离与回滚演练通过。
- [ ] 用户另行批准提交/上传/安装/发布；不能把本文批准视为生产发布授权。

## 14. 技术依据

- [Flutter Platform Channels / Pigeon](https://docs.flutter.dev/platform-integration/platform-channels): 类型安全桥接及线程边界；本方案不传视频帧。
- [Pigeon 官方包](https://pub.dev/packages/pigeon): 生成 Dart 和 Android 绑定，版本与生成物一起锁定。
- [Android Platform Views](https://docs.flutter.dev/platform-integration/android/platform-views): 嵌入式原生视图有合成取舍，本方案优先整页原生播放。
- [Flutter 测试分层](https://docs.flutter.dev/testing/overview)、[设备集成测试](https://docs.flutter.dev/testing/integration-tests): 单测、界面与集成测试承担不同验证责任。
- [Flutter 性能分析](https://docs.flutter.dev/perf/ui-performance): 真机 profile 分析，避免使用 debug 或模拟器结论代替发布性能。
- [Android 前台服务后台启动限制](https://developer.android.com/develop/background-work/services/fgs/restrictions-bg-start): 系统能力不能由应用架构自行保证，需按设备权限验证。
- [OkHttp 项目](https://github.com/square/okhttp)、[Retrofit 项目](https://github.com/square/retrofit): 使用第三方网络传输与类型化 API，保留应用的业务适配边界。
- [Protobuf 定义与序列化说明](https://protobuf.dev/overview/): `.proto` 与线上格式迁移是额外协议决策，不等同于 Pigeon 桥接或抽取 define。
