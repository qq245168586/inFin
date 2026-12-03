# REQ-20261129-backend-microservices-mysql: 后端微服务与 MySQL 迁移

> 2026-12-03：用户将数据库改为 PostgreSQL。本文 MySQL 技术选型已被
> [PostgreSQL 需求](REQ-20261203-backend-postgresql.md) 替代；业务边界和完整 E2E 完成目标继续有效。
> 下方历史 MySQL 测试不代表 PostgreSQL 已验证或上线。

## Status

- Status: In Progress
- Owner: 待评审后确定
- Created: 2026-11-29
- Updated: 2026-12-03
- 当前阶段：公开单仓已集成请求契约、离线迁移演练、APK 只读影子与安全修复；目标微服务和完整业务 MySQL 未落地，未生产切库。本文档集成本身不执行部署或迁移。
- 架构与图：[后端微服务设计](../architecture/backend-microservices-mysql.md)
- 数据安全与实施：[MySQL 迁移及回滚](../architecture/backend-mysql-migration.md)
- 现状入口：[代码地图](../CODEMAP.md)
- 实施验收：[2026-11-29 阶段记录](../architecture/backend-migration-acceptance-20261129.md)。历史临时目录测试不代表当前最终提交已验证；GitHub workflow 已集成，但 hosted CI、环境保护配置及生产发布尚未验收。
- CI 与制品：[GitHub Actions](../../tools/migration/github-actions.md)；发布边界：[仅 JSON 兼容交付](../../tools/migration/backend-delivery.md)。

## Requirement Summary

### Completion Contract (2026-12-03)

用户再次明确：目标是完整 MySQL 微服务，不是 Flutter APK，也不是 JSON 兼容包。
本任务只有在业务 MySQL 读写、独立服务、事务消息、迁移恢复和最终制品 End-to-End
全部验收后才能结束；离线导入、单元测试、112 路径命中均不能替代最终验收。
保留现有公开 API、Cookie、旧 APP 和 MQTT 协议，当前实现不得修改生产权威数据源。

实施顺序和退出条件：

1. 异步存储/服务边界、MySQL 事务基础、课程包真实关系存储和 outbox；先测试再实现。
2. 身份、课程/排课、场馆控制、设备、资源各域 repository 接入，消除运行路径 JSON 写入。
3. 独立服务启动和兼容网关，最小权限 schema；控制消息仅由提交后的唯一发布通路发送。
4. 实际制品启动的隔离 E2E：各端登录/续期、CRUD、切包、复制排课、设备绑定、
   预览/开始/终止、媒体下载、诊断；增加依赖失败、并发、重启读回和回滚验证。
5. 真实快照迁移逐字段/资源校验、最终提交 CI、制品哈希及运行说明，之后交用户测试。

当前新增基础模块未接入所有业务时仍标 In Progress，不以这些模块存在宣布微服务完成。
2026-11-29 JSON 发布的配置/恢复门禁已关闭，见兼容发布报告；它没有关闭上述 MySQL 门禁。

将当前后端按课程、教练控制、管理、TV/APP 接入、设备管理等业务职责拆为可独立部署的服务。业务主数据迁移到 MySQL，明确场馆、课程包、账号、设备、动作、课程和排课的关系。完整迁移现有数据，保持已经发布的 Web、Android、Flutter TV、Coach iOS 客户端所依赖的 HTTP/MQTT 协议兼容，不要求用户为了本次后端迁移安装新包。

“课程端、教练端、管理端、APP”是业务入口，不代表四份独立的课程数据。课程只有一个写入负责人，其他服务通过接口读取。暂按 APP 包含 TV 客户端理解；Coach iOS 复用教练服务，若另有会员 APP，需要单独补接口清单。

## Background

### 已检查的现状

| 依据 | 当前实现与结论 |
| --- | --- |
| `apps/server/package.json`、`src/data/database.module.ts` | 已使用 NestJS；DatabaseModule 装配 StoreGateway，不等于已经使用关系数据库。 |
| `apps/server/src/data/json-store/core.ts` | 主数据由 `INFINI_DATA_ROOT/db.json` 和进程内 state 管理。加载时仍有归一化和派生数据副作用；seed 仅接受显式有效配置，不能作为离线导入入口。 |
| `src/data/json-store/browser-session-store.ts` | Browser Cookie 会话与旧会话共存在 `state.authSessions`，不是另一套已确认的 MongoDB 会话库。 |
| `src/interfaces/http/compat-request-handler.ts` | 旧接口、客户端兼容逻辑已经有统一入口，应该保留此边界，不把兼容判断散落到各服务。 |
| `src/services/tv-control.ts`、`apps/mqtt-client/src/server.js` | 已有 HTTP 到 MQTT 的发布模块；控制 topic 使用 QoS 0，session topic 使用 QoS 1，均不 retain。 |
| `src/data/json-store/schedule-store.ts` | 一条 schedule 关联一个课程和一个课程包，包含 beginTime；不是按场馆复制一份完整课程。 |

以上为代码边界。既有只读生产核查记录指向 JSON 数据源，但不是本次重新核查线上，也不替代最终发布时对版本、目录、权威数据源的确认。历史沟通提过 MongoDB，不能据此编写未经证实的 MongoDB 导入或把两份数据简单拼接。

### 已集成的离线与安全工作

- APK 文件访问拒绝路径穿越、畸形编码和符号链接替换；影子服务拒绝畸形 URL，真库用例验证两表 SELECT-only 账号不能写入、建删表或读取其他业务表。
- 迁移例外需与快照和时间边界绑定的逐项审批 manifest；台账绑定审批摘要/策略版本；`eligible` 仅表示允许离线演练，`productionEligible` 始终为 `false`。
- Basic 必须显式配置；seed 不使用脱敏占位值、不覆盖现有账号摘要/会话；MQTT 必要配置缺失或无效时失败关闭。只保留显式回环测试匿名模式，不提供生产匿名兜底。
- 这些模块和测试不替代业务 MySQL 事务、唯一写入者、消息顺序、资源恢复或旧包真机验收。详细入口及 hosted CI 当前缺口见阶段验收记录。

### 当前主要风险

- 多个微服务不能继续各自在内存中加载并写同一个 `db.json`，否则会相互覆盖。
- 拆服务会增加网络失败、跨服务一致性、部署和观测成本，并不自动让系统更快。
- 只改数据库而丢失 Cookie 会话、媒体文件、MQTT ACL 或课程 checksum，同样会影响已安装客户端。

## Goals

1. 形成独立职责和单写入者的后端服务，各自仅访问获授权的 MySQL schema。
2. 关系建模覆盖场馆、课程包、设备绑定、作者、类型、课程、模板、排课及播放会话。
3. 迁移现存全部业务记录和关联，保留历史排课、既有 ID、资源地址和登录状态。
4. 网关保留外部 HTTP 契约；MQTT 保留外部 topic、payload、QoS、retain 和认证契约。
5. 课程包切换先提交持久化状态再通知；播放仍由 current session 收敛。
6. 建立可演练的迁移、验证、回滚和 TDD 门禁，之后才允许切生产。

## Non-goals

- 不改各端页面、不重写 TV 播放器、不改变课程脚本和训练时长算法。
- 不顺带更换公网域名、客户端 URL、证书、Cookie 名称或 MQTT 协议版本。
- 不把新增 TV ready 握手作为旧客户端开始课程的必需条件。
- 不默认引入 Kubernetes、Kafka、跨库 XA 或分布式分片。
- “分表”本次指按业务实体建关系表，不是先做按月份/场馆的物理分片。
- 不在此阶段删除旧数据、不合并历史同名动作、不自动清理未来排课。

## Related Existing Requirements

| Document / Feature | 必须保持的规则 |
| --- | --- |
| [Request/Store 重构](REQ-20260621-server-request-compat-store-refactor.md) | 兼容集中于 request 层，按业务组织 repository，不回到巨型文件或 chunks。 |
| [分端 Cookie 会话](REQ-20261111-browser-sessions.md) | Course/Admin/Coach/Ops 会话隔离，模拟器复用 Course；503 不当作未登录。 |
| [课程包切换](REQ-20260619-coach-course-package-switch-settings.md) | 当前课程包持久化，数据库成功后再通知 TV；读取接口按当前包返回。 |
| [测试包全局访问](REQ-20260719-test-package-global-access.md) | GLOBAL 测试包跨包读写，但不自动改变原资源的课程包归属。 |
| [轻量周课表](REQ-20260625-course-week-schedule-light-api.md) | 按日期查周；无日期用服务端北京时间本周；课表不带课程脚本。 |
| [复制指定周排课](REQ-20260618-copy-specific-week-schedules.md) | 允许复制到本周剩余日期，过滤已删除课程，已有排课先确认覆盖。 |
| [Current Session](REQ-20260626-tv-current-session-sync.md) | MQTT 提醒，current 决定状态；终止优先；保留时钟差校正。 |
| [本地视频](REQ-20260714-tv-local-video-only-playback.md) | 物理屏 2/4 不下载 MP4；视频从本地播放，开始课程不重复下载。 |
| [媒体传输](REQ-20260715-tv-media-delivery-protection.md) | Range、ETag、缓存、X-Accel 卸载不得退化为多级 Node 转发视频。 |
| [Pod 时长](REQ-20260719-pod-ending-duration.md)、[SWITCH](REQ-20260719-switch-pod-ab-round-rotation.md) | Pod 独立时长、loopCount 及显示字段语义不变。 |
| [TV 诊断](REQ-20260826-tv-diagnostic-log-upload.md)、[OSS 日志](REQ-20260730-oss-access-log-retention.md) | 诊断文件保留 10 天；OSS 访问日志保留 30 天，均不误删媒体。 |

## Impacted Apps

| App / Component | Change Type | 边界 |
| --- | --- | --- |
| `apps/server` | 主要改造 | repository、事务、服务拆分、兼容网关、认证透传、数据迁移与审计。 |
| `apps/mqtt-client` | 主要改造 | 演进为单一 MQTT 分发服务，接收事务事件；外部 Broker 协议不改。 |
| 新 device-service | 新业务服务 | 设备、物理屏位、绑定、解绑、心跳与升级任务；不负责课程脚本计算。 |
| `packages/shared` | 契约整理 | HTTP DTO、错误码、状态、topic 模板、事件常量；不放数据库实体。 |
| `apps/course-web` | 兼容回归 | 原则上无功能改动；编辑、类型、媒体、周课表、复制与模拟器回归。 |
| `apps/coach-web`、`apps/coach-ios` | 兼容回归 | 登录、切包、课表、预览、开始、结束及重试不变。 |
| `apps/admin-web` | 兼容回归 | 原接口管理账号、场馆、订阅课程包、设备及版本，不直连 MySQL。 |
| `apps/tv-android`、`apps/infini-tv-flutter` | 旧包验证 | 不强制发新包；校验真实旧包解析、会话、时钟、媒体及绑定。 |
| `apps/websimulator` | 兼容回归 | 单课加载、Course Cookie、视频缓存、播放与日志上传。 |
| `apps/ops-web`、`apps/download-web` | 观测/下载回归 | 保留日志查询与 APK 下载；增加微服务观测入口另行实现，不影响已有页面。 |
| 部署/备份 | 新增 | MySQL、内部网络、最小权限、迁移门禁、恢复演练；不得影响同机其他系统。 |

## Data And API Impact

### 数据

- 新建 MySQL 关系表；外部 ID 原样保留，不把旧数字 ID 一律替换为字符串 UUID。
- 课程和排课同服务；场馆课程包绑定、当前课程包和播放会话同一控制服务，关键事务不跨服务。
- 作者保留账号引用与历史名字快照；删除账号不能连带删除课程。
- 核心关系入列/表，嵌套 CourseScript 保留版本化序列化文档，避免顺便改脚本结构。
- 媒体、APK、诊断文件不整包塞进 MySQL；迁移清单包含它们，但二进制继续放文件/对象存储。
- 字段映射与外键见 [迁移文档](../architecture/backend-mysql-migration.md)，不是生产 DDL。

### 接口

| 接口族 | 内部归属 | 外部兼容要求 |
| --- | --- | --- |
| `/api/meta`、`/api/editor/bootstrap` | 网关按需聚合 | 保留所有现有开关、过滤与兼容兜底；不扩大默认返回体。 |
| `/api/courses`、`/api/actions`、类型/模板、`/api/schedules/*` | course-service | 参数、响应、权限、排序、删除/复制语义不变。 |
| `/api/admin/course-packages` | course-service | 管理端入口保留；包目录和显式课程列表在同一服务提交。 |
| `/api/browser-auth/*`、旧登录/续期和用户信息别名 | platform-service | Cookie 属性、CSRF、Token、分端会话及错误语义不变。 |
| `/api/admin/venues/*`、`/api/coach/*course-package*` | platform + coach-service | 管理入口不等于存储所有权；切包及绑定由同一控制域提交。 |
| `/api/tv/playback-sessions/*`、控制/课程计划 | coach-service | session/command 标识、当前状态、时间字段和重入策略不变。 |
| `/api/tv/daily-*`、`/api/tv/schedule-bundle` | tv-api-service | 保留按场馆/屏幕解析的课表及 checksum，不要求新增请求参数。 |
| `/api/tv/screens/*`、`/api/admin/tv-devices/*` | device-service | 旧设备身份、pair/binding 凭据、物理屏位与错误格式不变。 |
| `/api/media/*`、上传、缩略图、app-packages、diagnostics | asset-service + Nginx | 下载路径、授权、Range/缓存、日志保留及 APK 签名不变。 |
| MQTT WSS / topics | Nginx + Broker + mqtt-dispatch-service | 不是把 MQTT 转成 REST；保留原连接入口和订阅协议。 |

上述为分组清单，实施前必须从实际路由注册、各客户端调用和发布包中生成完整 contract manifest；不能把这张表当作全量接口清单。

## Implementation Sketch

```text
旧 HTTP 请求
  -> Compatibility Gateway：识别原路由/客户端、认证、生成内部请求上下文
  -> 对应服务：校验资源归属和权限、执行业务
  -> 本服务 MySQL 事务：业务行 + outbox 同时提交
  -> Compatibility Gateway：映射为原 HTTP 响应

outbox relay
  -> 按场馆有序领取；验证事件是否仍有效
  -> MQTT 分发服务：套用原 topic/payload/QoS
  -> TV：沿用 current session、时间校正与本地资源逻辑
```

开发顺序：先固化旧行为测试，再用 MySQL repository 替换存储，最后拆进程。目标是微服务，过渡期允许保持单进程，以免同时引入两类故障。

## Risks

| 风险 | 防线 |
| --- | --- |
| 迁移遗漏关系、课表或 Token | 原始只读快照、全表逐条映射、关联核验、旧客户端合同测试；异常未解释不得切换。 |
| 切包与开始课程竞态 | 同一服务/数据库内对场馆控制行加锁，绑定、active package、session 统一版本检查。 |
| 网关/服务异常导致集体退出登录 | 依赖故障返回 5xx，不伪装 401；禁止缓存跨用户/跨端认证结果。 |
| MySQL JSON 序列化改变 checksum | 保留兼容序列化路径、脚本原序及协议摘要回归，不能直接哈希 MySQL 输出。 |
| 延迟 MQTT 让 TV 重新开始旧课 | 事件过期与当前状态复查、场馆顺序、单发布者；终止后不重放旧 start。 |
| 服务拆太细压垮现有服务器 | 测量连接池总和、进程内存和故障延迟；分阶段拆，不一次启动无限连接池。 |
| 回滚覆盖 MySQL 新写入 | 区分切换前/后回滚；新写入后优先回滚应用，禁止直接还原旧 JSON。 |
| 微服务一个故障拖全站 | HTTP 超时、有限重试、并发隔离；登录不依赖课程库，结束课程不依赖媒体服务。 |

## Acceptance Cases

固定 Case ID，后续必须绑定测试文件、fixture、输入、预期输出和运行报告。下列全目标验收仍是设计清单；已集成的局部契约/离线安全用例不能自动将这些业务场景标为通过。

| ID | 类型 | 操作与预期 |
| --- | --- | --- |
| MS-AUTH-01 | Happy | 同一浏览器同时登录 Course/Admin/Coach，交替操作和续期；互不退出。 |
| MS-AUTH-02 | Bad | 课程服务超时/503；已登录页面显示错误但不清会话，其他端仍有效。 |
| MS-CONTENT-01 | Happy | 中文/英文/俄文课程、动作、模板迁移后逐项对照，ID、作者、脚本和类型关系一致。 |
| MS-SCOPE-01 | Happy/Bad | Hybrid、12round 各自过滤；跨包同名允许，同包重复按旧语义拒绝；测试包全球访问不改变资源归属。 |
| MS-SCHEDULE-01 | Happy | 查有日期/无日期周课表；返回周边界、排序及摘要与旧系统一致，不含动作脚本。 |
| MS-SCHEDULE-02 | Bad | 复制含已删除课的过去周到本周，过滤过期日期和失效课；有排课提示覆盖，取消后零写入。 |
| MS-SCHEDULE-03 | Bad | 复制期间另一人改排课，确认版本失效时不得静默覆盖；按既有响应结构返回可识别错误。 |
| MS-CONTROL-01 | Happy | 切包后立即预览/开始，提交顺序一致；TV current、bundle 和实际课程属于正确包。 |
| MS-CONTROL-02 | Bad | 一屏同步慢时结束预览；该屏恢复后不能重放旧开始，时间基准仍由服务端校正。 |
| MS-CONTROL-03 | Bad | MQTT 分发中断再恢复；过期控制不补播，重复 session 通知不重建已正确运行的播放器。 |
| MS-DEVICE-01 | Happy/Bad | 绑定、解绑及同屏并发绑定；唯一占位规则一致；三逻辑屏仍对应物理 1/3/5，2/4 不下载 MP4。 |
| MS-MEDIA-01 | Happy | 旧 URL 请求 MP4 Range、缩略图与 APK；校验摘要不变、断点下载和缓存可用。 |
| MS-MIGRATE-01 | Bad | 注入孤儿引用、同包重复类型、损坏脚本；导入报告阻止切换，不静默丢记录/合并/换包。 |
| MS-MIGRATE-02 | Bad | 切换后新增排课再演练回滚；新增数据保留，不能恢复成迁移前状态。 |
| MS-LOG-01 | Happy | TV/API/播放器错误经旧接口上传，Ops 分类可查；10 天诊断与 30 天 OSS 保留不变。 |

## Deployment / Rollback

- 用户已允许停机并要求分阶段发布；当前因四项 P1 工程门禁未满足而不部署，不是缺授权。Workbench 无参数入口和 apply 本身均 fail-closed，仅保留 package-only；不得 ENV 解锁或直接调用内部草稿。CI 仅 hosted 验证、main 制品和人工审批，不能绕过阻断。MySQL 切换按 [迁移阶段及门禁](../architecture/backend-mysql-migration.md) 独立执行。
- 当前线上仍依赖旧源码的 Basic/MQTT 默认值，必要显式配置缺失；发布前必须在服务器受保护配置中保留当前有效值并核验兼容性，禁止直接部署显式配置版。只读核查没有输出秘密或修改线上，详见阶段验收记录。
- 不承诺无维护窗口：JSON 数据源缺少现成 CDC，建议预约无进行中课程的短时写冻结，长度由演练测出。
- 不按随机请求比例双写旧/新存储；同一业务域只有一个有效写入者。
- 数据库采用 expand/contract，不在首轮删除旧字段；schema 迁移由单独任务执行，不让每个服务启动自动改表。
- 已发布客户端不强制升级；需要客户端改动才能通过的条目应阻断本次兼容发布，另立需求。

## 待评审决策

1. APP 范围是否就是 TV + Coach iOS，还是还包括会员 APP？本稿采用前者。
2. MySQL 使用现有 ECS 私网实例还是托管 RDS？建议生产优先评估 RDS 备份/恢复成本，尚未采购或配置。
3. 用户已允许停机，但仍需演练确定冻结范围、维护窗口和恢复步骤；这不等于授权任意发布或跳过数据/鉴权门禁。若后续要求零停写，需要另行设计可靠变更日志。
4. 服务边界是否接受“课程与排课同域、课程包绑定与播放控制同域”？这是本稿保证关键事务的核心选择。

## Documentation Updates

- [x] 需求稿及架构/迁移设计。
- [x] 需求索引标记 In Progress / 离线阶段。
- [x] 代码地图区分 JSON 运行边界、已集成离线模块和未来服务规划。
- [x] 记录 APK/影子 SELECT-only、逐项审批 manifest、Basic/seed/MQTT 安全实现入口；不虚构最终测试结果。
- [x] 策略测试已接入；root coverage 完整 9/9、final backend 退出 0，后续双入口 release gate 2/2 分别留证。
- [x] 影子 TCP 配置适配完成，配置正反例/socket 真库 4/4；真实 TCP 未运行，不代表 hosted 通过。
- [ ] 主代理补最终 GitHub CI/提交报告；四项 P1（实际配置、认证 MQTT health、审批制品绑定、完整恢复）全部验证前保持发布阻断。
- [ ] 生产只读快照逐字段/资源核对、完整恢复、容量与旧包验证。
- [ ] 业务 MySQL repository/事务、唯一发布者、分域拆分与正式切换验收。
