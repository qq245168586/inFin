# 4. 单一 runtime：准确字段和方法位置

状态：只读定位/设计建议，未实现。旧源根 `J` 为 `/Users/chenruixin/Documents/project/ai infini/apps/tv-android/app/src/main/java/com/infini/tv/`。以下都是 J 下文件和原始行号，字段只记录名字，不复制敏感值。

目标 `native/tv-core` 是普通 Java library，不能 import Context/Activity/Handler/Flutter。所谓 application runtime，是 Android Application 在组合根持有唯一的纯 Java TvRuntime；只有 Android ports/owner 使用 application context。Activity 通过可撤销 hostToken 附着，不把 application context 传入纯业务算法。

## 字段归属清单

| 当前位置 | 必须处理的字段 | 新所有者/迁移约束 |
| --- | --- | --- |
| MainActivityBase:91-96 | repository、mqttManager、connectivityManager、networkCallback | app 组合根 + infrastructure adapters；runtime 只依赖 ports。MQTT listener 固定到 dispatcher，不能随页面替换 |
| MainActivityBase:248、257-260 | activeScreenNumber、currentBundleChecksum、deviceId、activeAccountNamespace、currentPairToken | DeviceBindingState / SyncState；身份持久化 port。Token 不进入 bridge 快照 |
| MainActivityBase:250 | activePlaybackItem | session/coordinator 持有当前课程引用；发布只读/不可变投影，不由 renderer 修改共享模型 |
| MainActivityBase:261-267 | syncInProgress、lastScheduleSyncFailed、viewState、resourceCacheDirty、currentBundleScheduleCount、lastNetworkRecoverySyncAtMs、screenHeartbeatInFlight | SyncCoordinator / HeartbeatScheduler；viewState 降为投影，不能与 session 字段成为两份权威 |
| MainActivityBase:268-277 | previewMode、playbackPaused、playbackStartElapsedRealtimeMs、accumulatedPauseElapsedRealtimeMs、pauseStartedElapsedRealtimeMs、frozenElapsedMs、activePlaybackSessionId、activePlaybackSessionVersion、activePlaybackSessionState、sessionDrivenPlayback | SessionState + PlaybackClock；页面离开不清零，保留本地预览与远程 session 的不同语义 |
| MainActivityBase:278-284 | sessionServerNowBaseMs、sessionServerNowBaseElapsedRealtimeMs、sessionServerStartAtMs、sessionPausedAccumulatedMs、sessionPausedAtMs、sessionEndedAtMs、sessionTerminatedAtMs | ServerClock/SessionTiming；不可把旧进程 monotonic anchor 持久化后复用 |
| MainActivityBase:285-292 | sessionRestoreInFlight、pendingSessionRestoreReason、pendingSessionApplyAfterSync、pendingTerminalSessionApply、pendingSessionApplyReason、pendingTerminalPlaybackSessionId、activeBundleChecksum | SessionReconciler；保留合并请求/同步后重查/终止优先，不能保存旧 start 闭包等待下载 |
| SessionInfrastructureController:73-86 | currentSessionLastRequestAtMs、currentSessionRetryBlockedUntilMs、delayedCurrentSessionRestoreRunnable | 同一 SessionReconciler 的 scheduler/clock；private 字段容易在仅扫描 Base 时漏迁 |
| MainActivityBase:293-298 | currentUpdateState、currentUpdateTargetVersion、currentUpdateProgressPercent、currentUpdateMessage、lastDownloadedUpdateApkFile、lastDownloadedUpdateVersion | UpdateCoordinator + verified-artifact port；P1 不装配安装器；文件路径不广播给 Flutter |
| MainActivityBase:299-302、321 | currentCourseElapsedSeconds、currentCourseTotalSeconds、currentTrainingElapsedSeconds、currentTrainingTotalSeconds、syncedTodaySchedules | Timeline projection + ScheduleStore；进度从时钟推导，不能 Flutter/native 各自累计 |
| MainActivityBase:117-153、317-319 | checksumTicker、screenHeartbeatTicker、pairingPresenceTicker；syncHandler、screenHeartbeatHandler、pairingPresenceHandler | runtime scheduler；由绑定状态决定是否工作，不再读取 selectorPanel.getVisibility |
| KeepAliveService:33-47、75 | lastActivityVisibleElapsedMs、activityVisible、handler、repository、heartbeatInFlight、lastRelaunchElapsedMs、watchdogTicker | AppVisibility/系统适配；Service 复用同 runtime，不另起 Repository/心跳权威状态 |

## 保留在播放宿主的资源

MainActivityBase:154-247 的 View 引用、:206-207/:303-304 的环形动画缓存、:251-256 的布局/媒体签名、:306-315/:322 的 SoundPool/音频资源及 cue 跟踪、:316 的 playbackHandler、:320 的 waterfallRows 应由 renderer/宿主拥有，不迁进 runtime。

`playbackTicker:97`、`playbackLoopRunning:305` 是渲染调度；它们可在不可见时停止，但权威时钟不停止。`finishReturnTicker:110` 是导航定时，移入可跨重建的 PlaybackCoordinator 或保存 deadline 的导航状态，不能借此清掉权威 session。`launchAutoStartFirstSchedule:249` 是旧启动参数，应由测试/导航适配校验，不作为进程重启自动重放的持久命令。

SoundPool 对象和 stream ID 留宿主；如果需求要求重建不重复发提示音，则将“已消费 cue 的 session/phase 标识”作为独立协调状态，而不是把 SoundPool 放全局。进度动画缓存只影响 UI，不能反向决定课程时间。

## 方法抽离清单

| 源文件/入口 | 领域职责与准确处理 |
| --- | --- |
| LifecycleController.onCreate:78（网络装配 :95-275） | 提取 repository/MQTT listener/connect/network monitoring 到 app owner；View inflate:276 和播放绑定保留宿主。不要让第二个 Activity 调用原 onCreate |
| Base.dispatchIntent:325、setScheduleSyncState:329 | 串行 dispatcher 内更新领域状态和投影；不是直接暴露 mutable viewState |
| Base.nextPlaybackTickDelayMs:334 | ClockPort 计算下一渲染边界，宿主只调度帧/秒级 UI；避免读取两份 clock |
| SessionInfrastructureController.currentPlaybackState:195 | 从 runtime snapshot 构造 heartbeat 状态，不依赖 View |
| 同文件 resolveElapsedRealtimeForWallClock:214、resolveElapsedRealtimeForServerWallClock:222、currentPlaybackElapsedMs:234、correctedServerNowMs:251、currentSessionPlaybackElapsedMs:258 | ServerClock/PlaybackClock；注入 wall/monotonic clock，保留暂停和 terminal 计算及 RTT 语义 |
| 同文件 dispatchScreenHeartbeat:276、scheduleScreenHeartbeat:441 | 唯一 HeartbeatScheduler；有界 executor 执行 HTTP，结果回串行 dispatcher。inFlight 的置位/清除在同一线程完成 |
| 同文件 registerNetworkMonitoring:381、unregisterNetworkMonitoring:429 | Android NetworkMonitor port；恢复事件发 runtime，不用 runOnUiThread 捕获 Activity |
| 同文件 syncBindingFromServer:446、applyHeartbeatSessionHint:471 | BindingCoordinator / SessionReconciler；绑定变化递增 generation，current 走同一路径 |
| 同文件 markPendingSessionApply:487、markPendingTerminalSessionApply:494、clearPendingSessionApply:502、isTerminalPlaybackSessionState:509、requestCurrentPlaybackSession:517 | SessionReconciler，保持请求合并/退避/终止守卫；新请求上下文含绑定/包/请求序号 |
| ScreenPlaybackController.applyCurrentPlaybackSession:76 | SessionReducer/应用策略；抽出 null、版本、PREVIEW、ENDED、TERMINATED、同步中与 terminal pending 分支；View effect 通过 port 发出 |
| 同文件 applyPlaybackSessionToSchedule:189 | 拆为领域 apply + playback render effect；resetAudioCueTracking/renderPreviewState/refreshPlayback 不放领域 reducer |
| 同文件 updateSessionClock:230/234、applyPlaybackSessionFields:253、clearPlaybackSessionTiming:266 | Clock/SessionState；清时钟只在明确领域 reset，不在 Activity detach |
| 同文件 stopScreenHeartbeat:276、startPairingPresence:280、stopPairingPresence:285、resolveAppVersion:289 | scheduler 和 AppInfo port；stop 是 runtime 生命周期/配置意图，不属于播放页关闭 |
| 同文件 isVerticalCourseScreen:297、isHorizontalInfoScreen:301、resolveMediaResourcePolicy:305、getDisplayScreenIndex:323 | 屏幕规则；物理屏和逻辑屏映射由同一业务提供。applyScreenOrientation:309 留 Android 宿主 |
| 同文件 startCourse:439/443、beginPreviewedCourse:509、previewCourseFromRemote:579 | 输入意图适配 + session 验证；不从桥接参数直接构造运行中 session |
| RemotePlaybackController.startCourseFromRemote:71、canStartActivePreviewFromRemote:135、beginRemoteCoursePlayback:154、pauseCourseFromRemote:204、resumeCourseFromRemote:212、terminateCourseFromRemote:220 | 输入统一投递；bringPlaybackUiToFront:191 转 PlaybackNavigator port，不让 core startActivity |
| 同文件 findSyncedSchedule:230、resolveRemoteSchedule:257、upsertSyncedSchedule:307、matchesActiveSchedule:323、matchesActiveSession:333、toEpochMs:338、resolvePlaybackStartTime:390 | ScheduleStore/Resolver、Clock；异步 load 结果必须校验请求上下文后才 upsert/apply |
| 同文件 syncTodaySchedule:423、requestTodayChecksumCheck:497、buildScheduleSignature:580 | SyncCoordinator；剥离 scheduleList/TextView，进度发布有限频快照；完成只重查 current |
| HorizontalScheduleController.syncHorizontalCourse:156 | 同一 SyncCoordinator 的 metadata-only 策略，不能另起第二套同步；屏幕 2/4 不下载 MP4 |
| ScheduleUiController.clearTvCacheFromRemote:70、scheduleChecksumPolling:97、stopChecksumPolling:102、shouldApplyScreenUpdate:106/Vertical:110/Horizontal:114、requestNetworkRecoverySync:118 | Cache/SyncPolicy + binding generation；删除以 selector 可见性为数据有效性判断的条件；缓存清理先保护在用媒体 |
| HorizontalScheduleController.refreshPlayback:379；TrainingStateController:281/332/349/379/407；TrainingTimelineController:76/237/353 | TimelineEvaluator 输出状态；把阶段/屏幕/课程输入显式化，渲染另行保留。不要直接以未接生产的 TimelinePlanner 替换 |
| TrainingLayoutController:149/163/174/187/250/261/274/288/301/325/330；ReadyResponsiveController:158/168/178 | 动作序列、时长、Pod 补水、映射、行布局、ready 时长等纯规则，配实际调用路径边界测试后再抽离 |
| PairingAndUpdateController.getAppPreferences:92、readSavedAccountNamespace:96、saveAccountNamespace:100、clearSavedAccountNamespace:107、ensureDeviceId:111、buildMqttClientId:123、trimAccountNamespace:128、readSavedScreenNumber:132、saveScreenNumber:136、clearCurrentScreenBinding:140、ensurePairToken:177、readOrCreatePairToken:184 | DeviceIdentityStore / BindingCoordinator，私密值不进 DTO；showSelector 和二维码 bitmap 渲染不搬入 core |
| PairingAndUpdateController.setUpdateUiState:241、installAppUpdateFromRemote:316、installDownloadedApk:433 | 更新状态和校验/安装 effect 分离；安装能力 Android port，P1 默认拒绝。SettingsPlanController:281/334 的包列表/安装也走相同 port |
| SettingsPlanController.stopPlaybackLoop:135、stopPlayback:141、onDestroy:413 | 必拆：render release 不清 session、不发业务 terminate、不 disconnect MQTT；domain reset 必须来自明确意图 |
| TrainingLayoutController.showFinishState:373、returnToScheduleListAfterFinish:399；InstallerAndAudioController.scheduleFinishReturn:368/cancelFinishReturn:373 | finish 呈现和导航 effect，不复用旧方法绘制课表；返回 Flutter 与结束课程分开测试 |
| KeepAliveService.checkMainActivity:156、launchMainActivity:172、dispatchRecoveryHeartbeat:186、ensureDeviceId:234、ensurePairToken:251、buildMqttClientId:267 | Service 只提交 visibility/recovery 意图；身份与心跳均复用 runtime。不能把 Flutter 被播放页盖住误报为 APP_RECOVERING |

## 现有实现与需求的差异，不能静默照搬

1. `SessionInfrastructureController:552-565` 捕获 namespace/device/screen 发送请求，但回到 applyCurrentPlaybackSession 时没有比较请求上下文与当前绑定。新绑定发生后旧响应仍可能应用。`finally` 同样要验证 request token，避免旧请求把新请求的 inFlight 清掉。
2. `RemotePlaybackController.resolveRemoteSchedule:257-305` 的远端回调执行 upsert + action.apply，未校验最新 session/终止代次，且后台线程读取 activeScreenNumber。必须在出发时固定 scope，回来时再验证，不能仅依赖取消网络请求。
3. `ScreenPlaybackController:92-107` 对同 session 不增版本直接返回（终态例外）。不能据需求文档推断已有“同版本本地状态修复”完整实现，需将本地退出后相同 PREVIEW 提示用例交协调者确认。
4. 同方法:78-85 在 null session 时只在存在 pending 标记时返回课表，其他情况不清当前播放。未知非终态在 :206-226 也可能进入非 PREVIEW、非 PAUSED 的运行路径。新增未知状态拒绝/空 current 基线用例，确认差异后在新实现修正，不用粗暴的 default RUNNING。
5. selectorPanel 可见性控制 checksum、pairing presence、current、sync 回调；双 Activity 中该 View 不存在，必须改为明确 binding/navigation 状态，不能改成 null check 后悄悄停同步。
6. `KeepAliveService` 自己的 inFlight 与 Activity 心跳互不知情；MQTT singleton 也不包含 session/sync/clock 所有权。只把 mqttManager 改成单例不足以满足“单 runtime”。

这些是静态风险和行为差异，不是已经实机复现的故障。修复顺序和最终 semantics 需协调者批准，不回改旧项目。

## 最小串行与恢复合同

```text
所有入口 -> RuntimeDispatcher（单线程） -> 领域状态变更 -> Effects
HTTP/下载/校验 -> 有界工作池 -> Result(context) -> RuntimeDispatcher
context = bindingGeneration + package/checksum + requestSequence
播放回调额外带 sessionGeneration + mediaBindingGeneration + hostToken
结果不匹配 => 丢弃，不写缓存索引/课程状态，不触发播放
同步完成 => 请求最新 current，不运行旧 start/preview 闭包
宿主 attach/detach => 只改变订阅/渲染，不重建 runtime 或连接
```

Application/bridge/Service 获取同一个 owner 提供的 runtime；不要为多个 Flutter engine 创建多个 runtime。runtime 不长期持有 Activity，导航端口只有短生命周期绑定；旧 client detach 只删除自己的订阅。新进程生成新的 runtimeInstanceId，revision 在本实例单调递增，Flutter 只投影。

## 放行测试（待编写/执行）

| 关联需求 ID | 必须断言 |
| --- | --- |
| SESSION-03/04/08 | 慢下载后终止、切绑定后迟到 current、课程 load 迟到都不能恢复旧课程；旧 finally 不清新请求锁 |
| SESSION-02/06/09 | 重复/倒序版本、同版本但本地偏离、null/ENDED/TERMINATED/未知状态分别有独立预期 |
| TIME-01..04 | RTT 校正、wall clock 跳变、暂停边界、进程重启 anchor 不复用；保留毫秒精度 |
| BRIDGE-02/03、LIFE-01 | 多次 attach、旧 detach、配置重建后 runtime/client 数量均为 1，只有一套 heartbeat/checksum scheduler |
| PLAYER-02、LIFE-02 | detach 后迟到 prepared/error 不 start、不改新 View；返回后从 clock 恢复，不归零 |
| LIFE-03 | Flutter/Native 两个前台宿主共用可见性统计；播放页不被 Service 误拉回 Flutter；受限后台拉起明确失败 |

上述新增测试不是已有 72 项的别名，不可用 38 项 Gate 1 通过替代。当前仅给出定位与拆分责任，源码未编辑。
