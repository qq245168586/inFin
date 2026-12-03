# REQ-20261203-backend-postgresql: PostgreSQL 微服务迁移

## Status

- Status: In Progress
- Updated: 2026-12-03
- Supersedes database choice in [MySQL proposal](REQ-20261129-backend-microservices-mysql.md).
- 用户明确将数据库改为 PostgreSQL；完整业务微服务和最终 End-to-End 验收目标不变。

## Scope And Boundaries

- 沿用 platform、course、coach、device、asset、TV 聚合及单一 MQTT 分发职责。
- 当前生产 JSON 数据仍是权威来源；不得自动启动导入、切库或复用旧演练库覆盖线上。
- 使用 PostgreSQL 独立 schema 和各域最小权限账户；跨服务引用通过接口/协调协议处理。
- HTTP、Cookie、旧 Bearer、MQTT topic/payload/QoS、媒体 URL 和客户端页面保持兼容。
- 不要求重新发布 Flutter、原生 Android 或其他客户端来适应数据库变化。
- 新开发的 MySQL 适配、DDL、测试改为 PostgreSQL；已提交的历史演练保留为历史证据，不再作为新方案门禁。

## Implementation

1. node-postgres 连接池，同一个事务固定使用同一个 client；参数使用 `$1` 等绑定。
2. PostgreSQL identity/sequence、显式约束、`RETURNING`、行锁取代 MySQL 特定语法。
3. 保留原 ID 的 JSON 类型；bigint 不经不安全 Number 转换。导入后校准 sequence。
4. 课程、动作、类型、模板、排课、账号、授权、场馆、设备分别建关系表。
5. checksum 敏感脚本使用原始序列化 text/json，不用重排对象键的 jsonb 代替。
6. 事务提交业务变更和 outbox；提交失败不发 MQTT；单发布者检查当前状态和事件期限。
7. 所有 DDL/正式导入由显式工具执行，应用启动不自动修改 schema。

## Acceptance

- 真 PostgreSQL 验证提交、回滚、并发、连接故障、重启读回及权限隔离；不能复用 MySQL 通过数。
- 全字段快照迁移及媒体清单校验；历史删除课程引用、同名动作、账号摘要和旧会话不丢失。
- 编译后的独立服务经真实网关测试各端接口和关键业务链路；112 路径命中不是完整 E2E。
- Happy：多端登录、编辑课程/动作、排课/复制、切包、绑定、预览/开始/终止、下载和日志查询。
- Bad：跨包越权、覆盖取消、事务失败、服务中断、重复/过期消息、断连重试、数据库重启。
- 最终 CI、真实服务 E2E 和恢复验收全部通过后才交付最终包；未运行/跳过明确标记。

## Risks And Recovery

- JSON/JSONB 顺序、collation、时区、序列和 ID 类型差异必须用旧响应 golden fixture 对照。
- 切换后有新写入时不可直接还原旧 JSON，需保留新数据并使用明确反向迁移/应用回滚方案。
- 当前仅修改开发方案与隔离实现；生产部署、数据备份及停写切换按最终制品单独验收。

## Server-Local Verification

- 2026-12-03 用户授权在现有服务器直接运行 PostgreSQL 验证；不将生产 JSON 下载到开发电脑。
- 验证库与现有 JSON/API 隔离，不修改 API 路由、MQTT 生产发布者或客户端配置。
- 服务器实测为 Alibaba Cloud Linux 4，2 vCPU、约 1.63 GiB 内存。PostgreSQL 17.9 采用独立安装目录，验证实例使用私有 Unix Socket，不开放公网数据库端口。
- 隔离构建限制 512 MiB 内存及 50% 单核 CPU；验证实例采用 64 MiB shared_buffers、50 连接上限及资源限制。正式容量参数须在服务联调后单独验收，不直接照搬演练配置。
- 现网源数据、凭据保留字段、加密密钥及 dump 只保存在服务器私有目录，不纳入 Git 或公开 CI 产物。
- 真实源数据审计、全字段读回、资源校验和恢复结果必须单独报告。验证库启动成功不代表迁移或发布完成。

### Verification Progress (2026-12-03)

- 服务器 PostgreSQL 17.9 已构建并启动；实际执行了临时表、JSONB 写入/查询及事务回滚。数据库无 TCP 监听，生产 API 仍使用原 JSON 数据。
- 服务器能力预检 14/14 通过，包含实际 FFmpeg 解码、只读 PG、空闲候选端口及磁盘/内存观察。使用服务器真实 `/usr/local/bin/ffmpeg`，数据库探测显式切换到 `infini_pg_verify`，没有为通过检查放宽系统或数据库权限；尚未完成全服务实际负载容量验收。
- 在线只读快照包含 14 类数据，其中课程 47、排课 233、动作 411。快照保存在服务器私有目录；在线采集不是停写一致性切点，不可据此直接切库。
- 历史核对发现 65 条已删除课程的排课均有精确 ID/名称/版本备份证据；58 条课程不匹配的旧播放会话均为 ENDED/TERMINATED。另有同名动作及失效引用，需要显式保留策略审核，不自动清理或重建业务记录。
- 服务器 `terminal-snapshot-v3` 分类复核：186/186 个有历史异常的播放会话全部满足保留候选条件，含倒计时取消及自动结束后重复终止的旧代码证据；资格验证不是人工审批。已请求用户确认原样保留，未生成审批或执行真实源 SQL 导入。
- 服务器资源复制/校验通过：233 个本地文件与 352 个 OSS 文件，合计 791,476,292 bytes；2,064 个资源指针全部匹配，352 次 OSS GET、0 重试。原 JSON 的 URL/storage 不变；真实数据 SQL 导入/恢复仍待历史审批等门禁，私有审计、快照、dump 和密钥不得进入 GitHub。
- `f2ecec0` 的完整提交钩子 16/16 通过：服务端 877/877、PG 专项 566/566、迁移/联调工具 131/131，无失败或跳过，统计范围重叠不可相加。另完成原生 EventSource 鉴权修复回归：84/84 独立服务 E2E，112/112 清单接口成功路径。这些是本地提交验证，不是 GitHub hosted CI、全部客户端 UI 或生产迁移完成证明。

## References

- [node-postgres transactions](https://node-postgres.com/features/transactions)
- [PostgreSQL JSON semantics](https://www.postgresql.org/docs/current/datatype-json.html)
