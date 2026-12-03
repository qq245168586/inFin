# 后端微服务设计与交互图

> 2026-12-03 数据库选型改为 PostgreSQL；业务服务边界保留，数据库细节以
> [当前迁移设计](backend-postgresql-migration.md) 为准。下文 MySQL 证据为历史记录。

> 2026-11-29 · In Progress · 目标架构仍待实施，当前已集成契约、离线导入和 APK 目录只读影子模块，未完成业务 MySQL 写库或生产切换。入口：[需求与影响范围](../requirements/REQ-20261129-backend-microservices-mysql.md)；配套：[数据模型、迁移与回滚](backend-mysql-migration.md)、[阶段验收记录](backend-migration-acceptance-20261129.md)。

## 当前实现与目标边界

公开 GitHub 单仓 `qq245168586/inFin` 中，业务请求仍由 `apps/server` 的兼容入口和 JSON store 处理，`apps/mqtt-client` 仍是现有 HTTP 到 MQTT 发布进程。下文七个服务、独立 schema、事务 outbox 和唯一发布者是目标设计，不是已部署拓扑。

- 已集成的 `apps/server/scripts/migration/` 仅用于离线快照审计、逐项例外审批、隔离 MySQL 导入/读回；输出固定标记 `productionEligible: false`，不提供生产导入许可。
- `apps/server/src/services/asset-catalog/` 仅对演练库提供 APK 列表只读对照，JSON 接口仍返回权威结果；共享纯逻辑位于 `src/domain/app-packages.ts`。路径防穿越位于 `src/services/app-package-path.ts`，不是影子服务获得文件写权限。
- 已补充影子畸形 URL 拒绝、只读账号仅 SELECT 的真库测试、Basic 显式配置、seed 与 MQTT 缺失/无效配置失败关闭；这些安全修复不等于服务拆分、业务事务或 Broker ACL 迁移已经验收。
- [GitHub CI 使用说明](../../tools/migration/github-actions.md) 和 [JSON 兼容交付边界](../../tools/migration/backend-delivery.md) 已纳入仓库。工作流文件存在不等于 hosted CI 已通过，当前具体缺口见阶段验收记录。
- 用户已允许停机及分阶段发布，但实际配置、认证 MQTT 健康、批准制品绑定、完整恢复四项 P1 尚未满足。Workbench 无参数及 apply 双入口均早期阻断，仅保留 package-only；不是缺授权，不可用 ENV flag 或直接执行内部草稿绕过。

## 1. 设计结论

采用已有 NestJS 技术栈，目标为七个职责明确的服务和一个 HTTP 兼容网关。五个业务服务拥有数据，TV 接入负责只读组合，MQTT 分发负责外部通知及投递记录。先在受控部署环境中逐域落地，再按负荷决定是否分机器，不把“微服务”理解为必须立刻购买七台服务器。

管理端、课程端、教练端和 APP 的 URL 不需要跟着内部服务变化。公网仍只暴露既有 HTTPS/WSS 443 入口；MySQL、服务间 HTTP、Broker 管理端口不开放到公网。

### 服务所有权

| 服务 | 唯一负责的业务 | 不应负责的事情 |
| --- | --- | --- |
| platform-service | 账号、权限、分端会话、场馆档案、用户授权；对应管理端基础能力 | 不直接写课程、设备绑定、active package 或播放 session。 |
| course-service | 课程包目录及内容关联、动作、两类类型、课程、脚本、模板、排课、复制和课程摘要 | 不另存一份场馆播放状态，不读其他服务的表。 |
| coach-service | 场馆课程包绑定、当前包、课程计划/预览/开始/结束、唯一 current session | 不存完整动作库，不接管播放器。Coach Web/iOS 共用。 |
| device-service | 设备身份、物理屏位、绑定/解绑、配对凭据、心跳、升级/清缓存任务 | 不把心跳上报状态当作服务端 session 真值。 |
| asset-service | 媒体元数据、上传/缩略图、APK 目录、诊断文件索引和保留策略 | 不用 MySQL 存所有视频字节，不让 Node 逐级代理 MP4。 |
| tv-api-service | APP/TV 所需课表、checksum、bundle 的只读组合；旧接口输出适配 | 不再创建第二套课程、账号、session 权威数据。可从网关模块逐步独立。 |
| mqtt-dispatch-service | 原 mqtt-client 演进；统一 topic/ACL、发布、去重、审计 | 不自行计算课程状态，不与其他服务同时作为同一场馆的控制发布者。 |
| api-gateway | HTTP 路由、旧协议封装、认证接入、按需聚合、统一请求 ID 和超时 | 不持有通用 Store，不在网关继续堆全部业务。 |

**特意没有拆开的两个事务域：**

- 课程与排课同域：删除课程、清除对应未来排课、复制/覆盖可以一次本地事务完成；历史排课保留。
- 课程包绑定、active package 与播放 session 同域：管理端修改场馆绑定也要调用 coach-service；切包、解绑当前包与开始课程在同一场馆控制行上串行化。不能把 active package 放 platform DB、session 放 coach DB，然后用“两次 HTTP 都成功”假装事务。

场馆档案归 platform，课程包目录归 course；管理端可以管理它们，但通过各自接口。课程包目录与其显式 courseIds 内容关联同属 course，避免一次管理操作变成两处非原子写入。场馆/课程包对外既有删除语义不变，内部使用 tombstone 保留引用；跨服务停用/解绑走受控流程，完成下游引用检查前不物理清除。普通查询可以使用版本化投影，权限变更和关键控制命令不可只凭过期缓存授权。

## 2. 总体架构图

```mermaid
flowchart TB
  webClients["Course / Coach / Admin / Ops"] --> edge["Nginx 既有 HTTPS 443"]
  appClients["Android TV / Flutter TV / Coach iOS"] --> edge
  edge --> gateway["API Compatibility Gateway"]
  gateway --> platform["platform-service 管理与身份"]
  gateway --> course["course-service 课程与排课"]
  gateway --> coach["coach-service 场馆控制"]
  gateway --> device["device-service 独立设备管理"]
  gateway --> asset["asset-service 资源与诊断"]
  gateway --> tvApi["tv-api-service APP 读取组合"]
  tvApi --> course
  tvApi --> coach
  tvApi --> device
  platform --> platformDb[("platform schema")]
  course --> courseDb[("course schema")]
  coach --> coachDb[("coach schema")]
  device --> deviceDb[("device schema")]
  asset --> assetDb[("asset schema")]
  coach -->|"只读课程快照"| course
  coach -->|"身份与授权"| platform
  course -.->|"提交后的 outbox"| dispatch["mqtt-dispatch-service"]
  coach -.->|"提交后的 outbox"| dispatch
  device -.->|"提交后的 outbox"| dispatch
  dispatch --> deliveryDb[("notification schema")]
  dispatch --> broker["现有 MQTT Broker"]
  appClients <-->|"TV 既有 WSS 443 路径"| wsEdge["Nginx WebSocket 入口"]
  wsEdge <--> broker
  asset --> files["媒体 / APK / 日志文件与 OSS"]
  edge -->|"授权后的静态发送"| files
```

图中的 schema 初期可以在同一个 MySQL 实例，但每个服务独立账号、连接池和 migration。禁止跨 schema 写入；业务服务通过内部接口协作。跨服务关系不建立 SQL 外键，也不允许 ORM 跨服务联表。这样后续才能分机器。

### 网关不是一个万能转发器

1. HTTP API：Nginx → api-gateway → 业务服务，外部路径和返回格式保留。
2. MQTT：Nginx 处理 WSS 握手，连接进入 Broker；Broker 持续处理 MQTT 帧。HTTP 网关不解析或转发每条 MQTT 数据帧。
3. 媒体：授权/定位在 asset-service，字节通过现有 Nginx X-Accel/静态链路发送；OSS 及模拟器媒体代理规则按原契约保留。
4. Ops SSE/大文件/Range 有独立超时与缓存规则，不能套普通 JSON 请求的短超时。

## 3. 技术选择与资源约束

下表是目标技术评估，不表示全部依赖已经引入。当前 GitHub 工作流使用 MySQL 8.0 演练容器，不是生产 8.4 选型或兼容验收已经完成。

| 范围 | 建议 | 理由/边界 |
| --- | --- | --- |
| 服务框架 | 延续 NestJS + TypeScript | 利用现有模块、Guard、Interceptor、测试，不再平行引入另一个后端框架。 |
| 关系库 | MySQL 8.4 系列作为评估基线、InnoDB、utf8mb4 | 实际小版本在兼容/恢复演练后锁定；非“自动升级到最新版”。 |
| ORM | TypeORM + mysql2 | 与 Nest 整合；复杂批量迁移可用显式参数化 SQL。生产 `synchronize: false`，DDL 只由审核过的 migration 执行。[Nest 官方集成说明](https://docs.nestjs.com/data/typeorm)。 |
| 内部请求 | Nest HttpModule/Axios 的统一客户端工厂 | 集中 baseURL、header、trace、认证、超时、重试；不在业务文件散写 URL。 |
| 消息可靠性 | MySQL transactional outbox + 有界 relay + 现有 MQTT Broker | 第一阶段不为“小流量通知”额外上 Kafka/RabbitMQ；之后确有多消费者/吞吐需求再接内部消息总线。 |
| 缓存 | 首期非必需；Redis 可选 | 在线状态/短期查询可缓存；session、active package、权限撤销及 outbox 不能只放易失缓存。 |
| 发布 | 沿用现有部署工具，逐服务制品和健康检查 | Docker Compose 或 systemd 的选择先核对现有运维；不同时改容器平台和业务协议。 |
| 观测 | 结构化日志、request/event/session 关联，预留 OpenTelemetry | Ops 继续可查既有日志；异常分类与脱敏统一。 |

Outbox 用于解决“写数据库”和“发消息”的双写窗口，但消费者仍必须处理重复与顺序，不能宣称 exactly-once。[模式依据](https://docs.aws.amazon.com/prescriptive-guidance/latest/cloud-design-patterns/transactional-outbox.html)。

每个服务的连接池应按总预算分配，而不是复制同一默认大池。容量验收要同时记录服务数 × 副本数 × pool 上限、MySQL 内存、Node RSS、CPU、磁盘、慢查询、P95 延迟、Broker 连接和视频带宽。同一 ECS/同一 MySQL 仍是共同故障域，微服务不等于高可用。

## 4. 目录、契约与硬编码原则

以下为目标目录，不表示这些服务项目已创建。当前离线工具实际位于 `apps/server/scripts/migration/`，统一门禁与 JSON 制品脚本位于 `tools/migration/`；不能把下列规划路径当作当前代码入口：

```text
apps/
  api-gateway/                 # 旧 HTTP 契约及组合
  platform-service/
  course-service/
  coach-service/
  device-service/
  asset-service/
  tv-api-service/
  mqtt-client/                 # 逐步演进为统一 MQTT 分发服务
packages/
  backend-contracts/
    public-api.ts              # 唯一公共路由声明，HTTP method + path + ID
    internal-api.ts            # 唯一内部路由声明
    mqtt-definitions.ts        # topic 模板、事件名、QoS、retain
    state-definitions.ts       # 状态/错误码/单位/屏位定义
    dto/                       # 契约及输入验证，不含 ORM Entity
  backend-runtime/             # 请求客户端、日志、认证上下文等非业务共用能力
tools/migration/mysql/         # 将来创建：只读盘点、导入、核对、回滚工具
```

每个服务按 `interfaces / application / domain / infrastructure / migrations / tests` 分层，再按业务 feature 分类。Domain 不依赖 HTTP/MQTT/ORM；repository 实现在 infrastructure。不能把全部 Entity 放共享包，再让任意服务读写。

API 地址、topic、状态、错误码和时间单位在对应 define 文件唯一声明；代码引用常量，OpenAPI/契约测试从同一声明构建。环境地址和密钥来自配置/Secret，不把生产 IP、账号密码、固定 Token 放进这些常量文件。

Git 单仓与运行时微服务是两件事。当前公开 GitHub checkout 已采用无 submodule 的单仓；后续独立服务仍可在这个仓库分别构建。不得重新引入旧私有 Gitea 子模块或把旧仓库历史、storage、备份及凭据带入公开仓库。

## 5. HTTP 兼容及故障语义

- 请求：保留 path 前缀、method、query、大小写/别名、认证 header、Cookie、上传格式、日期解释和空值行为。
- 响应：保留 envelope、ID 类型、HTTP 状态和业务 code、排序、缺省字段、null/省略差异、分页和缓存头。
- `meta` 按原 flags 聚合；周课表直接查 course-service 的摘要 SQL，不拉全库再裁剪。按 ID 进入编辑页才读对应脚本；全量兼容分支继续存在，但隔离并观测其用量。
- 网关剥离外部伪造的内部身份头，服务使用可信服务凭据校验上下文；资源归属由实际业务服务复核。
- Browser 会话继续按 client 隔离。未知/过期权限不能放行；依赖不可达是 503，不得转换成 401 引发用户登出。
- GET 只允许有预算的有限重试；POST/开始/结束/排课写入不能由网关盲重试。已存在 commandId 的请求复用原幂等语义；不能把所有“同状态预览”都合并成无通知。
- 对没有幂等键的旧客户端，不强制新增必填 header；网关不能用“生成一个新 ID”冒充跨重试幂等。必须保留旧操作规则，并明确测试超时后用户重试的行为。
- 下游课程/媒体故障不能阻断当前 session 的读取和结束；开始新课需要课程服务时可失败关闭，但不能启动错误内容。

### 时序一：按周课表与按需课程详情

```mermaid
sequenceDiagram
  participant Ui as Course 页面
  participant Gw as 兼容网关
  participant Auth as Platform 身份服务
  participant Course as 课程服务
  participant Db as Course MySQL
  Ui->>Gw: 原 GET /api/schedules/week，date 可选
  Gw->>Auth: 验证 course-web 会话与授权
  Auth-->>Gw: 身份与允许访问范围
  Gw->>Course: 查询指定课程包和日期所在周
  Course->>Db: 按 package 和 begin_time 查询摘要
  Db-->>Course: 该周排课及必要课程摘要
  Course-->>Gw: 不含脚本和动作库
  Gw-->>Ui: 原响应结构
  Ui->>Gw: 进入编辑页，按原方式携带 courseId
  Gw->>Course: 获取单课程详情及所需编辑数据
  Course->>Db: 读取对应课程与脚本
  Db-->>Course: 单课程详情
  Course-->>Gw: 旧 DTO
  Gw-->>Ui: 详情，不附加其他课程全文
```

页面不新增额外业务 loading 阶段；保留现有请求状态。网关内部并行必要读取，避免 N+1；不能用返回空数组掩盖依赖故障，让用户误以为课程被删。

## 6. MQTT 与播放控制

本地代码当前默认 topic 如下；上线前还需核对环境变量覆盖、ACL、其他订阅主题及旧客户端版本，生成完整 manifest。

| 通道 | 默认 topic | 当前 QoS | retain | 迁移要求 |
| --- | --- | --- | --- | --- |
| 控制 | `infini/tv/control/{namespace}` | 0 | false | 保留旧命令 payload，过期开始/预览不重放。 |
| Session | `infini/tv/session/{namespace}` | 1 | false | `session_updated`、现有 command/session 字段保持；TV 从 current 收敛。 |
| 未绑定后缀 | 对应前缀下 `__unbound__` | 随通道 | false | 不改成新公共广播规则，凭据与 ACL 延续。 |

内部事件有 `eventId / aggregateId / sequence / occurredAt / expiresAt / schemaVersion / payload`。这些是内部 outbox 元数据，不要求旧 TV 认识，也不新增一套外部必填 version。

### 时序二：切课程包，先提交再通知

```mermaid
sequenceDiagram
  participant Ui as Coach 或 Admin
  participant Gw as 兼容网关
  participant Control as Coach 控制服务
  participant Db as Coach MySQL
  participant Relay as MQTT 分发
  participant Broker as MQTT Broker
  participant Tv as TV
  Ui->>Gw: 原切包或修改绑定接口
  Gw->>Control: 已认证的场馆操作
  Control->>Db: BEGIN，锁定 venue_runtime 行
  Control->>Db: 校验绑定及当前 session，按既有规则处理
  Control->>Db: 更新 active_package 和 revision，写 outbox
  Control->>Db: COMMIT
  Control-->>Gw: 数据已提交
  Gw-->>Ui: 原成功响应
  Relay->>Control: 通过内部接口领取已提交事件
  Control-->>Relay: 最新有效 refresh 通知
  Relay->>Broker: 原 refresh_checksum 消息
  Broker-->>Tv: 通知刷新
  Tv->>Gw: 原课表及 checksum 接口
  Gw->>Control: 获取当前已持久化课程包
  Control-->>Gw: active package 和 revision
  Gw-->>Tv: TV 接入服务按当前包组合的课表
```

Admin 调整绑定与 Coach 切换共享同一应用服务，不维护两条各自改 DB 的路径。若旧系统对“正在上课时能否切包”有特别规则，按现有测试固化，不能在迁移中偷偷改为停止/允许切换。

### 时序三：开始、延迟同步与结束

```mermaid
sequenceDiagram
  participant Ui as Coach
  participant Gw as 兼容网关
  participant Control as Coach 控制服务
  participant Course as 课程服务
  participant Db as Coach MySQL
  participant Relay as MQTT 分发
  participant Tv as TV
  Ui->>Gw: 原 preview 或 start 请求
  Gw->>Control: 身份、场馆、排课及原 command 信息
  Control->>Db: 读取场馆 active package 和 revision
  Control->>Course: 获取授权课程快照及内容 revision
  Course-->>Control: 课程信息、时间数据、摘要
  Control->>Db: BEGIN，锁定场馆行并复核 revision
  alt 期间切包或解绑，revision 已变化
    Control->>Db: ROLLBACK
    Control-->>Gw: 按兼容策略拒绝或有界重取，不启动旧包课程
  else revision 未变且业务校验通过
    Control->>Db: 写 session、command、outbox 并 COMMIT
    Control-->>Gw: 原成功响应
    Relay->>Control: 领取事件并复核有效性
    Control-->>Relay: 可发布的原协议通知
    Relay-->>Tv: 经 Broker 发送通知
    Tv->>Gw: GET current
    Gw->>Control: 查询 current
    Control-->>Tv: 经网关返回 session 与原服务端时间字段
  end
  Ui->>Gw: 原 terminate 请求
  Gw->>Control: 结束当前 session
  Control->>Db: 同场馆锁，终态和 outbox 一并提交
  Relay-->>Tv: 经 Broker 发送终态通知
  Tv->>Gw: 同步完成后再 GET current
  Gw->>Control: 查询最新状态
  Control-->>Tv: 经网关返回终态，不补执行旧 start
```

实现约束：

1. 课程快照读取不占用长时间数据库行锁；随后在事务中 CAS 校验场馆 revision，变化则重读或失败。课程并发修改按旧系统的版本/快照规则处理；不能新增“未来排课永远固定旧版本”的语义。
2. 同场馆 outbox 有序、单活动发布者、有界租约；使用该场馆的控制序列协调提交与最终投递，淘汰被终态覆盖的待发控制。失去租约的旧实例不得继续拥有 Broker 发布权限。只在发送前读一次状态不能彻底消除检查后竞态。
3. 网络在途消息仍可能迟到，不能保证撤回 Broker 已接收的数据。已有 TV 的 current/终态防护必须纳入旧包测试；若某旧包只执行裸命令而无法防迟到，需保留其已验证的兼容路径并单独评估，不能声称仅靠 server 就绝对消除所有竞态。
4. Broker publish 成功不等于所有屏幕收到；QoS 0 保持不变。Outbox 重试只在有效期内且当前意图仍一致时允许。新 session 是事实来源，不能无限补播失败控制。
5. 旧逻辑里“重复点击预览可再次通知，TV 已正确预览则不重建”的恢复行为继续保留。业务状态幂等和禁止重复通知不是同一概念。
6. 服务端系统时钟必须同步；保留 `serverNow`/开始时间的字段和单位，TV 仍用已有时差/RTT 校正，不能用 MQTT 到达时间作为课程起点。

### 提交和分发伪代码

```text
applyCommand(request):
  authorize using existing client and resource scope
  read active package revision
  obtain course context only when this command needs it
  transaction in coach schema:
    lock venue_runtime
    reject/reload if active package revision changed
    apply existing state machine and command idempotency
    persist current session + ordered outbox intent
  return legacy response

dispatch(venue):
  acquire bounded single-publisher ownership for venue
  claim committed event through owner service API
  reconcile sequence, deadline and current intent
  drop superseded playback intent; record why
  publish legacy payload with channel-specific QoS and retain
  record broker result, not an invented device acknowledgement
```

## 7. 设备管理与 TV 读取边界

设备是物理实体，屏位是场馆下的逻辑占位，两者分表；不能用设备记录数组位置来代表屏号。三屏课程映射仍是脚本 `1/2/3` → 物理 `1/3/5`，物理 `2/4` 为信息屏的既有职责保持。

```mermaid
sequenceDiagram
  participant Admin as 管理端
  participant Gw as 兼容网关
  participant Device as 设备服务
  participant Db as Device MySQL
  participant TvApi as TV 接入服务
  participant Control as Coach 控制服务
  participant Course as 课程服务
  participant Tv as TV
  Admin->>Gw: 原绑定接口
  Gw->>Device: 身份和目标场馆屏位
  Device->>Db: 事务锁定设备与屏位，验证占用
  Device->>Db: 绑定、历史、binding revision 和 outbox 提交
  Device-->>Admin: 经网关返回原绑定结果
  Tv->>Gw: 原 heartbeat / bundle 请求
  Gw->>Device: 校验设备并更新心跳
  Device-->>Gw: 可信场馆、物理屏位、绑定 revision
  Gw->>TvApi: 请求该设备课表
  TvApi->>Control: 获取 active package 和控制 revision
  Control-->>TvApi: 课程包上下文
  TvApi->>Course: 查询相应日期课程及屏位所需内容
  Course-->>TvApi: 原课程脚本与资源集合
  TvApi->>Control: 复核控制 revision
  TvApi->>Device: 复核 binding revision
  TvApi-->>Gw: 一致版本的 bundle，变化则有界重取或失败
  Gw-->>Tv: 原响应结构
```

不得在跨服务调用后把“不再属于该场馆”的旧设备上下文缓存成有效结果。TV bundle 的内部缓存 key 至少考虑场馆、当前包 revision、日期、内容 revision、屏位/绑定 revision；HTTP/MQTT 对外 checksum 仍按原规则生成。终态和权限撤销不允许依赖长 TTL 缓存。

心跳暂存可以使用带过期的缓存；重启后未知就是未知，不伪造在线/ready。当前会话、设备绑定和配对凭据必须可恢复。设备 ready 门禁作为独立需求，不借迁移改变旧端进入课程的条件。

## 8. 服务失败时的行为

| 故障 | 应有行为 |
| --- | --- |
| Course 服务不可用 | 课程编辑/新课查询失败；已有 current/结束接口尽量独立可用，不把 session 删除。 |
| Asset 服务不可用 | 本地已缓存 TV 不应停止播放；新上传/缺失资源返回明确错误，禁止退回远端自动播流。 |
| Platform 认证不可用 | 需认证请求失败关闭并返回服务错误，不放行未知权限、不清浏览器 Cookie。 |
| MQTT/Broker 不可用 | 业务已提交与通知未达分开记录；通知按有效期恢复，不能向 UI 谎称所有 TV 已就绪。 |
| MySQL 不可用 | 相关写入拒绝；不先发 MQTT、不悄悄写 JSON 形成双主。 |
| 重复/迟到响应 | 复用 command/session 和 revision 规则，不能用到达先后来覆盖新状态。 |

## 9. 图的使用方式

所有图都是 Markdown 内的 Mermaid 源码，随文档一起版本管理。GitHub Markdown 和支持 Mermaid 的本地预览可以直接渲染；也可在本地用 Mermaid CLI 导出 SVG/PDF，不需要上传包含业务信息的源码到公共绘图网站。[Mermaid 时序图语法](https://mermaid.js.org/syntax/sequenceDiagram.html)。

本文件的服务名、内部 API 和表名均为提案，不代表这些进程、路径或数据库已经存在。
