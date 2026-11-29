# 2. 完整播放页独立复用路线

本文件是后续方案，不是实现批准。`J` 表示旧项目 `apps/tv-android/app/src/main/java/com/infini/tv/`。类名后的数字为方法入口行。

## 决策

采用同应用、同进程、非导出的 `NativePlaybackActivity`，内部保持 VideoView、多路卡片、字幕、倒计时、遮罩、音效及结束页全部原生。不启动旧 APK，不通过 Flutter AndroidView 拼接视频格子，不复制完整 MainActivity 继承链充当重构。

最低风险的单位是“已有行为及其依赖闭包”，不是“所有源文件”。先只迁入已批准的纯规则和渲染片段，采用 fake runtime 验证原生宿主；真实连接接入前先完成状态所有权迁移。允许暂留少量播放内部的兼容委托，但每项必须登记来源、去除条件和对应测试，不能继续继承旧网络/设置/安装控制器。

## 分阶段、单层批准

| 顺序 | 新仓库批准后的工作 | 退出条件 |
| --- | --- | --- |
| R0 证据与契约 | 固定旧 commit/APK hash/设备/素材；明确播放状态、宿主附着、返回语义 | input/mock/expected 与图片证据审阅；本轮只完成静态审查 |
| R1 纯 Java | 按第 3 份文档迁规则与同 ID 测试；去掉无用 Android imports，不重写算法 | 普通 JVM 可编译；每个旧断言可追踪；差异登记 |
| R2 单 runtime | 脱离 Activity 的 binding/session/clock/sync、请求代次、ports、唯一调度器 | 第 4 份文档竞态/生命周期测试通过；fake 不连生产 |
| R3a 最小桥接宿主 | Kotlin adapter + Pigeon，空的原生试验页往返 | 真桥接一次请求/回包、宿主打开/返回；明确不等于整页播放 |
| R3b 原生播放复用 | 从下表抽取原生渲染，接 R2 快照；本地授权媒体验证多路 | 同素材整页/状态/释放对照通过；保留 VideoView |
| R4 扩展 | 原生适配逐 Feature 接真实测试服务；普通页面后续再迁 | 每层单独批准，不能桥接、业务、Flutter 页面同时重写 |

以上顺序服从目标仓库 Layer Gates：R1=Gate 1，R2=Gate 2，R3=Gate 3。没有批准时不因“技术试验”越过 Gate。R3a 可作为协调者明确授权的隔离 fake spike，但本轮不默认获得该例外。

## 播放依赖闭包与取舍

| 源码片段 | 新归属/复用方法 | 必须剥离的依赖 |
| --- | --- | --- |
| LifecycleController:276-399 的播放 findViewById、:465 全屏；ScreenPlaybackController:309 方向 | playback/host，保留相同 ID 和视觉参数，创建播放专用 layout | onCreate:78-275 的配对/MQTT/repository/service；selector/课表/设置/安装视图 |
| ReadyResponsiveController:188、HorizontalProgress、PreviewTransition | playback 的布局/过渡/横屏渲染 | 依赖非播放面板的分支；从 runtime 取得屏幕角色，不从 selector 可见性猜状态 |
| WaterfallPlaybackController:74/201/220/348/388 | vertical renderer + VideoView binding owner | 列表窗口策略与媒体策略抽成可测输入；保留实际行数，不自动补行 |
| TrainingCardRendererController:21/302/350/381 | 卡片渲染与本地 VideoView 适配 | 仅消费 render model；不取网络课程；所有 start/prepare 回调验证 binding generation |
| TrainingStateController:281/332/407；TrainingTimelineController:76/237/353；TrainingLayoutController:149-330 | timeline evaluator 先锁当前算法；renderer 使用其结果 | Activity 字段、资源字符串、屏幕选择，分别输入 screen/clock/formatter；不直接替换为 TimelinePlanner |
| HorizontalScheduleController.refreshPlayback:379 | 分拆阶段计算与 View dispatch | 普通课表加载/同步；所有计时以 runtime clock 为准 |
| InstallerAndAudioController:281-461 | playback 音效资源和 cue 策略 | :72-280 安装/root/重启路径完全不带入；cue 判定可单测，SoundPool 生命周期留宿主 |
| TrainingLayoutController:373/399/442；SettingsPlanController:73-135 | 结束页渲染与退场导航 | 不调用旧 stopPlayback 清权威状态；不绘制旧课表来“返回” |
| RingProgressView、HorizontalProgressBarComponent、WaterfallRowView、PlaybackTheme、CueSound | 按需要迁入 playback；主题、位图和 raw 音频按引用闭包登记 | ImageLoader 的网络入口与 BuildConfig/config 不可隐式带入；结束 logo 以批准的本地路径/图片端口提供 |

`activity_main.xml` 不能整份长期保留后让普通页 GONE 当成拆分。先按实际 findViewById 和 `R.*` 引用建立最小资源清单：播放颜色/主题、卡片和计时背景、过渡位图、raw 音效以及相关 strings。保留 baseline 尺寸/颜色，不在这一步做视觉改版。原 XML 中横屏/竖屏播放与根布局约束必须对照测量；删除父容器会改变 inset/尺寸，不能只验证能 inflate。

字体/颜色/文案若当前硬编码，记录来源并按协调者资源契约迁入，不能在同一次迁移中顺手翻译或换风格。包内类型如 EffectivePodScreen/TrainingPlaybackState 需设计最小公开契约或暂保包结构，不能全改 public 以压过编译错误。

## 生命周期合同

```text
Flutter host -> bridge: requestOpenPlayback(已批准意图)
bridge -> runtime: 校验/受理；返回 accepted 或明确拒绝
runtime -> PlaybackNavigator port -> 前台宿主启动 NativePlaybackActivity
NativePlaybackActivity -> runtime: attachPlayback(hostToken)
runtime -> playback coordinator: 当前 session + clock anchor + render model
播放器: 仅本地文件；每一绑定记录 media/session/host generation
返回键 -> LeavePlayback 导航意图 -> 释放宿主渲染 -> finish -> Flutter 焦点恢复
runtime/session/MQTT/sync 不因 attach/detach 或 finish 重置
```

`onDestroy` 只清 listener、Surface/VideoView、SoundPool、动画及 View ticker；它不是 terminate，不断开共享 MQTT，不删除缓存，不写会话终态。配置变化先 detach 旧 hostToken，再 attach 新宿主；旧 detach/onPrepared/onError 不得影响新宿主。进程死亡则新建 runtime/单调时钟基点，恢复绑定与有效缓存后拉 current；不得序列化旧 start 命令后重放。

全屏界面不可见时释放/暂停视频等渲染资源，但权威时间持续由 runtime 推进；返回后重算进度，不把“不可见”自动翻译成服务端暂停。终态后的结束页延时归导航协调器，保存明确 deadline，不让 Activity 重建重新计时。

## 已确认的迁移前风险

- `SettingsPlanController.stopPlayback:141` 同时清 session、elapsed、View 与心跳，必须拆成“领域停止/终态应用”和“仅渲染释放”；`:413 onDestroy` 还 disconnect MQTT。
- `LifecycleController:95-275` 的匿名 MQTT Listener 捕获 Activity；`TvMqttManager.getInstance:24` 会替换 listener。不得由 FlutterActivity 与播放 Activity 分别注册它。
- `TrainingCardRendererController:312` 的 prepared 回调不检验会话代次即 start；`:324` 的错误恢复闭包捕获 View。`SettingsPlanController:175` 只 removeAllViews 不是显式训练 VideoView release 证明。需要递归显式 stopPlayback/解绑回调与迟到事件测试，不能宣称旧实现已满足 PLAYER-02。
- 旧 Back 仅特殊处理设置，其余 `super.onBackPressed()`（SettingsPlanController:403）；旧销毁行为会被服务保活影响。新“返回 Flutter 不 terminate”是需求要求，必须和旧实机行为单独对照，而不是推断旧版已经这样做。
- `TimelinePlanner` 6 项测试并未覆盖 Activity 内训练 evaluator；`TvReducer` 3 项测试也没有覆盖 session version/current 请求。迁移验收必须补齐真实调用路径，不用换入口掩盖差异。

## 独立性验收

新构建不得读取旧目录、使用软链接/submodule/sourceSets 指向旧源码、读取旧私有缓存或凭据。来源登记精确到文件/方法和旧 SHA；最终在没有旧 checkout 的干净环境构建一次。每次只迁一个已批准闭包，记录删掉了哪些 Activity/网络依赖与新增失败用例；“复制完成、编译通过”不等于重构完成。
