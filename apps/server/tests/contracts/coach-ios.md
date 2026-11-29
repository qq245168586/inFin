# Coach iOS 服务端请求用例

请求依据是 CoachKit 的 APIClient.swift、CoachService.swift、CoachPolicy.swift 和 CourseModels.swift。原生端请求 /infini/api/，部署中的 Nginx 将前缀映射到 /api/ 并设置 X-Forwarded-Proto。HTTP 回归从代理转发后的服务端入口执行，模拟 HTTPS 来源。

| 用例 | Coach iOS 实际请求 | 服务端验收 |
| --- | --- | --- |
| IOS-AUTH | POST /api/browser-auth/coach-web/login、refresh、logout | 每次携带 Origin、X-Infini-Client 和 Accept。登录 JSON 包含 username、password；返回 Secure 会话 Cookie 和 data.access_token。恢复登录与登出携带两种会话标记，POST 正文为空。检验无效口令、失效会话和登出撤销。 |
| IOS-RETRY | POST /api/tv/course-plan/show，访问过期后 POST refresh，再次提交同一 commandId | 首次返回 401 ACCESS_EXPIRED 且无投屏，刷新后公开会话 ID 不变，重试成功并投屏一次。 |
| IOS-DAY | GET /api/tv/daily-bundle?accountNamespace=…&date=…&timeZone=Asia%2FShanghai | schedules 的 ID 可为整数或字符串，courseId 是整数。检查课名、开始时间、动作卡与屏幕分组能提供 Swift 模型要求的字段。 |
| IOS-SCREENS | GET /api/tv/screens | screens 内绑定屏幕和空屏均有 deviceId、整数 screenNumber、布尔 online。 |
| IOS-PACKAGES | GET /api/coach/course-packages；POST /api/coach/active-course-package | 数字 coursePackageId 和 UUID commandId 切换场馆课程包。检查 data.packages 或 data.items 以及重新查询的选中 ID；无效包不切换。 |
| IOS-PLAY | GET /api/tv/playback-sessions/current?accountNamespace=…&venueId=…；POST preview、:id/start、:id/pause、:id/resume、:id/terminate | 控制都携带场馆、命名空间和 UUID。预览和开始都包含字符串 scheduleId、数字 courseId、毫秒开始时间和 checksum；开始还包含 5000 毫秒延迟。以 iOS 后续读取的 session 或 data 校验状态转移。 |
| IOS-START | POST /api/tv/playback-sessions/start-from-schedule | 从空闲状态一键开始，保留课表 ID 并进入 RUNNING。 |
| IOS-PLAN | POST /api/tv/course-plan/show | scheduleId、courseId、courseName 及空字符串或真实 playbackSessionId 可用于投屏。校验传给 MQTT 网关的课程与会话。 |
| IOS-MEDIA | GET /api/actions/:id/thumbnail；AVPlayer 对 /api/media/:filename 发出字节读取 | 缓存缩略图以 JPEG 字节返回，缺少动作视频时返回 404。视频支持不携带会话凭据的范围请求。直连对象存储和 /infini/media/ 静态目录由外部媒体服务提供。 |
