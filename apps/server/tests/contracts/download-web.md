# Download Web 的公开 APK 接口

来源为 `apps/download-web/main.js` 的 `loadPackages`、`createPackageCard` 和刷新按钮。首次加载和手动刷新均匿名发出带时间戳的 GET，选择版本后浏览器按链接发起 GET。网页以返回数组的第一项作为最新版。

| 用例 | 方法与路径 | 输入与预期 |
| --- | --- | --- |
| DW-01 首次加载 | GET /api/app-packages?platform=tv&_=时间戳 | 空目录返回 200 与空的 data.packages，可显示零个安装包。 |
| DW-02 刷新及解析 | GET /api/app-packages?platform=tv&_=时间戳 | 先读取一个 TV 版本，再将新的 TV 包与教练包加入目录并刷新。结果仅含 TV，按新版在前排列。逐项核对版本、标签、文件名、修改时间、大小、SHA-256 和相对下载路径。 |
| DW-03 下载所选版本 | GET /api/app-packages/files/:encodedFilename | 使用清单实际提供的链接访问含中文、空格和井号的 APK 文件。页面的 filename 回退拼出相同路径。内容类型、长度、字节和计算的 SHA-256 与清单一致。 |
| DW-04 版本撤回 | 同上及刷新列表 GET | 列表生成后撤回文件，旧链接返回 404，再次刷新后该版本消失。 |

执行入口是转发后的服务端路径。公网前缀 /infini、浏览器 DOM、操作系统保存与 APK 签名安装需要单独验证。文件系统里的 APK 样本只用于核对 HTTP 传输。
