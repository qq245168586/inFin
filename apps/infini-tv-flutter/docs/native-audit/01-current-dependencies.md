# 1. 当前 Java 继承链与依赖图

本文件所有源码路径以 `/Users/chenruixin/Documents/project/ai infini/apps/tv-android/app/src/main/` 为根；`J` 表示 `java/com/infini/tv/`。行号是类声明行。箭头 `A -> B` 表示 A extends B，不表示成员委托。

## Activity 完整继承链

```text
MainActivity:70
 -> MainActivitySettingsPlanController:72
 -> MainActivityCoursePlanController:17
 -> MainActivityTrainingLayoutController:72
 -> MainActivityTrainingCardRendererController:20
 -> MainActivityTrainingTimelineController:71
 -> MainActivityTrainingStateController:69
 -> MainActivityReadyResponsiveController:69
 -> MainActivityHorizontalProgressController:69
 -> MainActivityHorizontalWorkTimelineController:10
 -> MainActivityPreviewTransitionController:73
 -> MainActivityWaterfallPlaybackController:73
 -> MainActivityHorizontalScheduleController:70
 -> MainActivityScheduleUiController:69
 -> MainActivityRemotePlaybackController:70
 -> MainActivityScreenPlaybackController:75
 -> MainActivitySessionInfrastructureController:69
 -> MainActivityInstallerAndAudioController:69
 -> MainActivityPairingAndUpdateController:69
 -> MainActivityLifecycleController:75
 -> MainActivityBase:74
 -> MainActivityContracts:69
 -> MainActivitySettingsContract:69
 -> MainActivityTrainingContract:69
 -> MainActivityWaterfallContract:70
 -> MainActivityPlaybackContract:69
 -> MainActivityLifecycleContract:69
 -> androidx.appcompat.app.AppCompatActivity
```

共 27 个项目内类，包含 6 个名为 Contract 的抽象类。它们不是接口，也不是可独立实例化的 controller。MainActivity 本身基本是空入口；抽象方法声明使下层方法可以调用继承链后部的实现，共享 `MainActivityBase` 的可变字段。包内可见性和 protected 调用是跨文件隐式耦合，移动文件目录并不会消除耦合。

## 运行依赖图

```text
Android Application
  InfiniApplication.onCreate:8 -> TvDiagnostics.initialize
    -> DiagnosticEvent / Outbox / UploadPump / CrashHandler
    -> DiagnosticUploadClient -> ApiClient -> OkHttp

Launcher / BootCompletedReceiver.onReceive
  -> MainActivity (Manifest: singleTask, configChanges)
      LifecycleController.onCreate:78
        -> new TvScriptRepository(this) [内部转 application context]
        -> TvMqttManager.getInstance(..., Activity 捕获 Listener)
        -> MQTT connect / 网络监控 / KeepAliveService.start
        -> activity_main.xml 全页面 findViewById
        -> SoundPool / 配对 / 课表同步 / 心跳
      MQTT + 网络事件 + heartbeat sessionOutdated
        -> SessionInfrastructureController.requestCurrentPlaybackSession:517
        -> Repository.loadCurrentPlaybackSession
        -> ScreenPlaybackController.applyCurrentPlaybackSession:76
        -> RemotePlaybackController.resolveRemoteSchedule:257
        -> 会话/时钟字段 + 原生渲染
      RemotePlaybackController.syncTodaySchedule:423
      HorizontalScheduleController.syncHorizontalCourse:156
        -> Repository.syncTodayBundle -> MediaCache / JSON 解析 / 本地媒体
        -> 完成后重新 requestCurrentPlaybackSession
      Base.playbackTicker:97 -> HorizontalScheduleController.refreshPlayback:379
        -> ready / warmup / training / cooldown / finish
        -> TrainingState + TrainingTimeline + TrainingLayout 内实际决策
        -> CardRenderer / Waterfall / PreviewTransition / HorizontalProgress
        -> VideoView(MediaPlayer) / RingProgressView / SoundPool / res
      Base.dispatchIntent:325 -> TvReducer -> TvViewState (部分展示状态)

KeepAliveService [独立 Android 组件，不在 Activity 继承链]
  -> 自己 new TvScriptRepository:75
  -> checkMainActivity:156 -> dispatchRecoveryHeartbeat:186
  -> launchMainActivity:172 / 通知 PendingIntent
  -> ActivityBase 的 prefs 符号和自己的身份生成逻辑

TimelinePlanner -> CourseScript / PlaybackStep / SwitchPodSequence
  [可单测，但当前 main 源码中无 Activity 调用]
TrainingProgressCalculator -> CourseScript
  [实际被 HorizontalWorkTimelineController:13/40/44/48 调用]
```

`activity_main.xml` 同时包含 selector、课表、播放、设置、更新、计划、结束界面。播放不是一个可直接拿出的 Fragment 或单独 layout。`LifecycleController:276` 之后集中绑定这些视图，`ReadyResponsiveController.applyResponsiveLayout:188` 也同时调整普通页和播放页。

## 另外两条继承链

```text
TvScriptRepository:50
 -> TvScriptRepositoryTrainingParser:50
 -> TvScriptRepositoryCourseParser:50
 -> TvScriptRepositoryHttpTransport:50
 -> TvScriptRepositoryMediaCache:52
 -> TvScriptRepositoryAppPackages:50
 -> TvScriptRepositoryCoreApi:52
 -> TvScriptRepositoryBase:50
 -> TvScriptRepositoryContracts:50
 -> TvScriptRepositoryTrainingContract:50
 -> TvScriptRepositoryCoreContract:50
 -> TvScriptRepositoryTypes

TvMqttManager:21
 -> TvMqttMessageManager:19
 -> TvMqttClient:22
 -> TvMqttManagerBase:19
 -> TvMqttManagerContracts:19
 -> TvMqttManagerContract:19
 -> TvMqttManagerTypes
```

Repository 的 parser 仍继承 Android Context、文件根和网络功能，不能因名字叫 Parser 就整个归为纯 Java。CoreApi:66-80 创建静态 HTTP client/API client；MediaCache:61 的 synchronized 锁仅覆盖同一 Repository 实例，不等价于进程内跨实例下载去重。MQTT 有 sharedInstance，但只有一个可替换 Listener；第二个 Activity 的 getInstance 会覆盖第一个 Listener，不等于完整 runtime 已存在。

## 实际依赖与构建基线

旧工程：Gradle 8.7、AGP 8.5.2、Java source/target 17、compile/target SDK 34、minSdk 26、版本 1.0.77 / 77。应用只有 `:app` 模块。

| 依赖 | 当前用途 | 可否随纯规则迁移 |
| --- | --- | --- |
| AppCompat 1.7.0、Material 1.12.0 | Activity、主题和视图 | 否，留 Android 播放/宿主 |
| ZXing core 3.5.3 | 配对 QR bitmap | 否，非播放内核依赖 |
| OkHttp 4.12.0 | API、下载、诊断传输 | 适配层；规则测试不应要求网络 |
| Paho MQTT 1.2.5 | MQTT 连接、订阅和消息 | 适配层；消息策略先拆出来 |
| Android org.json；测试 org.json 20240303 | JSON 解析/诊断载荷 | JVM parser/outbox 需显式测试实现 |
| JUnit 4.13.2、JaCoCo 0.8.12 | 旧 JVM 测试/报告 | 可保留方法与断言；不是设备覆盖 |
| Android VideoView、MediaPlayer、SoundPool | 多路播放、声音 | 不更换框架；真实释放与性能必须实机 |

旧构建 `unitTests.returnDefaultValues=true`，可掩盖 Android stub 调用；不能把其绿灯直接解释为 JVM 无 Android 依赖。旧 release 也使用 debug signing；不得作为新项目发布签名方案。新仓库已有骨架使用不同工具版本，见第 5 份文档，不覆盖回旧模板。
