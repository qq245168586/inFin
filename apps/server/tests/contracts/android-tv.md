# Android TV 请求契约

以 apps/tv-android/app/src/main/java/com/infini/tv 内的实际客户端为依据。路径均包含部署时的 /api 前缀。每行描述服务端回归输入和 Android 的解码要求。ApiClient 的 JSON 和日志请求会带 X-Infini-Client: tv-android、X-Infini-App-Version 和 Accept: application/json。浏览器登录和受保护的控制台路由仍需验证客户端与会话。

| 调用入口 | 请求 | 成功与边界用例 |
| --- | --- | --- |
| TvScriptRepositoryCoreApi.bindScreen | POST /api/tv/screens/bind | 1–5 屏绑定。真实 JSON 含 deviceId、accountNamespace、pairToken、mqttClientId、appVersion、platform、播放、缓存与升级状态。读取 data 下的标识、online。0 或超过五屏、缺 deviceId 应得 400。 |
| TvScriptRepositoryCoreApi.sendScreenHeartbeat | POST /api/tv/screens/heartbeat | 未绑定设备用空 namespace 和 0 屏上报，旧状态不能自行恢复已解绑场馆。绑定设备上报 playbackSessionId、sessionVersion、previewMode。服务器返回 data.serverNowMs，过期时 sessionOutdated 与 session 快照提示对时，已同步时 session 为空。 |
| TvScriptRepositoryCoreApi.syncTodayBundle | GET /api/tv/daily-bundle | date 与 Asia/Shanghai、设备号、屏号、namespace。由绑定设备解析场馆，按当前课程包筛选。顶层 date、checksum、schedules、resources；每个排课含 id、courseId、beginTime、duration、contentChecksum 和 course.script；资源按 URL 去重。无排课时返回空数组。 |
| TvScriptRepositoryCoreApi.loadTodayChecksum | GET /api/tv/daily-checksum | 相同日期、设备和场馆时与完整包校验值一致，保留 scheduleCount 与 schedules 摘要。Java 通过 OffsetDateTime.parse 解析 beginTime。 |
| TvScriptRepositoryCoreApi.loadScheduleById | GET /api/tv/schedule-bundle?scheduleId=… | 单次课程加载从顶层 schedule、resources 解析。缺少、非法或已删除的 ID 返回 404。 |
| TvScriptRepositoryCoreApi.loadCurrentPlaybackSession | GET /api/tv/playback-sessions/current | 未登录的绑定设备按 deviceId、screenNumber、accountNamespace 取权威快照。顶层 serverNowMs、session；无会话返回 200 与 null；快照带 id、state、version、scheduleId、courseId、bundleChecksum 与开始、暂停、结束时间（毫秒）。客户端兼容嵌套 data.session 与旧字段 sessionId。 |
| TvScriptRepositoryAppPackages.listAppPackages / downloadAppPackage | GET /api/app-packages?platform=tv；GET 返回的 downloadPath | data.packages 内有版本、文件名、下载路径、SHA-256 和字节数，过滤其他平台。列表项 id 通过 optString 读取，支持数字。下载成功返回原始字节，已移除文件返回 404。 |
| TvScriptRepositoryMediaCache.ensureResourcesCached | GET 资源 url | 视频屏使用 bundle.resources 的 key、url、filename、extension、actionName、checksum 和 sizeBytes 下载与校验；进度屏可仅解析排课。共享素材应去重。 |
| DiagnosticUploadClient.upload | POST /api/tv/diagnostics | application/x-ndjson 与 X-Infini-*（设备、场馆、屏号、版本、配对 token、日志 ID）。新日志返回 201、重试返回 200，data.logId 均等于请求 ID。凭据不匹配返回 403。 |

## MQTT 对端

TvMqttMessageManager 在配对主题 infini/tv/pairing 发布 tv_pairing_presence、tv_unbound，控制和会话消息按场馆订阅，未绑定设备使用 __unbound__。以下为 Java 消费调用，网关与教练端的测试负责验证生产方发包。真机的 QoS、重连、对时及播放器行为需要设备联调。

| 消息 | 读取字段或后续请求 |
| --- | --- |
| assign_screen、unbind_screen、venue_deleted | deviceId、screenNumber、venueId（旧名 accountNamespace），驱动绑定或解绑界面。 |
| refresh_checksum、session_updated | 按 venueId、accountNamespace 或主题后缀匹配场馆。分别重读 daily-checksum、playback-sessions/current。会话消息读取 sessionId、version、state、serverNowMs。 |
| show_course_plan、preview_course、start_course | scheduleId、courseId、playbackSessionId；计划读取 courseName、coursePlan；预览和开始读取 bundleChecksum、scheduledStartAtMs；开始还读取 playbackStartAtMs、serverNowMs。 |
| pause_course、resume_course、terminate_course | scheduleId、courseId、playbackSessionId；暂停/恢复分别读取 pausedAtMs、resumedAtMs。 |
| clear_cache、install_app_update | 按 deviceId 派送；升级消息带 screenNumber、packageId、version、downloadUrl、checksum。 |
