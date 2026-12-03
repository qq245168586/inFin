# MySQL 关系模型、迁移与验收

> Superseded database choice (2026-12-03): use [PostgreSQL migration](backend-postgresql-migration.md).
> MySQL results below remain historical, not PostgreSQL acceptance.

> 2026-11-29 · In Progress · 逻辑模型与生产切换仍是设计；离线审计、隔离导入/读回及 APK 目录影子模块已集成。不是可执行的生产迁移方案。关联：[需求](../requirements/REQ-20261129-backend-microservices-mysql.md)、[服务架构与交互图](backend-microservices-mysql.md)、[阶段验收与未决门禁](backend-migration-acceptance-20261129.md)。

## 当前离线实现范围

当前处于 P0/P1 的契约固化、快照审计和离线演练阶段，尚未满足完整 P1 退出条件；APK 目录 SELECT-only 影子对照不是 P2 全业务 repository 替换。生产业务仍使用 JSON。

- [audit-snapshot.mjs](../../apps/server/scripts/migration/audit-snapshot.mjs)：只读解析快照，不导入有副作用的 JSON store；报告声明 `purpose: offline-rehearsal`、`productionEligible: false`，并列出来源可信性、资源完整性、业务 MySQL repository 未验证等阻断项。
- [mysql-rehearsal.mjs](../../apps/server/scripts/migration/mysql-rehearsal.mjs)：CLI 默认只审计，显式 `--apply` 也仅允许演练库；保留原 ID、关系顺序、历史引用和受保护字段，敏感字段加密存储。拒绝生产用途，不能把离线 `eligible` 当作生产许可。
- `--exception-manifest` 是逐项人工审批记录，不是经过认证的来源证明。顶层包含 `schemaVersion`、`purpose`、`snapshotSha256`、带时区的 `cutoff`、`approvals`；每项必须有 `approvedBy`、`reason` 和精确身份。重复名称组绑定包、规范名称和完整源 ID 列表；历史排课绑定源记录并核对备份中课程 ID/名称/版本证据；历史会话仅接受已过去的终态例外。没有通配或按异常类别一键放行。
- 无效、重复、未匹配或未覆盖的例外阻断导入。导入台账绑定快照摘要、审批摘要和策略版本；改变审批内容不能复用原台账，缺失新审批字段的旧演练台账必须换新隔离库。审批通过仍保留 `productionEligible: false`，不得把真实 manifest、备份、密钥或源记录写入公开文档。
- [APK 影子服务](../../apps/server/src/services/asset-catalog/server.ts) 只读演练库的 `migration_ledger` 与 `app_packages`；真库测试为它建立仅两表 SELECT 权限的独立账号，断言 DML、DDL 和越权读取被拒绝。测试管理员可创建/回收夹具库和账号，不代表影子服务或生产应持有管理员权限。

上述已集成代码和测试不代表本次文档任务运行过测试。最终提交、真实快照逐字段/资源核验、完整恢复以及 hosted CI 均须单独留证；见阶段验收记录。

## 1. 建模原则

1. 业务实体分表、关联表表达多对多；不做预先分库分片，也不把整个旧 DB 放进一个 JSON 字段冒充迁移完成。
2. 同服务内用 InnoDB 外键、唯一约束、事务保证关系；跨服务保存稳定 ID，通过 API 校验和对账，不建立跨服务 SQL 外键。
3. 初期同一 MySQL 实例可容纳多个 schema，但不同服务不能共享 root 账户或绕过所有者直接 JOIN/写表。
4. 外部 ID、username/namespace、课程版本、文件地址和请求字段不重编号。内部新增 ID 不替换已有 API ID。
5. 同名规则按原业务归一化，不能依赖 MySQL 默认忽略大小写/重音的 collation 来悄悄合并数据。
6. 删除使用适当的 tombstone/历史快照；不能让外键级联删除过去排课、作者历史或共享媒体。MySQL 的 CASCADE/RESTRICT 行为应显式选择。[官方外键说明](https://dev.mysql.com/doc/refman/8.4/en/create-table-foreign-keys.html)。

## 2. 表与唯一写入者

以下是目标业务逻辑模型；真实字段长度、索引和约束仍需源数据画像验证。当前演练导入器的实体/关系/保全字段表不等于这些生产 schema 已实现，不得直接作为生产 DDL 使用。

### Platform schema：管理与身份

| 表 | 主要字段 | 约束/说明 |
| --- | --- | --- |
| `users` | 原 id、username、nickname、role、状态、历史时间字段 | username 唯一性按既有规则，不因 collation 改名；删除保留必要审计身份。 |
| `user_credentials` | user_id、digest、digest_scheme、credential_version | user_id 本地 FK；迁移保留现有验证方式，不能更换算法导致旧密码不可用。 |
| `auth_sessions` | 原 id、user_id、kind、browser_client、browser_id、token hash/受保护旧 token、到期时间 | 浏览器和旧 Token 分类型；会话引用 users；client/作用域不能丢失。 |
| `user_client_grants` | user_id、client | 联合主键；保留 allowedClients 的原权限映射。 |
| `user_package_grants` | user_id、course_package_id | user 本地 FK，package 跨服务逻辑引用。 |
| `venues` | 原 id、name、account_namespace、状态、原场馆资料 | namespace 按现有格式唯一，不重新生成。 |
| `user_venue_grants` | user_id、venue_id、角色/关联类型 | 本地 FK；若当前账号只允许一个场馆，保留限制，不借关联表扩大权限。 |

`venues` 对外返回的 `coursePackageIds/activeCoursePackageId` 从 coach-service 组合，不在 Platform 另存可写副本。

### Course schema：课程包、课程与排课

| 表 | 主要字段 | 约束/说明 |
| --- | --- | --- |
| `course_packages` | 原 id、name、description、access_scope、is_default、时间、tombstone | PACKAGE_ONLY/GLOBAL 保留；管理端目录 CRUD 实际由此服务负责。 |
| `actions` | 原 id、name、description、author_user_id、author/owner_username 快照、media_id、原时间 | 作者/媒体跨服务引用；不因为作者已删除而拒绝旧动作。 |
| `action_packages` | action_id、package_id、name_key、sort_order | PK(action_id, package_id)，同包名称索引见下；保留原多包关联和数组顺序。 |
| `action_types`、`lesson_types` | 原 id、name | 两种类型独立，不混成一张含混的通用字典。 |
| `action_type_packages`、`lesson_type_packages` | type_id、package_id、name_key、sort_order | 类型与包多对多；同包规范名称唯一，不同包允许同名不同 ID。 |
| `action_type_links` | action_id、type_id、sort_order | 本地 FK，保留原选择顺序。 |
| `courses` | 原 id、owner_package_id、name、creator、author、owner_username、version、description、topic、station_rules、摘要、tombstone | owner_package_id 来自原 coursePackageId；展示 Set/Work/Rest 不能变成训练引擎输入。 |
| `course_package_links` | package_id、course_id、sort_order | 原 coursePackages.courseIds 的显式关联，与 owner_package_id 区分。 |
| `course_type_links` | course_id、lesson_type_id、sort_order | 保留类型 ID，不重新按名字猜类型。 |
| `course_script_revisions` | course_id、internal_revision、serialized_script、source_hash、原 checksum 信息 | 脚本版本文档；原对外 version 字段不当作内部唯一 revision。 |
| `course_action_refs` | course_id、script_revision、action_id、script_path | 派生检索索引，可从脚本重建；不能反向覆盖脚本内容。 |
| `templates`、`template_packages` | 原模板 id、kind、name、脚本/内容、作者快照；template_id、package_id、sort_order | 保留热身/冷身/课程模板区分及原有多个课程包关联。 |
| `schedules` | 原 id、course_id、package_id、course_name_snapshot、version_snapshot、begin_time、duration | 一行对应原一条排课；不按场馆复制课程全文。索引(package_id, begin_time, id)、(course_id, begin_time)。 |
| `outbox_events` | event_id、aggregate_id、sequence、payload、状态、时间、expires_at | 与课程/排课修改同事务提交，等待内部 relay。 |

**不能简化的关联：** 当前动作/类型/模板使用 `coursePackageIds`，不是全部只有一个包。迁移不能取数组第一项丢弃其余项。当前课程包允许的课程集合还包含显式 `courseIds` 和课程自身归属；二者原来的组合逻辑要用 contract tests 保留，不能一律改成 `WHERE course.owner_package_id = ?`。

名称 key 由从旧代码提取的纯函数计算：类型当前涉及 `stripMediaSuffix(...).toLowerCase()`，课程身份字段另有 trim/lowercase 规则，不能混用。规范 key 使用明确的二进制比较规则，索引长度按真实数据确认。同包动作名称唯一约束位于 `action_packages(package_id, name_key)`；类型同理。动作改名时，涉及的每个包的 key 在一个事务中更新并检查冲突。已存在的冲突先出报告，不自动删重。

### Coach schema：场馆课程包与控制事务

| 表 | 主要字段 | 约束/说明 |
| --- | --- | --- |
| `venue_package_bindings` | venue_id、package_id、sort_order、绑定状态 | PK(venue_id, package_id)；venue/package 指向其他服务，操作前验证。 |
| `venue_runtime` | venue_id、active_package_id、revision、current_session_id | venue_id 主键；(venue_id, active_package_id) FK 到本地 bindings，确保当前包属于已绑定包；无绑定时允许空值并按旧协议输出。 |
| `playback_sessions` | 原 session id、venue_id/namespace、schedule_id、package_id、state、last_command_id、原时间与进度字段、内容摘要 | 保留原 ID 形态、状态、开始时间、到期和终态，不把迁移时间当 createTime。 |
| `playback_commands` | 原 command_id 或内部操作 id、venue_id、原幂等范围、结果引用 | 幂等键按已有规则，不强制旧客户端提供新字段。 |
| `outbox_events` | 同通用 outbox 字段，附场馆控制序列 | active package、session 与事件原子提交。 |

`venue_runtime.current_session_id` 通过本地关联和业务锁保证属于同场馆；可采用 `(venue_id, session_id)` 复合键约束，不只验证 session 存在。绑定删除、切包、preview/start/terminate 全部先锁同一个 venue_runtime 行；所有写路径都遵守，不能只给 Coach 按钮加锁。

### Device、Asset、Notification schema

| 所属 | 表 | 关键关系与约束 |
| --- | --- | --- |
| Device | `devices` | device_id/设备指纹沿用原值；原 tvScreen ID 通过兼容映射保留，设备身份不可泄露到公共日志。 |
| Device | `venue_screen_slots` | UNIQUE(venue_id, screen_number)，当前 device_id 唯一占位；未绑定允许 NULL，保留 1..5 屏语义。 |
| Device | `device_bindings`、`pair_credentials` | 绑定历史、revision、配对凭据受保护存储，不能迁移后让所有盒子重新配对。 |
| Device | `device_status`、`device_jobs`、`outbox_events` | 心跳按需合并写入/缓存，在线以时间判断；升级/清缓存有任务期限，不永久重放。 |
| Asset | `media_assets` | 原 media ID、路径/URL、storage、checksum、size、mime、文件名；文件仍在磁盘/OSS。 |
| Asset | `app_packages` | 原 ID、versionCode/versionName、平台/架构、签名与文件校验信息；不更换已发布安装包。 |
| Asset | `diagnostic_files` | 来源、场馆/设备、接收时间、文件位置、摘要；错误明细仍为文件，10 天保留。 |
| Notification | `event_inbox`、`delivery_attempts`、`publisher_leases` | event_id 去重、场馆序列/发布租约、Broker 投递结果；不是 TV 已接收证明。 |

文件清理依据接收时间和对应保留规则，不直接依赖可能错误的盒子系统时间。OSS 访问日志仍遵守独立的 30 天规则。

## 3. 关系图

以下拆成三张**业务关系图**，避免全部关系挤在一张图里。跨服务连线表示稳定 ID 引用，不表示跨 schema 建 FK。前文表格才定义物理 FK 边界；图中省略审计与部分类型关联表。

### 3.1 账号、场馆、课程包与控制

```mermaid
erDiagram
  direction LR
  USERS ||--o{ USER_VENUE_GRANTS : has
  VENUES ||--o{ USER_VENUE_GRANTS : permits
  USERS ||--o{ USER_PACKAGE_GRANTS : has
  COURSE_PACKAGES ||--o{ USER_PACKAGE_GRANTS : grants
  VENUES ||--o{ VENUE_PACKAGE_BINDINGS : subscribes
  COURSE_PACKAGES ||--o{ VENUE_PACKAGE_BINDINGS : bound
  VENUES ||--o| VENUE_RUNTIME : controls
  VENUE_PACKAGE_BINDINGS |o--o| VENUE_RUNTIME : active_binding
  VENUES ||--o{ PLAYBACK_SESSIONS : plays
```

### 3.2 课程内容与排课

```mermaid
erDiagram
  direction LR
  COURSE_PACKAGES ||--o{ COURSES : owns
  COURSE_PACKAGES ||--o{ COURSE_PACKAGE_LINKS : explicitly_lists
  COURSES ||--o{ COURSE_PACKAGE_LINKS : included
  COURSE_PACKAGES ||--o{ ACTION_PACKAGES : scopes
  ACTIONS ||--o{ ACTION_PACKAGES : belongs
  ACTIONS ||--o{ ACTION_TYPE_LINKS : classified
  ACTION_TYPES ||--o{ ACTION_TYPE_LINKS : assigned
  COURSES ||--o{ COURSE_SCRIPT_REVISIONS : versions
  COURSES ||--o{ SCHEDULES : scheduled
  COURSE_PACKAGES ||--o{ SCHEDULES : scopes
  SCHEDULES |o--o{ PLAYBACK_SESSIONS : source
```

### 3.3 独立设备管理

```mermaid
erDiagram
  direction LR
  VENUES ||--o{ VENUE_SCREEN_SLOTS : contains
  DEVICES |o--o| VENUE_SCREEN_SLOTS : occupies
  DEVICES ||--o{ DEVICE_BINDINGS : history
  VENUE_SCREEN_SLOTS ||--o{ DEVICE_BINDINGS : assigned_history
```

Course 与 schedule 的物理关系采用 tombstone 保留引用。已删除课程的历史排课迁移时建立明确标记的课程占位，不编造动作脚本或把它恢复为可编辑课程。占位仅供 FK/历史展示，API 仍显示原“课程已删除”的状态。

## 4. 字段与协议兼容细节

### CourseScript 与关系库不冲突

关系列负责检索、权限和引用；Pod、动作序列、屏位布局等嵌套播放文档保留为版本化 `LONGTEXT` 序列化内容并校验合法 JSON。这样既不是“全部塞 JSON”，也不需要为了迁移一次拆出几十张播放器内部节点表。

MySQL 原生 JSON 会规范化文档，因此不能假设读出的序列化文本与旧输入字节相同。[MySQL JSON 说明](https://dev.mysql.com/doc/refman/8.4/en/json.html)。首期保留兼容序列化器、数组顺序、缺省值策略及摘要算法。非协议摘要敏感的附加数据可以使用原生 JSON。

仅保存原脚本文本仍不足以保证 bundle checksum 一致：整个 bundle 的字段构造顺序、关联数组排序、URL、过滤规则也必须 golden test 对照。内部 revision 可新增，但不能因为迁移导致未修改的所有课表 checksum 变化、所有屏幕重新下载。

`course_action_refs`、时长摘要、查询投影均为可重建派生值，唯一内容事实是课程与其当前有效脚本；用户保存时在同一事务更新。审计 revision 不意味着改变“编辑已有课程后排课读取哪个版本”的既有策略。

### 时间、ID 和历史值

- 系统瞬时时间保存 UTC `DATETIME(3)` 或有明确单位的 BIGINT 毫秒；业务周边界按 `Asia/Shanghai`，不受 MySQL/宿主机默认时区影响。
- 保留原 `beginTime` 的业务意义，日期、时间、时区转换逐项验证；不把排课全变成零点或迁移当日。
- ID 在 SQL 可用足够范围整数或字符串类型，但 API 数字仍输出数字、session 字符串仍输出字符串；超过 JS 安全整数的新增内部 ID 不直接转换为 Number。
- schedule 内的原 courseName/version/duration 快照保留；不要全部覆盖成课程当前名字/版本。
- 中英文、俄文、空字符串/null/缺字段、未知旧字段都进入字段映射台账。未知字段保留受控兼容扩展区，不能无记录丢弃。
- 不重新推断作者、课程包或媒体归属；无法确认的记录进入异常清单，由业务确认后处理。

### 安全与登录连续性

保持 Cookie 名称、Domain/Path、Secure/HttpOnly/SameSite、CSRF、client 区分、Token hash 及到期时间。旧有效会话迁入后仍可验证，不重置 15 天绝对到期时间。认证所需密钥/盐、Broker ACL 和设备凭据走受控配置迁移，不进 Git、Markdown 或测试 fixture。

当前公开代码的预置账号仅接受显式有效配置；缺失、空值或脱敏占位值不创建 seed，不用配置变化覆盖既有账号摘要和会话。离线导入仍禁止触发预置或归一化入口，不能隐式重设密码、恢复已删账号或丢失现有管理员。兼容 Basic 需要显式有效的完整头配置；MQTT 发布、订阅与网关启动在必要凭据或 HTTP token 缺失/无效时失败关闭，匿名模式仅限显式启用的回环测试 Broker。旧敏感原始字段如需保全，存加密受限快照，不进入公共接口/日志；安全配置及回归入口见阶段验收记录。

## 5. 迁移清单与校验规则

| 来源 | 目标/处理 | 必须核对 |
| --- | --- | --- |
| `users`、`authSessions` | Platform 账号、授权、会话 | ID、角色、client、场馆/包授权、会话期限和旧 Token 有效性。 |
| `venues` | Platform 档案 + Coach bindings/runtime | namespace、绑定顺序、当前包；不把非法/缺失 active 值静默改成 Hybrid。 |
| `coursePackages` | Course 目录 + 显式课程关联 | 默认包、GLOBAL、原 courseIds 顺序及联合可见性。 |
| `actions`、`actionTypes`、`lessonTypes` | Course 实体及多对多关系 | 多包关联、作者、描述、类型选择、媒体引用、同包名称冲突。 |
| `courses`、`templates` | Course 内容、脚本及关联 | 每条脚本、摘要、嵌套资源、屏位、循环次数、Pod 时长与旧响应一致。 |
| `schedules` | Course schedules | 历史/本周/未来逐条一致，beginTime、包、课程、快照、版本、数量。 |
| `tvScreens` | Device 设备、屏位、凭据、绑定历史 | 旧 ID 映射、唯一占位、namespace、各屏身份；不凭数组序号重绑。 |
| `playbackSessions` | Coach sessions/runtime | 旧 ID、state、lastCommandId、终态/expiry、开始时间；不能“恢复”过期课程。 |
| `media`、`appPackages` | Asset 元数据 + 文件清单 | 文件存在性、字节数、完整摘要、地址、APK 签名、OSS 与本地来源。 |
| 诊断文件、OSS 日志、备份 | 保留既有文件/对象与受控归档 | 不把 10/30 天清理扩展到媒体；迁移备份单独保留与审批清理。 |
| 环境配置、TLS、Broker 用户/ACL | 受控密钥配置与备份 | 不泄露、不重新签发导致已装包断连、不改变公网路径。 |

源代码读到的集合不是生产全量证据。盘点还必须枚举快照中所有集合/未知字段、部署配置引用的外部存储和仍在使用的旧接口。若确有 MongoDB，先指定每类数据的唯一权威来源及冲突处理，不能把 JSON/Mongo 两份同名数据简单拼接。

计数规则不是“一张源表等于一张目标表”：保留每个原实体 ID 的一一映射，关系表数量应等于有效关联边数。对每条业务对象按旧 API 重新构造并比较；聚合记录数一致仍可能隐藏错误关联。

## 6. 迁移阶段与停止条件

下表是阶段计划，不是完成清单。当前仅 P0/P1 部分实现与历史本地演练记录可追溯；完整业务 MySQL、事务 outbox、单发布者、分域切流、最终导入及生产恢复尚未验收。

| 阶段 | 工作 | 进入下一阶段的门禁 |
| --- | --- | --- |
| P0 盘点与基线 | 确认部署版本/真实数据源/全部端版本；脱敏 fixture、API/MQTT golden contracts、资源与容量清单 | 不接触写入；未知源、未登记路由、未授权凭据或不可恢复备份均阻断。 |
| P1 离线导入演练 | 备份副本导入隔离 MySQL；先实体再关系；批次台账和异常报告 | 所有业务实体/关系有解释，脚本/课表/媒体摘要一致；恢复演练完成。 |
| P2 单体换 repository | 旧 HTTP/MQTT 层不变，业务 repository 替换为 MySQL；保留原 JSON 适配器用于隔离对照 | MySQL 真库事务/并发/合同/旧包验证通过；不在生产双写。 |
| P3 首次生产数据切换 | 预约窗口冻结写入，最终快照导入，验证，唯一写入者切换 | 所有场馆无进行中课程；异常 0 未决；旧服务写权限关闭；业务负责人批准。 |
| P4 逐域拆服务 | Asset/Device 等可独立域先拆，Platform/Course/Coach/TV 按依赖与验收继续 | 每次只切完整域和所有调用者；旧/新不同时写同一聚合。 |
| P5 观察与收尾 | 覆盖实际营业、排课和续期周期；恢复/故障演练；旧系统只读保留 | 观察期及备份保留期经批准结束后，才移除旧实现/数据。 |

P2/P3 保留单体仅是过渡措施，最终是前述微服务；先把存储迁移做好，避免一次上线同时排查 ORM、跨服务、MQTT 与客户端四类问题。

### 离线导入器伪代码

```text
snapshot = readRawReadOnlySnapshot()        # 不 import 旧 store 模块
assert sourceManifest and backupChecksum
inspect all collections and relationships
report unknown fields, duplicates, orphans, malformed scripts
stop if any unresolved semantic discrepancy

for domain in dependencyOrder:
  for batch in domain.records:
    begin target transaction
    transform with explicit reviewed field map
    insert preserved external IDs and relationship order
    record sourceHash, targetHash and mapping in migration ledger
    commit

reconstruct old DTOs from target
compare objects, scopes, dates, script/bundle checksums and files
produce report without tokens/passwords/private resource credentials
```

`core.ts` 的 import 会立即加载和归一化，可能触发写入/预置；因此导入器不能复用有副作用的入口。需要提取纯函数并用 fixture 测试，而不是直接调用 `reloadStoreState()` 处理生产快照。

批次重跑依靠 `(migration_run, entity, source_id, source_hash)` 判断，不用无条件 upsert 覆盖已经在新系统编辑的数据。DDL 与 DML 分阶段执行，不承诺 MySQL 建表/改表能靠一个总事务全部回滚。迁移工具默认 dry-run，明确确认目标环境及维护锁后才允许写目标库。

### 最终切换时序图

```mermaid
sequenceDiagram
  participant Ops as 发布负责人
  participant Gate as 写入门禁
  participant Old as 旧后端及后台任务
  participant Snapshot as 只读快照与备份
  participant Import as 迁移及校验工具
  participant Mysql as 新 MySQL
  participant New as MySQL 后端
  Ops->>Gate: 确认无进行中课程，开启短时写冻结
  Gate->>Old: 停止新业务写入并等待在途事务完成
  Old->>Old: 停止定时写入、session 清理及旧发布者
  Ops->>Snapshot: 一致性保存 DB、文件清单和受控配置
  Snapshot-->>Import: 最终只读快照及校验摘要
  Import->>Mysql: 导入实体、关系、会话和迁移台账
  Import->>Mysql: 全量核验及旧契约回放
  alt 校验失败
    Import-->>Ops: 差异报告，阻断切换
    Ops->>Old: 恢复原写入者和有效通知处理
    Ops->>Gate: 解除原系统维护门禁
  else 校验全部通过
    Ops->>Old: 关闭旧系统写权限及控制发布权限
    Ops->>New: 启用唯一 MySQL 写入者与新发布者
    Ops->>Gate: 原入口路由切换并执行冒烟
    Ops->>Gate: 解除维护门禁
  end
```

冻结范围包括上传、排课、账号、绑定、切包、控制、写型心跳、启动归一化和定时清理，不能只禁止前端保存按钮。只读请求是否继续服务由快照一致性验证决定；不接收却返回成功是不允许的。写冻结时沿原错误格式返回维护/503 和可用的 Retry-After，不返回未登录，不自动排队后补发 start。Broker 连接不必关闭，但新控制写入和旧发布者必须受控。

JSON 没有现成 binlog/CDC。本稿不承诺零停写；窗口长度必须通过真实规模的离线演练测出。若必须持续写入，需先引入可审计、有序、可重放的变更日志，再另行评审 CDC/双写一致性，不能用每隔几秒复制 JSON 代替。

## 7. 回滚及备份

### 三种情形分开处理

| 时点 | 允许的回滚 | 禁止的做法 |
| --- | --- | --- |
| MySQL 未接收新的用户写入 | 停新写入者，核验后回到冻结点 JSON 与旧应用 | 两边同时打开写入。 |
| MySQL 已接收新写入，应用有故障 | 优先回滚到支持当前 MySQL schema 的上一版应用，保留新数据 | 恢复旧 JSON 丢掉用户刚保存的课程/排课。 |
| 必须退回 JSON 架构 | 再冻结，导出 MySQL 当前状态及所有新变更，转换验证旧格式、保留 ID/Token/关系，再恢复旧唯一写入者 | 未演练的逆向脚本、忽略新增字段、回放过期控制。 |

首轮 migration 只做向后兼容扩展；schema 的删除/收缩要等旧应用不再需要后单独发布。回滚同时处理 outbox 和发布者归属，避免退回应用后再次发送历史 start。

MySQL 配置备份与 binlog，并在隔离环境实测时间点恢复，而不是只确认“备份文件存在”。时间点恢复需要全量备份及后续日志链。[MySQL 官方恢复说明](https://dev.mysql.com/doc/refman/8.4/en/point-in-time-recovery.html)。媒体/OSS 的保全另外核对，数据库备份不包含 MP4。

计划切换的验收目标是已确认写入零丢失；故障场景 RPO/RTO、备份保留天数、恢复用时和容量预算必须在演练报告中填写，不能在没测之前给出保证。公开仓库只保存脚本、schema、脱敏报告，生产快照和凭据仅保存在受控加密备份位置。

## 8. TDD、对照测试与报告

### 测试先行的层次

1. 固化旧接口与业务结果：脱敏真实形状 fixture、固定时钟、输入/输出及错误快照；已知历史 bug 不能因为 snapshot 而默认为正确，单独标记并评审。
2. 纯业务用例：归属过滤、名称规范化、周边界、复制/覆盖、删除与 tombstone、控制状态机。Mock repository，但不伪造 SQL 事务已正确。
3. Repository 集成：使用隔离真实 MySQL（可 Testcontainers/Compose），测试唯一约束、FK、rollback、死锁有界重试、并发锁与脚本精度，不用 SQLite 代替 MySQL 验证。
4. HTTP/MQTT 合同：同一 fixture 对旧适配器和新服务发相同请求；比较状态、头、body 和 MQTT topic/QoS/retain/payload。敏感数据不出报告。
5. 故障注入：在提交前后、publish 前后、领取事件租约到期、服务超时、认证续期、数据库重启处断开；验证没有数据已失败却发出开始，也没有旧终态被覆盖。
6. 旧包冒烟：真实旧 Android/Flutter TV、Coach Web/iOS、Course、Admin、模拟器；测试计划中的支持版本矩阵逐一记录，不能只测最新开发包。

新增服务保持 pnpm、Vitest、Allure 与 HTML coverage 报告的既有方向；仅把真实业务代码纳入覆盖率分母，不靠忽略异常分支美化结果。提交门禁包含 lint/no-undef、TypeScript 检查、单元与必要集成测试，避免拆文件漏 import 再次上线。纯声明/生成物与业务测试覆盖率分别说明。

### 补充自动化 Case

| ID | 输入/故障 | 预期 |
| --- | --- | --- |
| MS-DB-01 | 一个动作属于两个包，含中俄文名称和作者快照 | ID 与两条归属边保留；各包查询与旧系统一致。 |
| MS-DB-02 | 类型同包重名、跨包重名、大小写/空格/重音差异 | 按原规范结果处理；异常报告不静默删数据；不由默认 collation 决定规则。 |
| MS-DB-03 | 已删除课程的过去排课和未来异常排课 | 历史占位不恢复课程；未来异常单列报告/审批，不在部署脚本中无限清理。 |
| MS-DB-04 | 跨日/跨周/跨年日期、服务端 UTC 环境 | 返回北京时间正确周；不传日期仍按服务端本周。 |
| MS-DB-05 | 相同输入经 JSON 与 MySQL 重构 bundle | 外部 checksum、数组顺序、ID 类型和资源地址一致。 |
| MS-TX-01 | 课程删除与复制同日排课并发 | 锁定顺序一致；不能复制出删除后的课程，不部分覆盖。 |
| MS-TX-02 | 切包/解绑与开始同场馆并发 | 统一场馆锁与 revision 检查，新 session 不引用错误的活动包。 |
| MS-TX-03 | 业务提交成功但进程在发布前崩溃 | outbox 保留；有效事件恢复投递，失效事件不补播。 |
| MS-TX-04 | 发布成功后未确认就重启、两个发布者竞争 | 内部去重/租约/顺序有效；旧客户端对重复通知仍行为正确。 |
| MS-RECOVER-01 | 重跑同一导入批次，再修改目标数据后重跑 | 初次可幂等续跑；目标有新写入时阻止覆盖。 |
| MS-RECOVER-02 | 重启全部后端和可选缓存 | 登录凭据、绑定、active package、session 可恢复；临时在线状态未知，不冒充 ready。 |

### 每个阶段交付的 report

- 代码与 schema 版本、源快照摘要、数据源说明、已验证客户端版本。
- 原实体数量/关系边数、逐 ID 差异、未知字段、孤儿引用、冲突、文件缺失和 checksum 差异；所有例外必须具名审批。
- 用例总数、通过/失败/跳过，按 Feature 的完成度，不把“有 mock”当作“功能已验收”。
- HTML/Allure 链接与服务分别的 line/branch/function 覆盖率；手工 Case 的实测记录。
- P50/P95、响应体体积、MySQL 连接/慢查询、内存/CPU、outbox 积压与年龄、控制到 current 可见延迟。
- 维护窗口实测、切换/回滚演练、RPO/RTO 测量、是否允许进入下一阶段。

当前已有契约测试、离线导入/读回、APK 路径安全、影子畸形 URL 与 SELECT-only 真库用例、逐项审批策略、Basic/seed/MQTT 安全回归代码。历史与最新本地完整运行分别见阶段验收记录；本次文档集成未重跑业务测试。不能据此声称业务 MySQL、完整迁移或 hosted CI 已完成。JSON 制品/审批见 [交付说明](../../tools/migration/backend-delivery.md)：用户已授权停机和分阶段发布，但四项 P1 工程门禁未满足，Workbench 无参数及 apply 双入口均 fail-closed，不得 ENV 解锁或直接调用草稿。
