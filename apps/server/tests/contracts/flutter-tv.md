# Flutter TV 协议用例

依据 Flutter 工程的 contracts/tv_define.yaml、lib/application/runtime_ports.dart、session_codec.dart、schedule_codec.dart、application_controller.dart，以及 tv_infrastructure 的 api_gateway.dart、diagnostic_spool.dart、mqtt_transport.dart。与既有 HTTP-02、MQTT-01、MQTT-04 case 的差异按实际 Dart 调用记录。路径均含部署前缀 /api。8 个命名 HTTP API 均有调用点。

| 用例 | Dart 请求或生产端事件 | 服务端断言 |
| --- | --- | --- |
| FTV-BIND | POST /api/tv/screens/bind | 合成设备、8 位配对码、屏号 1–5、播放与缓存状态；读取 data.deviceId、accountNamespace、screenNumber。非法屏号返回 400。 |
| FTV-HEARTBEAT | POST /api/tv/screens/heartbeat | 未绑定时空 namespace 和 0 屏，已绑定时上报会话 ID、版本和 previewMode；读取 data.sessionOutdated，在当前会话过期时触发重新查询。 |
| FTV-DAILY | GET /api/tv/daily-bundle、/api/tv/daily-checksum | date、timeZone、accountNamespace、deviceId、screenNumber；核对日校验、排课内容校验、course.script、资源摘要、空日。 |
| FTV-SCHEDULE | GET /api/tv/schedule-bundle?scheduleId=… | 核对单课与每日包中的同一排课、媒体与 contentChecksum；缺失 ID 返回 404。 |
| FTV-MEDIA | GET bundle.resources[].url | 视频屏按返回的 URL 和摘要下载，元数据屏跳过视频下载。断言文件字节与摘要。 |
| FTV-CURRENT | GET /api/tv/playback-sessions/current | 无会话时显式 null。预览时带服务器毫秒时钟、版本、会话 ID、排课 ID、单课 contentChecksum。客户端还兼容 data.session 和 sessionId 别名。 |
| FTV-PACKAGES | GET /api/app-packages?platform=tv，GET downloadPath | 校验 Android/Web 的 data.packages 和每个安装包的 SHA-256、字节数、下载路径。Flutter 的 APP-CONTROLLER-049 验证嵌套列表，既有用例继续验证旧 data 数组。 |
| FTV-DIAGNOSTICS | POST /api/tv/diagnostics | 设备身份头，application/x-ndjson；Flutter 本地日志采用 64 位十六进制 ID 与 time，Android 采用 UUID 与 occurredAt；重试按 logId 确认。 |
| FTV-MQTT-SESSION | 教练预览、启动、暂停、恢复、终止；TV 随后请求 current | 检查网关收到正确作用域，session_updated 使用 QoS 1，兼容控制使用 QoS 0，两者 retain 均为 false。检验 Dart 解码需要的字段和值。 |

Dart HTTP 身份头包括 X-Infini-App-Version，注册后附带 X-Infini-Device-Id、X-Infini-Screen-Number、X-Infini-Namespace、X-Infini-Pair-Token。旧 X-Infini-Client: tv-android 保留在声明中，实际 Dio 不发送，以免选择浏览器会话鉴权。

Flutter 订阅 infini/tv/control/{namespace}、infini/tv/session/{namespace} 的 QoS 1 消息，空场馆使用 __unbound__。assign_screen 注册绑定，unbind_screen 和 venue_deleted 解除绑定，clear_cache 清理缓存，refresh_checksum 重查日包。show_course_plan 需要排课、课程和计划对象；会话尚未建立时，教练端发送空字符串 playbackSessionId，Flutter 只展示计划。preview_course、start_course、pause_course、resume_course、terminate_course、session_updated 触发会话协调。install_app_update 能解码，独立 Flutter 应用拒绝通过旧 Android 通道安装。配对页面实际向 infini/tv/pairing 发布 tv_pairing_presence（QoS 0，retain false）。tv_unbound 有协议和 publishUnboundEvent 传输方法，应用控制器尚无调用点。真实 broker、设备播放器与安装器不属于这里的服务端 HTTP 回归。
