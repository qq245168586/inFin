# 网页模拟器服务端请求用例

模拟器从已登录的课程页面打开，复用 course-web 的 Cookie 和公开会话标识。依据为 apps/websimulator/src 下的 WebSimulatorApp.tsx、api.ts、browserSession.ts、mediaCache.ts、diagnostics.ts、runtime.ts 及 packages/shared/src/browser-session.ts。以下请求从反向代理后的应用入口执行。

| 用例 | 实际请求与输入 | 预期 |
| --- | --- | --- |
| SIM-COURSE-01 | GET /api/meta?courseId=101&courseDetail=full&includeSchedules=0&includeTemplates=0，使用课程端 Cookie | 目标课程含完整脚本、屏位和动作引用，其他可见课程仅返回摘要，有解析视频所需的动作，排课和模板为空 |
| SIM-COURSE-02 | 同一查询指定不存在的课程 | 200，courses 数组中没有该 ID，不返回其他课程的脚本；页面据此提示课程不可用 |
| SIM-AUTH-01 | 课程端访问租期过期后 GET /api/meta，再 POST /api/browser-auth/course-web/refresh（{}），重试相同 GET | 首次 401 ACCESS_EXPIRED，续期保留会话 ID，重试恢复课程详情 |
| SIM-AUTH-02 | 只有公开会话标识，或仅有教练端 Cookie，仍用 course-web 请求 | 401 SESSION_EXPIRED，不提供课程或接受诊断 |
| SIM-MEDIA-01 | GET /api/media/:filename，从动作提供的同源 URL 下载完整视频 blob | 200、video/mp4、准确的字节数和媒体内容；不存在时 404 |
| SIM-LOG-01 | POST /api/websimulator/diagnostics，一行 NDJSON，x-infini-log-id 与事件 UUID 相同，模拟接收响应前断线后重传 | 首次 201、同 ID 重传 200 且标为重复，ACK 返回原 logId |
| SIM-LOG-02 | 相同入口分别提交错误 Content-Type、损坏事件、无课程 Cookie | 415 INVALID_LOG_CONTENT_TYPE、400 INVALID_LOG_EVENT、401 SESSION_EXPIRED |

Course 登录由课程端负责，只作为测试准备。模拟器不发电视端的开始、暂停或结束命令。前端没有 courseId 或本地 Session 记录时会在请求前返回。浏览器 blob URL、并行预缓存、解码、切屏计时及页面提示需在浏览器验证。部署的 /infini/api 前缀、/infini/media 静态别名、/infini/simulator-media/oss-shanghai/ 代理、外部 OSS/CORS 需在带 Nginx 和真实资源的环境验证。
