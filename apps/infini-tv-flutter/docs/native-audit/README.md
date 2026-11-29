# 原生层只读迁移审查

审查日期：2026-11-19。状态：审查完成，等待协调者分层批准；没有源码编辑权限。

## 范围与证据

- 只读来源：`/Users/chenruixin/Documents/project/ai infini/apps/tv-android`。
- 需求：`/Users/chenruixin/Documents/project/ai infini/docs/requirements/REQ-20261119-tv-flutter-native-rebuild.md`；沿用其关联 contract-feature-catalog 的 `LEG-*` ID，不另建编号体系。
- 唯一写入目录：`/Users/chenruixin/Documents/project/infini-tv-flutter/docs/native-audit/`。未改原项目、目标项目源码、构建配置、协议或测试。
- 原仓库 HEAD：`503ce5ae47802228cb4c6a4d2170ccb3d0b927fc`。审查开始时已有 CODEMAP/需求索引修改和两份未跟踪需求文档，均未处理。
- 原 `app/src` 174 个文件的审查指纹：`a390bf78f384115519d87ab554cd401ecea4728df3d9cd2e498a8eb9bb672b82`。算法：按相对原仓库路径排序，逐项 SHA256 输入 `path + NUL + 文件原字节 + NUL`。此指纹不是 APK hash。
- 静态扫描：27 个 `MainActivity*.java` 文件、11203 行；17 个测试类、72 个带 `@Test` 的方法，与需求台账逐方法对应。
- 没有执行 Gradle、Flutter、JUnit、设备命令、安装、网络业务请求、绑定、提交或发布；避免生成缓存或日志突破本轮写入范围。历史 build/report 不能作为本轮通过证据。
- 新仓库在审查期间由其他任务初始化，本文只读取了 README、Layer Gates、工程骨架和版本声明。其变化不是本审查所作；文档不批准或否决其他任务的操作。
- 不复制生产地址、凭据、实际场馆标识、绑定信息或敏感常量值。相关位置只登记文件/符号名；源码行号对应上述审查快照。

## 交付索引

1. [当前继承链与依赖图](01-current-dependencies.md)
2. [NativePlaybackActivity 最小风险复用](02-native-playback-reuse.md)
3. [纯 Java 迁移候选与 72 项测试映射](03-java-and-legacy-tests.md)
4. [单一 runtime 的字段与方法抽离位置](04-runtime-extraction.md)
5. [P1 测试盒子 bridge 最小往返路线](05-p1-bridge-route.md)

## 阶段交接结果

优先实施候选是第 3 份报告的第一批：11 个测试类、38 个方法，生产规则只依赖 JDK/内部模型；诊断核心第二批 10 项增加 org.json/文件依赖；其余 24 项暂留适配层。最终文档校验：72 个独立 LEG ID，源码方法零遗漏，与原 catalog 零错配；旧 app/src 指纹未变化，原仓库工作区状态与审查开始一致。

用户已确认协调者创建 `native/tv-core/build.gradle.kts` 并映射 `:tv-core`，使用 JDK17/JUnit4.13.2/JaCoCo0.8.12，生成 sources 为 `contracts/generated/java`。本原生任务无需修改构建文件；define gate 尚未完成，等待后续明确批准才迁第一批 38 项。04/05 已交付，停止进一步盘点与实施。

## 优先结论

| 级别 | 源码事实与迁移风险 | 审查决定 |
| --- | --- | --- |
| 阻断整链直接复用 | Activity 创建网络设施、销毁时断 MQTT 并清状态；Service 另有恢复心跳 | 不得将旧 MainActivity 子类化或改名后直接作为新播放页 |
| 阻断真实 session 接入 | current、课程加载的异步结果缺少完整绑定/请求代次守卫 | 先补竞态契约与失败用例，再在新仓库迁入；不回改旧仓库 |
| 阻断以旧单测代替内核验收 | TimelinePlanner 没有被当前 Activity 生产路径调用；TvReducer 是部分展示状态归约器 | 72 项保留，另补实际播放分支 characterization tests |
| 阻断生命周期放行 | 视频 onPrepared 可直接 start，训练视频清理主要 removeAllViews | 必须增加显式释放和绑定代次验证的测试，不把移除 View 当作已释放证据 |
| 阻断真实环境默认运行 | 旧构建默认生产环境；配置类含敏感配置符号；旧更新/自启不可照搬 | P1 默认纯 fake、本地测试素材，无真实网络和安装副作用 |

这里的“阻断”是后续迁移放行条件，不代表本轮尝试执行过这些路径。新仓库 Layer Gates 的批准权仍归协调者；本审查不启动任何下一层任务。
