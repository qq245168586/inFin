# 后端迁移阶段验收记录

- 日期：2026-11-29。
- 状态：In Progress，P0/P1 部分契约与离线实现已集成；未完成业务 MySQL，未生产切库，未以本记录宣布发布成功。
- 仓库：公开 GitHub 单仓 `qq245168586/inFin`，无 submodule。仅按模块移植脱敏代码和指定文档，不引入旧仓库历史、storage、生产备份或凭据。
- 关联：[需求](../requirements/REQ-20261129-backend-microservices-mysql.md)、[目标架构](backend-microservices-mysql.md)、[迁移门禁](backend-mysql-migration.md)、[代码地图](../CODEMAP.md)。

## 证据范围

本记录区分历史临时产物实测、当前公开 checkout 中的代码/测试入口和仍未完成的发布门禁。文档集成本身未运行后端套件、连接生产或更改线上配置。源码与测试存在不等于最终提交已通过，不把历史结果继承为新提交的测试成绩。

当前业务入口仍是 `apps/server` 的 JSON store 与兼容请求层；`apps/mqtt-client` 是现有 HTTP 到 MQTT 发布进程。目标业务 schema、跨域服务、事务 outbox、唯一发布者和分域切流尚未完成。APK 目录影子仅对照演练库，既不替换业务写入，也不改变正式 API 的 JSON 权威来源。

## 已集成模块与安全边界

| 范围 | 当前入口与测试 | 已集成内容及不能推导的结论 |
| --- | --- | --- |
| 请求契约 | [各端契约](../../apps/server/tests/contracts/)、[回放统计](../../apps/server/scripts/contracts/replay-coverage.mjs)、[MQTT 协议测试](../../apps/mqtt-client/tests/mqtt-contract.test.mjs) | 方法/路径、客户端兼容及 MQTT 发布协议的基线；112/112 命中不是全部业务、权限、并发或故障覆盖。 |
| APK 文件路径 | [文件打开边界](../../apps/server/src/services/app-package-path.ts)、[路径测试](../../apps/server/tests/app-package-path.test.ts) | 拒绝空名、根路径、点目录、分隔符、畸形编码及符号链接替换；固定已验证文件描述符。不是对任意媒体路径或整站文件权限的验收。 |
| APK 影子 | [服务](../../apps/server/src/services/asset-catalog/server.ts)、[异步对照](../../apps/server/src/services/asset-catalog/shadow.ts)、[真库测试](../../apps/server/tests/rehearsal/asset-catalog.test.ts) | 畸形 URL 返回 400 且不查询数据库；只接受目录 GET。独立账号仅获 `migration_ledger`、`app_packages` 的 SELECT，测试拒绝 DML、DDL 和其他表读取，并回收账号/数据库。管理员只用于夹具准备和清理。 |
| 逐项迁移审批 | [审计](../../apps/server/scripts/migration/audit-snapshot.mjs)、[导入/读回](../../apps/server/scripts/migration/mysql-rehearsal.mjs)、[策略测试](../../apps/server/scripts/migration/test/import-policy.test.mjs)、[真库测试](../../apps/server/scripts/migration/test/mysql-rehearsal.test.mjs) | manifest 绑定快照摘要、带时区截止时间、每项身份、审批人及原因；历史课程引用还需备份 ID/名称/版本证据。拒绝重复/不匹配审批，台账绑定审批摘要与策略版本。 |
| 生产不合格标记 | [审计范围声明](../../apps/server/scripts/migration/audit-snapshot.mjs) | `purpose: offline-rehearsal`、`productionEligible: false`；来源可信性、资源完整性、业务 MySQL repository 未验证仍是阻断项。`eligible` 只表示演练资格；manifest 不是认证来源证明，不能授权生产切库。 |
| Basic / seed / MQTT | [配置边界](../../apps/server/src/config/runtime-secrets.ts)、[安全测试](../../apps/server/tests/config-security.test.ts)、[Basic 契约](../../apps/server/tests/contracts/legacy-basic-config.test.ts)、[MQTT 网关](../../apps/mqtt-client/src/server.js) | Basic 需显式有效完整头；seed 缺失/空/占位配置不创建账号，不覆盖已有摘要或会话。MQTT 必要凭据/token 无效时发布、订阅或启动失败关闭；仅显式回环测试模式可匿名，HTTP 发布仍需有效 token。 |

不公开真实 Basic 头、密码、token、密钥、源数据或逐项审批里的业务身份明细。安全修复不代表线上凭据已配置或旧包已通过现场回归。

## 发布阻断：线上仍依赖旧源码默认配置

根据本轮补充的只读线上核查反馈，两个运行进程的配置中已见 `MQTT_URL` / `WSS_URL`、`MQTT_CLIENT_HTTP_TOKEN` / `MQTT_CLIENT_HTTP_URL`、`INFINI_DATA_ROOT`；缺少 `INFINI_COMPAT_BASIC_AUTH`、`MQTT_AUTH_PASSWORD`、`MQTT_USERNAME`、`MQTT_PASSWORD`，相关行为仍依赖当前线上旧源码默认值。此处只记录配置项存在性，不记录任何值；核查未输出秘密、未修改线上。本次文档更新没有重新连接生产。

**不能直接部署当前显式配置版本，即使本地测试已通过。** 新版本会对缺失配置失败关闭，可能导致旧 Basic 登录不可用、MQTT 鉴权/发布/订阅失败或网关启动失败；现有 HTTP token 和地址并不能替代缺失的配置。

- 发布前，由获授权的运维在服务器受保护的运行配置内显式保留当前实际生效的 Basic 与 MQTT 兼容值，并按进程职责注入所需配置。核对 Broker 鉴权、发布者、订阅者及已装客户端的一致性，不能误用测试值、脱敏占位值或新生成的凭据代替旧值。
- 不将旧默认值恢复到公开源码、文档、fixture、GitHub secrets/日志或构建制品；不借配置迁移静默轮换凭据、改变 ACL 或启用生产匿名模式。受保护配置的备份、文件权限及旧版本回滚兼容性须单独核验。
- 配置迁移、进程重载/重启和发布仍需明确授权。完成配置核验后，还必须验证旧 Basic 登录/续期、Broker 鉴权、发布/订阅及现有服务健康，才能解除此项阻断；当前尚未完成这些线上步骤。

## 四项 P1 与双入口发布阻断

用户已同意 Infini 可停机并要求分阶段发布。**当前不部署的原因是工程门禁未满足，不是缺少用户授权。** 四项 P1 尚未关闭：

1. 缺少停机前对服务器实际有效配置及旧 Basic/MQTT 兼容值的验证。
2. health 未验证 MQTT `connected` 与认证/发布/订阅成功，普通进程或 HTTP 健康不足以放行。
3. 本地重建未强制绑定获批的最终 commit/制品；上传校验摘要不等于审批绑定。
4. 仅 JSON 与 systemd drop-in 备份不是完整恢复演练，配置、资源、应用和数据联合恢复仍待验证。

`workbench-deploy-server.sh` 无参数入口和 `apply-json-release.sh` 本身均已早期 fail-closed；前者只保留 `--package-only`。内部 apply 草稿不是绕过入口，不得直接调用、删除 guard 或使用 ENV flag 解锁。[release-gate.test.mjs](../../tools/migration/release-gate.test.mjs) 已接入后端 CI，最新反馈双入口 **2/2** 通过。通过此测试只证明阻断有效，不代表四项 P1 已修复；本轮未部署。

## 当前整合门禁反馈

以下为本轮提供的实际整合执行结果，不是文档任务自行复跑，也不是 GitHub hosted 运行记录。最终发布仍需绑定确定的源码版本、命令与报告；不能把运行中继续变化的工作区视为最终不可变制品。

| 检查 | 本轮反馈 | 证据边界 |
| --- | --- | --- |
| Server 整合测试 | 263/263 通过 | 本轮后端测试集合，不表示所有生产业务分支已覆盖。 |
| MQTT | 21/21 通过 | 本地协议测试，不证明线上配置已补齐或每台 TV 已收到。 |
| 请求路径回放 | 112 条路径 hit | 仅 method/path 命中，不等于完整业务、权限、并发和故障覆盖。 |
| MySQL 导入/读回 | 1/1 通过 | 隔离演练库，不是生产全量业务迁移。 |
| 影子 / SELECT-only | 2/2 通过 | 本轮影子畸形 URL 和只读权限对照用例，不是 hosted TCP 已验证。 |
| 导入 policy | 3/3 通过 | 策略测试已接入统一脚本，拒绝不合格导入不等于具备生产导入能力。 |
| root coverage：iOS | 21 项通过 | 分项测试计数，不是覆盖率百分比或完整 root 门禁通过。 |
| root coverage：Course | 33 项通过 | 同上。 |
| root coverage：Coach | 25 项通过 | 同上。 |
| root coverage：Android | 通过，未提供项数 | 不补造测试数量或真机发布结果。 |

早先 root 整轮曾因运行期间文件更新中断；该中断不抹去分项结果，也不曾被记作整轮通过。后续已完成新的完整 `root --coverage`，**9/9 通过、退出 0**。报告为仓库内本地产物 `outputs/test-results/20261129-184206/test-report.md`，不要求把生成报告提交到公开仓库。

| 最终 root 分层 | 通过结果 | 行覆盖率 |
| --- | --- | --- |
| Server | 263 | 80.60% |
| Course | 33 | 16.5% |
| Coach | 25 | 14.87% |
| 原生 TV | 72 | 40.05% |
| iOS | 21 | 本次反馈未提供，不补造 |
| Flutter | 20/20 checks；224 widgets/application/bridge 测试，其他分层见应用报告 | 应用范围 93.49%，不是全功能覆盖率 |

final backend 整轮也已反馈退出 0，包含 policy 3、当时的 release gate 1、TCP 配置正反例与 socket 影子真库合计 4；随后 apply 自身阻断的补充回归为 release gate 2/2。不得把后续补充测试倒填为先前整轮已包含。最终 GitHub CI 报告由主代理另补；本次文档任务未重新运行测试。

Flutter 本轮完整应用基线见 [PUBLIC_IMPORT](../../apps/infini-tv-flutter/docs/application-integration/PUBLIC_IMPORT.md)：20/20 不表示 131 Case 全部完成，paired units 仍为 38/131，本轮真机 `not-run`。本地测试通过不解除上述四项 P1，不代表 hosted CI、生产配置迁移或业务 MySQL 上线完成。

## 历史本地演练记录

以下沿用原接手记录：2026-11-29 北京时间约 18:28，在当时的临时工作区、隔离 MySQL 8 和新 trace 目录运行统一门禁。它早于后续公开 checkout 的安全修复集成，**不是本次复测或最终提交结果**。

| 检查 | 原记录结果 | 证据边界 |
| --- | --- | --- |
| 停课判断 | 2/2 | 当时的活动 session 判断夹具。 |
| Server | 203/203，23 个测试文件 | 当时临时产物的测试集合；不包含此后全部变更证明。 |
| 请求路径回放 | 112/112，missing 为空 | 登记 method/path 产生过响应，不等于每条路径所有业务场景均通过。 |
| TypeScript | 构建通过 | 当时源码可构建，不替代最终提交构建。 |
| MQTT | 21/21 | 本地 Broker 协议夹具，不是生产 TV 全部收到。 |
| MySQL 导入/读回 | 1 个集成测试通过 | 当时隔离库 fixture，不是生产全量迁移。 |
| APK 目录影子 | 1 个集成测试通过 | 当时目录对照；不继承为新增畸形 URL、路径或 SELECT-only 测试的成绩。 |

原记录同时记载约 18:29 的生产只读检查：API/MQTT 服务 active，API 使用外部 JSON 数据目录；未停止、重启或上传本轮代码。本次不重复声称线上当前健康，也不将该时点的 PID/工作目录用于未来发布决策。

## GitHub 验证与已知缺口

[workflow](../../.github/workflows/backend.yml) 已集成：PR 到 main、push 到 main 或 codex/** 仅使用无生产凭据的 hosted 验证；只有 main 可生成 JSON runtime 制品，明确 dispatch 同一最终 SHA 后才可进入受保护 environment 人工审批。保留测试摘要/失败日志，**没有自动部署**。配置清单见 [GitHub Actions](../../tools/migration/github-actions.md)，本地发布授权与回滚见 [交付说明](../../tools/migration/backend-delivery.md)。

本次静态核对发现的具体待办，不在 docs 任务内修改代码：

- SELECT-only 真库测试的 socket/TCP 配置适配已完成；配置正反例与 socket 真库合计 4/4 通过。只接受显式 socket 或显式回环 TCP 配置，最小两表 SELECT 权限保持。本机 MySQL 禁用 TCP，未为验证改动配置；真实 TCP 留待 GitHub hosted CI，尚未宣布通过。
- 策略测试接入缺口已关闭：`verify-backend.sh` 现已在回放统计后执行 `node --test scripts/migration/test/import-policy.test.mjs`，本轮反馈为 3/3 通过。独立入口仍是 `node --test apps/server/scripts/migration/test/import-policy.test.mjs`；此本地结果不是 hosted CI 成绩。
- 主代理已只读确认 GitHub ADMIN 授权，不记录凭据；不代表环境 required reviewers、禁止自审/管理员绕过、main 限制或 readiness 配置已经完成。hosted 待 push 验证；审批不能绕过双入口阻断。

## 尚未完成的阶段门禁

- [x] 指定架构/需求文档、契约与离线模块入口集成至公开单仓；不复制整个旧 docs 或旧历史。
- [x] 记录 APK 路径、影子畸形 URL/SELECT-only、逐项 manifest 和 Basic/seed/MQTT 失败关闭边界。
- [x] 策略测试接入统一门禁；补录 Server 263/263、MQTT 21/21、112 路径 hit、MySQL 1/1、影子 2/2、policy 3/3 的本轮执行反馈。
- [ ] 在获授权的服务器受保护配置中保留现有有效 Basic/MQTT 值并验证兼容性；完成前禁止直接发布当前显式配置版本。
- [x] root coverage 完整重跑 9/9、退出 0；final backend 整轮退出 0，后续双入口 release gate 2/2 单独记录。
- [x] TCP 配置适配完成，配置/socket 回归 4/4；Flutter 应用全层门禁 20/20 已留证。
- [ ] 最终 GitHub 提交绑定、hosted 真实 TCP/完整 CI 及保护规则验收，报告由主代理补充。
- [ ] 四项 P1 工程门禁关闭并评审后才可恢复发布入口；不得以授权或 ENV flag 绕过。
- [ ] Flutter 签名发布与真机/目标板回归；38/131 paired units 和本轮真机 not-run 不能标全功能通过。
- [ ] 生产只读快照正式恢复、逐字段/关系/全资源摘要核验及完整备份恢复演练。
- [ ] 完整业务 MySQL repository/事务、唯一写入者、消息时序/单发布者与逐域切流。
- [ ] 正式切换及回滚经批准并实测，才可宣布 MySQL 上线。

用户允许停机降低了切换排期难度，不免除数据一致性、鉴权和消息时效门禁；JSON 兼容包发布与 MySQL 切库是两个独立操作。
