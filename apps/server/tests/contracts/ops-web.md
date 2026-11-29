# Ops Web 服务端契约

来源为 `apps/ops-web/src/OpsWebApp.tsx` 中的筛选参数、页面请求和原生 EventSource 调用，以及 `packages/shared/src/browser-session.ts` 中的登录、续期和退出。部署前缀由 Web 端配置，以下路径从反向代理之后的 HTTP 入口开始。共 7 组方法与路径。

| Case | 方法与路径 | 请求、预期 |
| --- | --- | --- |
| OPS-01 | POST /api/browser-auth/ops-web/login | 凭据正确且具备 Ops 权限的超级管理员取得独立 HttpOnly Cookie 与公开会话标识。密码错误和场馆用户分别返回 403。 |
| OPS-02 | POST /api/browser-auth/ops-web/refresh | 同源、客户端头、Cookie、公开会话标识续期，标识保持稳定；无 Cookie 返回 401。 |
| OPS-03 | POST /api/browser-auth/ops-web/logout | 空对象退出后无法续期，其他端的 Cookie 不能用于查询 Ops。 |
| OPS-04 | GET /api/ops/overview | 空 namespace 返回空屏列表及 requiresNamespace；带 namespace、deviceId、topic、type、date 时按事件汇总并返回屏位、TV 版本列表、服务状态。 |
| OPS-05 | GET /api/ops/mqtt/events | namespace、deviceId、topic、type、date、limit 生效；含收发方向和负载，按时间降序，空结果返回数组。 |
| OPS-06 | GET /api/ops/tv-diagnostics | 按 source、namespace、deviceId、北京时间日期、screenNumber、type、code、limit 读诊断，核对分类统计、条目和留存天数，非法类型/屏号返回 400。 |
| OPS-07 | GET /api/ops/mqtt/stream | EventSource 仅带浏览器 Cookie、同源来源和 browserClient 查询参数，以 ready 帧建立 SSE，随后仅收符合筛选的 MQTT 消息；关闭连接后解除订阅。四个运维读取入口在缺少会话时均返回 401。 |

测试在临时数据目录的本机 HTTP 服务执行。SSE 用进程内事件源代替外部 Broker 的网络连接，日志存储、事件分发、鉴权及 HTTP 流使用服务端实现。公网 Nginx、浏览器自动重连及 EMQX 连接需要部署环境验收。
