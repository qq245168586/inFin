# Admin Web HTTP 用例

入口为 `apps/admin-web/src/app/AppRoot.tsx`。共享会话来源为 `packages/shared/src/browser-session.ts`，管理请求来源为 `apps/admin-web/src/pages/venues/api.ts`、`AccountsPage.tsx`、`pages/appVersions/AppVersionsPage.tsx`、`pages/appVersions/AppPackageTable.tsx` 和 `services/api/meta.ts`。表内编号对应同目录的 admin-web.test.ts。

| 用例 | 页面操作 | HTTP 请求 | 验收 |
|---|---|---|---|
| AW-01 | 登录、刷新、退出、退出后恢复 | POST /api/browser-auth/admin-web/{login,refresh,logout} | 客户端专属 Cookie、Session 身份、退出后恢复返回 401 |
| AW-02 | 首页数据及场馆列表、新建、改名、删除 | GET /api/meta；GET、POST /api/admin/venues；PATCH、DELETE /api/admin/venues/:id | 返回元数据和可定位的新场馆，改名后重新读取，删除返回 204，空名返回 400 |
| AW-03 | 账号列表、新建场馆和编辑账号、查找未绑定账号 | GET、POST /api/admin/users；GET /api/admin/users?unbound=1&role=:role&q=:query | 两种角色的实名检索、过滤、列表可回读 |
| AW-03 | 场馆绑定与解绑、重设密码、分配编辑账号课程包 | POST /api/admin/venues/:id/bind-user；GET /api/admin/venues/:id/users；POST /api/admin/users/:id/unbind；PATCH /api/admin/users/:id；PUT /api/admin/users/:id/course-packages | 成员关系、查询结果、密码更换后渠道登录和课程包权限与操作一致 |
| AW-04 | 课程包新建、改名、查找、删除 | GET、POST /api/admin/course-packages；PATCH、DELETE /api/admin/course-packages/:id | 可持久回读名称、描述，删除后列表移除 |
| AW-04 | 场馆启用、切换、移除课程包 | GET、POST /api/admin/venues/:id/course-packages；POST /api/admin/venues/:id/active-course-package；DELETE /api/admin/venues/:id/course-packages/:packageId | 已绑定列表与当前启用包一致，再切回后可解绑 |
| AW-05 | 设备绑定、按场馆或在线筛选、屏幕查看、解绑 | GET /api/admin/tv-devices[?venueId=:id&online=1]；POST /api/admin/tv-devices/{bind,unbind}；GET /api/admin/venues/:id/screens | 设备 ID、屏幕编号、在线及解绑状态；无效屏号返回 400；本地 MQTT 网关收到对应指令 |
| AW-06 | TV、教练安装包上传、版本列表、平台筛选、目录重扫、按链接下载 | POST /api/app-packages/upload?platform=:platform&version=:v&label=:label&notes=:notes&filename=:name；GET /api/app-packages[?platform=tv]；POST /api/app-packages/scan；GET /api/app-packages/files/:name | 上传原始字节、响应 SHA-256、尺寸、版本、下载字节一致，TV 筛选排除教练包，缺失版本返回 400 |
| AW-06 | 设备页按场馆推送版本、版本页按屏幕推送 | POST /api/admin/tv-control；GET /api/tv/screens；POST /api/tv/screens/install-package | 响应及本地网关均有目标设备、场馆、版本和下载链接；缺少安装包返回 404 |

测试通过真实回环 HTTP 调用兼容服务；JSON 状态、安装包文件与 MQTT 网关进程内隔离。上传字节为传输测试样本，TV 的 APK 安装由 Android 端验收。

当前导航没有挂载旧的动作、课程、模板、排期页面。这些文件保留了 /api/actions、/api/action-types、/api/courses、/api/templates、/api/schedules、/api/schedules/copy-last-week、/api/upload/{image,video} 的请求定义；对应业务交互归属 Course Web、Coach Web 的用例。services/api/auth.ts 中的 /api/user/info 也没有来自当前管理页面的调用方。
