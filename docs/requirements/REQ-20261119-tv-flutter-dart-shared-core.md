# Flutter TV: 共享业务核心改用纯 Dart

## Status

- Status: In Progress
- Updated: 2026-11-19
- Related: [独立重构规范](REQ-20261119-tv-flutter-native-rebuild.md)、[协议与测试台账](REQ-20261119-tv-flutter-contract-feature-catalog.md)

## 2026-11-29 公开单仓集成状态

当前工程入口为 [apps/infini-tv-flutter](../../apps/infini-tv-flutter/)，已纳入公开单仓，不再依赖独立 Git 仓库或 submodule。它是新 Flutter 应用，不替换或覆盖原生 `apps/tv-android`；独立包名、私有数据、绑定及更新渠道边界继续有效。共享 Dart 是业务/runtime 唯一所有者，Android 仅执行播放和系统能力。

当前测试/导入基线以应用内 [PUBLIC_IMPORT](../../apps/infini-tv-flutter/docs/application-integration/PUBLIC_IMPORT.md)、[实现状态](../../apps/infini-tv-flutter/docs/IMPLEMENTATION_STATUS.md)、[应用代码地图](../../apps/infini-tv-flutter/docs/CODEMAP.md) 和 [测试台账](../../apps/infini-tv-flutter/docs/testing/README.md) 为准。2026-11-29 的 `node scripts/verify.mjs --layer=all` 应用门禁 **20/20 通过**；它是检查项通过数，不是 131 项台账全部完成。台账含 27 个 Feature / 131 个 Case，**paired units 仍为 38/131，本轮 paired device smoke 为 `not-run`**。历史真机记录不能转记为本次 public checkout 的实测。

本次文档集成不安装应用或操作生产，不携带旧私有配置、凭据、签名或真实场馆/设备标识。主代理已完成 root coverage 9/9 检查；GitHub hosted CI 结果单独记录。平台性能、旧版一对一视觉/播放、签名发布与 Windows/iOS 宿主仍需单独验收。

## Requirement Summary

重构的首要目标是 Android、Windows 和未来 iOS 的业务复用与行为一致，不是解决旧 Flutter 版本性能问题。新项目已经实现的 Java 业务代码与测试改为纯 Dart；迁移通过后删除新项目的 Java 业务模块，不长期维护两份实现。现有 `apps/tv-android` 继续作为独立维护、只读对照的原版，不修改其源码和发布渠道。

本需求覆盖旧规范中“纯 Java 核心、原生唯一业务 runtime、原生 HTTP/MQTT、Flutter 只投影”的职责安排。新的唯一业务状态所有者是共享 Dart runtime，原生适配器只执行平台操作，不能维护另一套 session/课程规则。此修订确立所有权设计。下文第一批纯业务及 90/90 的结果是历史阶段记录；当前应用已包含 runtime、播放编排、传输与页面，但不因此宣称全功能/真机验收完成。

## Scope And Boundaries

| 项目/层 | 改动 |
| --- | --- |
| 新项目 `packages/tv_core` | 纯 Dart 模型、课程规则、时间线、布局计算、缓存/重试决策、展示 reducer；不依赖 Flutter、Android、JVM |
| 新项目 `contracts` | 单一 YAML define 生成可导入的 Dart 包；API/topic/状态含义与服务端协议不变 |
| 新项目原生壳 | 移除 Java 核心 Gradle 依赖；保留 Kotlin FlutterActivity，未来仅平台播放/系统适配 |
| 新项目测试/CI | 用 Dart test、分析、覆盖率和稳定 Test ID 对照替代 JVM 业务测试；提交门禁不能降级成只编译 |
| 旧 Android / server / coach / course / admin / DB | 无改动，无数据迁移，无发布 |

## Architecture（初始迁移示意）

```text
Flutter 页面 -> ViewModel -> 共享 Dart 业务 runtime（后续实现）
                          -> 纯 Dart 课程/时间线/状态/策略
                          -> 单一 HTTP/MQTT/缓存服务（后续实现）
                          -> 平台能力接口 -> Pigeon/原生播放宿主
```

上图“后续实现”为初始阶段状态，当前模块入口以应用 CODEMAP 为准。应用级 Dart runtime 生命周期独立于页面。进入原生播放页不能销毁 runtime；后续必须测试 engine/host 生命周期、后台调度和重建恢复。时间线规则只算一次，原生接收有版本的播放计划/时钟锚点执行，不通过桥接逐帧传图像，也不各平台重复解析业务。Windows/iOS 的平台实现与设备测试尚未开始。

## TDD And Migration

1. 保留稳定 Feature/Test ID、只读原版引用与独立输入/预期。
2. 先写 Dart 测试，记录可运行的行为失败，再实现和重构。
3. 当前 38 个已对照旧用例及 27 个新增边界都必须有 Dart 对应，不把新增边界数量算作迁移旧功能数量。
4. 一对一测试通过后删除新 Java 模块及生成 Java 定义，不删除需求、原版来源记录和测试证据。
5. 生成本次测试/覆盖率 HTML 和完成度报告，未实现和真机用例仍是 not-run。

```pseudo
input = frozenFixture(caseId)
actual = DartRule(input)
assert actual == independentExpected(caseId)
assert noUnexpectedSideEffects()
```

## Risks

- Dart 空值、集合、数值取整、时区与 Java 不同：测试空字段、负数、边界值、时间格式及两类语言的取整差异。
- 文本兼容集中处理：沿用原版 U+0000 至 U+0020 的边界裁剪，避免 Dart Unicode trim 改变 NBSP/NUL 动作是否为空的判断；阈值进入统一 define。
- 课程时长累加不刻意复刻 Java int32 溢出成负数的旧行为，采用 Dart native 更宽的整数并记录差异；正式 runtime/codec 接入前仍需定义并验证合理时长范围。当前不改变数据库或服务端校验。
- 旧 TimelinePlanner 不是正式 Activity evaluator；已知进度 helper 按段数而非最长时间选屏属于行为记录，不代表正确时长规范。不得用这些测试批准真实播放引擎。
- 桥接重复拥有状态或 Dart engine 退出造成失联：下一层建立单一所有者、上下文过期守卫与生命周期测试后才接播放器。
- 不保证 Dart 与 Java/C++ 性能相同；后续在同板、同素材、同路数做 profile/release 对照，不用单测覆盖率代替性能验收。

## Acceptance

### Happy Flow

1. 独立运行纯 Dart 包测试，不启动 Android 或 Flutter UI，课程/轮转/补水/映射/格式化得到冻结预期。
2. 验证报告列出全部当前已迁移 Test ID，点击查看覆盖率及尚未运行的端到端案例。
3. 编译 Android 骨架，确认不再依赖 `:tv-core` 或打包新 Java 业务模块。

### Bad Flow

1. 缺少映射测试、跳过测试、覆盖率报告缺失或生成常量过期，提交门禁必须失败。
2. 空课程、空动作、不完整缓存、未知状态不能意外开始播放或回退远程播放。
3. 真实播放、Windows/iOS 和原生页面一致性没有执行时必须显示未验收，不能由本次纯业务通过推导完成。

## Release

本次文档集成不提交、不发布、不安装、不连接生产。新工程现位于公开单仓，仍与原生版保持应用/数据/更新身份隔离，不是原生替换发布。

## Implementation Result（2026-11-19 第一批历史记录）

本批迁移已在本地完成：移除新项目 Java 业务模块及 Gradle 依赖，统一 define 生成纯 Dart package；90/90 Dart 业务测试通过，覆盖 38 个旧方法对照和 52 个边界。18 个可执行业务文件的 Dart VM 行覆盖为 576/576、分支点为 211/211；这个口径不等同 JaCoCo，也不表示功能或性能已全部验收。

提交 hook/CI 改为完整 `--layer=all`，包含 Dart 测试/覆盖率、静态分析、定义与映射校验、AOT 链接、Flutter 包接入测试及 Android 构建/lint。原 Android 174 个源码文件指纹不变。当时 runtime、播放器/桥接和页面尚待后续实施；这些模块如今已纳入应用基线，不能继续用该历史句判断当前代码缺失。Windows/iOS 宿主仍待实现；当前旧台账仍为 38/131 paired units，本轮真机 not-run，最新测试以 PUBLIC_IMPORT 为准。
