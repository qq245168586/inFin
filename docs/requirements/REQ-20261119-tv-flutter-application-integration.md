# REQ-20261119-tv-flutter-application-integration

## Status

- Status: In Progress
- Owner: Codex
- Created: 2026-11-19
- Related: REQ-20261119-tv-flutter-native-rebuild, REQ-20261119-tv-flutter-contract-feature-catalog, REQ-20261119-tv-flutter-dart-shared-core

## 2026-11-29 公开单仓集成状态

当前工程入口为 [apps/infini-tv-flutter](../../apps/infini-tv-flutter/)，已纳入公开单仓，不再依赖独立 Git 仓库或 submodule。它是新 Flutter 应用，不替换或覆盖原生 `apps/tv-android`；独立包名、私有数据、绑定及更新渠道边界继续有效。共享 Dart 是业务/runtime 唯一所有者，Android 仅执行播放和系统能力。

当前测试/导入基线以应用内 [PUBLIC_IMPORT](../../apps/infini-tv-flutter/docs/application-integration/PUBLIC_IMPORT.md)、[实现状态](../../apps/infini-tv-flutter/docs/IMPLEMENTATION_STATUS.md)、[应用代码地图](../../apps/infini-tv-flutter/docs/CODEMAP.md) 和 [测试台账](../../apps/infini-tv-flutter/docs/testing/README.md) 为准。2026-11-29 的 `node scripts/verify.mjs --layer=all` 应用门禁 **20/20 通过**；它是检查项通过数，不是 131 项台账全部完成。台账含 27 个 Feature / 131 个 Case，**paired units 仍为 38/131，本轮 paired device smoke 为 `not-run`**。历史真机记录不能转记为本次 public checkout 的实测。

本次文档集成不安装应用或操作生产，不携带旧私有配置、凭据、签名或真实场馆/设备标识。主代理已完成 root coverage 9/9 检查；GitHub hosted CI 结果单独记录。平台性能、旧版一对一视觉/播放、签名发布与 Windows/iOS 宿主仍需单独验收。

## Requirement Summary

在独立应用 `apps/infini-tv-flutter` 完成 Flutter TV 的真实应用实现，而非只交付测试基础设施。共享业务使用 Dart，Android 整页播放与系统能力经 Pigeon 执行。保持既有页面和业务规则，对照功能台账逐项验收。原开发阶段的提交/设备授权不是本次文档集成或未来生产操作授权。

## Scope And Boundaries

| Project | Changes |
| --- | --- |
| 新应用 apps/infini-tv-flutter | 课程解析/实际播放编排、session/runtime、HTTP/MQTT、缓存/诊断、原生宿主、Flutter 页面、测试与构建 |
| Main workspace | 仅需求文档、索引、代码地图 |
| Existing tv-android/server/course/coach/admin/DB | 不修改、不部署、不迁移数据 |

独立包名 `com.infini.tv.flutter`，不覆盖旧应用。不复制生产凭据、旧应用私有数据或绑定。设备安装使用独立 debug 包；生产场馆绑定、远程控制及发布仍需明确授权。Windows/iOS 共享 Dart 逻辑不等于其平台播放器已经交付。

## Data And API

复用现有 TV API 和 MQTT 协议，不增加服务端字段。路径、header、topic、状态、策略集中在 `contracts/tv_define.yaml`。基础地址由部署配置注入，拼接时保留 API 前缀。缓存和身份只写新应用私有目录。媒体先下载校验再播放，物理屏 2/4 不下载动作 MP4。

## Implementation

```text
MQTT/heartbeat/UI -> application-scoped Dart runtime
runtime -> API/current + scope generation validation
sync complete -> re-fetch current (never replay old start callback)
course JSON -> pure Dart playback compiler -> versioned immutable plan
plan + corrected elapsed anchor -> Pigeon -> native playback host
host detach -> release player resources, retain runtime/session
```

五个互斥实现域：runtime、课程编排、原生桥接、Flutter 页面、传输/存储。协调者拥有中央协议、依赖、组合根与验证脚本，避免跨任务修改同一文件。每层先测试，再接真实适配；原有 131 Case 台账与新增边界分别统计。

## Risks

- 旧 TimelinePlanner 并非实际播放器：必须对照 Controller 的真实执行路径。
- 绑定、下载、current 响应乱序：scope/generation 校验，终止优先。
- 视频播放器重建：局部生命周期释放，迟到回调不得启动旧媒体。
- 自动更新误装旧包：独立应用身份与签名校验，不订阅旧版自动安装流程。
- 当前接入设备为 Sony G8142、Android 9、1080x1920，可做功能验收，不能替代目标 TV 板的多路解码性能测试。
- 未经验证的功能保持未验收，不用单测数量冒充功能完成率。

## Manual Acceptance

1. 独立安装后旧 TV 仍存在，首次进入配置/绑定页，无隐式生产连接。
2. 配置测试服务后绑定、重启恢复、加载课表、进入课程计划及预览，返回不终止服务器 session。
3. 下载未完成时开始/终止交错，下载完成不得恢复过期课程；同状态新通知可修复本地偏离。
4. 屏 1/3/5 正确映射，屏 2/4 只显示信息、不下载 MP4。
5. SWITCH、独立 Pod 补水、1/2 列与最多 5 行的阶段/总时长和参考版本一致。
6. 断网、HTTP 错误、本地媒体缺失、后台返回、重复预览有明确状态，不能远程兜底播放。
7. 中英俄文、横竖屏、遥控焦点和返回导航正常；诊断日志不含 Token。

## Delivery

记录应用门禁、版本和剩余验收项；提交、安装和发布分别取得明确授权。本轮只集成文档，不提交、不发布、不安装；20/20 门禁不能替代 131 Case 的配对完成度或真机/性能验收。

## Integration Findings

### 历史兼容发现与脱敏边界

2026-11-19 独立开发阶段的授权、合成烟测和有限真实接入仅作为历史记录，已脱敏的证据见应用 [LIVE_ACCEPTANCE_20261119](../../apps/infini-tv-flutter/docs/application-integration/LIVE_ACCEPTANCE_20261119.md) 与 [Feature Matrix](../../apps/infini-tv-flutter/docs/application-integration/FEATURE_MATRIX.md)。不在根文档重复真实场馆名、namespace、设备/绑定 ID、私有备份位置、管理员会话或任何凭据，也不把历史授权延续为本轮生产操作权限。本轮真机仍为 `not-run`。

- runtime/controller 使用 intent/generation 校验迟到预览、终止期间原生页面开启、解绑后绑定响应和更新取消；不能只验证最终 UI。
- 原生崩溃通过私有文件交给脱敏诊断队列；网络、缓存和播放器失败由统一边界上报，沿用保留策略。
- 信息屏只下载该课程引用的 Logo，不仅以扩展名排除 MP4；实际视频角色坚持已校验本地媒体。
- HTTPS/WSS 备用地址必须显式配置，不降级为 HTTP/WS；失败不盲重放有副作用的 POST，也不拼接不同来源的流式媒体。
- 历史接入发现 `X-Infini-Client: tv-android` 与浏览器会话选择器冲突；新 Flutter 请求边界移除此浏览器选择 header，保留设备/配对身份，MQTT 明确使用 3.1.1。该兼容修复不表示更改服务端协议或替换旧 Android。
- `session.bundleChecksum` 对应所选排课的 `contentChecksum`，不能误当 daily bundle checksum；缺失/不匹配时按 scheduleId 获取并验证。不得删除内容校验或更改生产 API 掩盖错误。
- 远程终止后的新本地预览必须有独立所有权；处理过的旧终态不能反复关闭新预览，新结束通知、重新绑定和同步等仍需取消过期本地意图。
- 本次公开集成另含 APK `data.packages` 包装兼容及无 session 时仅展示计划的回归，映射见 PUBLIC_IMPORT；新增用例不增加历史 38/131 paired units，也不让展示命令成为播放权威。
