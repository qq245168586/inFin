# 5. P1 测试盒子最小 bridge 往返路线

状态：路线评估，未构建、未运行桥接、未接设备、未安装。最小往返仅是 P1 的第一条技术证据，不能代表需求里的完整 P1（整页、多路、释放、性能）通过。

## 已知工具链与当前协调边界

- 用户确认 Flutter 3.29.2 / Dart 3.7.2、Android SDK 34/35、JBR 可用；新 Flutter 骨架已生成，不再执行 flutter create。
- 只读骨架快照：Pigeon 22.7.0、AGP 8.7.0、Gradle 8.10.2、Kotlin Android plugin 1.8.22、Java/Kotlin target 17、minSdk 26；namespace/applicationId 为独立新应用。Flutter 本地缓存与上述 SDK 版本一致。
- JBR release 文件为 JDK 21.0.5；Java 编译目标 17 不等于 Gradle 实际 JVM 17。协调者已建 JDK17 Java library，需由其统一 toolchain 检测/选择，不能擅自修改共享 JDK/Flutter SDK。
- 用户最新确认：`native/tv-core/build.gradle.kts` 已由协调者创建，使用 java-library / JDK17 / JUnit4.13.2 / JaCoCo0.8.12，映射 Android `:tv-core`，生成 sources 为 `contracts/generated/java`。本审查不复核或修改新增构建文件。
- define gate 尚未完成。38 项规则迁移、runtime、bridge、播放宿主必须按层批准；下面命令和顺序都是将来授权后的协调者操作建议，本轮没有执行。

## 先把“往返”定义清楚

最小 bridge 往返：Dart 通过同一版本 Pigeon 生成的 HostApi 调用 `getSnapshot()`，Kotlin adapter 返回 fake runtime 快照，Dart 验证同一个 runtimeInstanceId 和 revision。不能用 Dart 自己构造返回值、mock MethodChannel 或仅 native 单测称为真桥接。

最小页面往返：在上一条通过后，Dart 发出已批准的打开意图，前台 Flutter host 启动非导出 NativePlaybackActivity，原生返回键 finish 回 Flutter，再 getSnapshot，实例 ID 不变、revision 不倒退、没有 terminate/网络/下载副作用。首次可为空测试宿主；必须标注“宿主试验页，未复用完整播放”。

如果只批准一个请求/响应，不扩展双向回调或完整播放；若要求验证原生到 Dart 事件，则另测 onRuntimeChanged，不把 HostApi 的 response 当成 FlutterApi 回调已测。

## 最小装配与构建顺序

1. **前置 Gate**：协调者确认 define 生成/验证通过，保留当前工具版本和 lock；批准 Gate 1 的 38 项与 sources 清单。原生任务只写 `native/tv-core`，不动构建配置、协议或 Flutter。
2. **Gate 2**：核心纯 Java runtime facade + fake ports，单实例/串行/快照契约测试先行；不实例化旧 ServerConfig、Repository、MQTT manager、TvDiagnostics 默认上传器或 KeepAliveService。真实传输尚未授权时不接入。
3. **桥接协议先定**：协调者/协议 owner 在独立 plugin package 的 Pigeon schema 定义最小 RuntimeSnapshot（instanceId、int64 revision、明确枚举和必要可空字段）、CommandResult 和 getSnapshot/requestOpenPlayback。测试夹具使用匿名本地数据；不含 token/header/绝对媒体路径/完整脚本。若使用专用 roundTrip probe，须标为 test-only 且不带入正式业务 facade。
4. **生成并编译**：固定 Pigeon 22.7.0（当前骨架声明，不自动升级），Dart/Kotlin 来自同一次生成；生成物放批准路径，不手改。先 `flutter pub get`，再在包含 schema 的 package 内运行锁定配置的 `dart run pigeon ...`，明确 input/output/package 参数。协议未定时不能猜一个命令参数就宣称可直接构建。
5. **Android 装配**：app 依赖 core/playback 和桥接 plugin；bridge 只依赖 core facade，不依赖具体播放 Activity，PlaybackNavigator 由 app 注入。core 无 Flutter/Android；playback 无 HTTP/MQTT；Manifest 用准确完整类名注册播放 Activity，`exported=false`、同进程、非 launcher。不要复制旧 singleTask/CLEAR_TOP 行为后清掉 Flutter 返回栈。
6. **插件生命周期**：FlutterPlugin onAttachedToEngine 注册 HostApi/getSnapshot；ActivityAware 只提供可撤销前台 launch host。两种 detach（含 config changes）清理 binding，不能关闭 runtime；engine detach 注销该 messenger 的 handler/subscription。UI/启动调用回主线程，I/O 不阻塞通道。
7. **无设备门禁**：由协调者运行现有脚本或等价步骤：define 校验 -> `:tv-core:test` 和 JaCoCo -> Dart analyze/test -> Pigeon 重生成差异检查 -> Android app debug 编译/lint -> `flutter build apk --debug`。在新项目 Android 目录执行 Gradle；不能使用旧工程 wrapper/cache/sourceSets 当构建输入。
8. **明确设备授权后**：核对测试盒子 serial、API、ABI、分辨率/density、可用空间、测试 APK hash/包名和日志脱敏。仅安装独立 debug 测试包；所有 adb 操作显式 `-s <测试设备>`。本轮无设备授权，不执行发现、连接、force-stop、安装或启动。
9. **真桥接烟测**：设备中启动 Flutter integration_test，先 getSnapshot roundtrip，再（若批准）一次打开/返回，最后再取快照。Native Activity 部分由 Android instrumentation/UI Automator 断言，不能期待 Flutter widget finder 看见原生 View。

Pigeon 生成可类型化消息，但两端仍需版本一致、错误校验与线程约束，依据 [Flutter platform channels](https://docs.flutter.dev/platform-integration/platform-channels) 和 [Pigeon 官方说明](https://pub.dev/packages/pigeon)。Activity binding 在 detach 后失效，必须清理引用，依据 [ActivityAware API](https://api.flutter.dev/javadoc/io/flutter/embedding/engine/plugins/activity/ActivityAware.html)。这里是在现有需求上提出装配路线，并非官方保证此工程已兼容或可构建。

## P1 最小测试输入与预期

以下是待批准测试设计，不重新分配 LEG ID，也不修改验收层台账。

| 场景/关联 ID | 输入和 mock | 预期与禁止副作用 |
| --- | --- | --- |
| 真 request/response，BRIDGE-01 | fake runtime 固定 instanceId/revision；代表性 int64 大于 32 位，中文/俄文/nullable 字段 | Dart 收到与 native fixture 一致值，类型未丢失；无业务网络 |
| 错误，BRIDGE-01/04 | 明确无效 screen/mode、未附着前台 host、fake 拒绝 | 明确 typed error/rejected，Future 结束；不默认 START，不自动重试危险操作 |
| 页面一次往返，LIFE-01 | 当前宿主前台、fake 可打开状态 | 一个原生 Activity；Back 回同一 Flutter 任务和焦点；实例 ID 不变；不 terminate |
| 重建/旧 detach，BRIDGE-03 | attach A、attach B、迟到 detach A | B 仍收到快照，runtime creation count=1；不新建 client/scheduler |
| 回调/快照乱序，BRIDGE-02 | 先注册回调再 attach，刻意逆序投递 revision | 只采用更新值；重新连接返回完整状态；未批准 callback 时此项记 not-run |
| 原生播放器释放，PLAYER-02 | 下一步使用授权本地素材，退出后触发旧 prepared/error | 不 start 旧视频、不改新页面、音效和 Surface 释放；空宿主不能算通过 |

每条先有失败证据再最小实现；fake 测试可证明命令没有触发网络 port，但“实际 MQTT 只有一个连接”仍需后续真实适配验收。记录实际执行、not-run、blocked，不能以一个 ping 成功勾完 BRIDGE-01..04。

## 必须保留的风险

| 风险 | 处理/放行条件 |
| --- | --- |
| 本地工具可用不等于依赖已解析/许可证/ABI 均满足 | 不在本轮跑会写缓存的 doctor/build；授权后独立验证 Pub/Gradle、Android SDK/NDK 要求、JVM/toolchain。当前构建状态为 not-run |
| 老 Flutter + 当前骨架 AGP/Kotlin/Pigeon 的组合 | 先用锁定版本编译生成物；失败后最小化定位依赖/编译 target，不顺手升级共享 SDK或复制旧 app.gradle |
| Java library org.json 与 Android 平台类 | 见第 3 份文档 compileOnly/testImplementation 方案，诊断 10 项可后置；第一批 38 项无此依赖 |
| 旧 default config 指向生产、诊断会自启动、Service 自动拉起 | P1 fake 根本不装配这些对象；release test 不依靠隐藏按钮阻止连接；不带旧 credentials、缓存/绑定/安装权限 |
| 包名隔离不等于 MQTT 场馆隔离 | 真服务阶段需要独立测试身份和场馆，另行授权；不能只换 applicationId 就连现场 |
| 普通 launcher 不代表所有 TV launcher 可见、遥控器可操作 | 测试盒子确认 launcher/Leanback 需求和焦点；不要为 smoke 任意开放 exported 测试入口 |
| Flutter engine 留存增加 PSS；多路 codec/Surface 限制 | 同盒子 6/8/10 路、可见视频真实推进、50 次往返、耐久对照。debug APK 仅 smoke，性能用 profile/release |
| 前台/后台拉起约束 | 最小试验从前台 Flutter 用户意图启动；后台和开机另测，不靠循环 startActivity 绕过系统限制 |
| 旧返回/结束语义混合 | LeavePlayback 仅导航；TERMINATED/ENDED/current empty 按批准策略处理，不默认给场馆发 terminate |

Android 对后台 Activity 启动有版本和场景限制，不能由 Application 单例保证拉起成功，依据 [Android Activity security](https://developer.android.com/guide/components/activities/secure-bal)。P1 默认不启动旧保活/开机组件，未来迁移需要单独的能力矩阵。

## 协调者交接

已完成：静态依赖审查、38/10/24 测试分组、runtime 准确位置、最小往返路线。未完成且未执行：define gate、38 项迁入、任何构建/测试/桥接/播放/设备验收。

下一步仅等待协调者：define gate 完成后批准本原生任务迁入第一批 38 项；限定 `native/tv-core`，沿用已建立构建和 `contracts/generated/java`，不再编辑构建文件。runtime/传输、桥接/播放、Flutter 页面由后续 Gate 独立批准；本审查至此结束。
