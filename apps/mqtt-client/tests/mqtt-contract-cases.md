# MQTT 分发端的 HTTP 与消息契约

业务入口在 server 的 `src/interfaces/http/compat-request-handler.ts`。其调用 `src/services/tv-control.ts` 的 `publishTvControl` 或 `publishTvSessionEvent`，按配置将请求交给本仓 `src/server.js`。旧 Android 的消费入口是 `TvMqttMessageManager.handleMessage`，Flutter 的订阅入口是 `packages/tv_infrastructure/lib/src/mqtt_transport.dart` 的 `_subscribe`。

| 用例 ID | 实际请求和输入 | 验收 |
| --- | --- | --- |
| MQTT-CTRL-* | POST /tv/control，依次传 refresh_checksum、show_course_plan、preview_course、start_course、pause_course、resume_course、terminate_course、assign_screen、unbind_screen、venue_deleted、clear_cache、install_app_update | 每种指令各有独立测试。普通场馆到 infini/tv/control/venue-a，QoS 0，retain false。指令特有的课程、时间、设备或更新字段在响应及线上消息体内一致 |
| MQTT-NS-01 | POST /tv/control，外层场馆为空，payload.venueId 有值 | 从 venueId 推导小写 topic，保留已有字段 |
| MQTT-NS-02 | POST /tv/control，以 __unbound__ 广播配对指令，payload 含真正的目标场馆 | topic 保持未绑定命名空间，不重写目标场馆 |
| MQTT-SESSION-01 | POST /tv/session，session_updated 含命令、版本、状态和毫秒时间字段 | 到 infini/tv/session/venue-a，QoS 1，retain false。确认 broker 发出 PUBACK 后 HTTP 才成功 |
| MQTT-SESSION-02 | POST /tv/session，场馆缺省 | 明确使用 __unbound__ 的 session topic，不改写业务载荷 |
| MQTT-GENERIC-01 | POST /publish，显式 topic、QoS 1、retain true | 使用请求指定的消息选项，响应和报文保留原值 |
| MQTT-STATUS-01 | GET /health 和 GET /events?limit=1 | 连接状态、最近一条出站消息的类型、标识、顺序和日志相符 |
| MQTT-AUTH-01 | 三个发布入口在配置 token 时缺少 bearer | 每个入口均返回 401，broker 和事件表没有新消息 |
| MQTT-BAD-01 | POST /publish，缺少 topic 或 JSON 格式错误 | 保留旧版 500 JSON 错误形状，broker 和事件表无新增 |
| MQTT-BROKER-01 | Broker 拒绝本地测试客户端连接，向 /tv/control 发正常请求 | HTTP 500，health 报告断连，events 不记录成功 |
| MQTT-HTTP-01 | OPTIONS 和不存在的路由 | 预检为 204，未知路由为 404 |

`pnpm test` 启动独立进程和本地 MQTT 3.1.1 应答器，用一次性日志目录捕获真实 PUBLISH 报文。QoS 1 验证到 broker 的确认边界。设备实际播放、生产 ACL、Broker 持久会话、断线后的业务去重和未来事务 outbox 的重放与过期回收需独立验收。业务 server 未启用 HTTP 分发时走本身的 direct publish，此分支不经过本仓。
