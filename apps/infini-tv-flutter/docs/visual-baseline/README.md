# Android TV 视觉基线（仅静态审查）

日期：2026-11-19。静态登记完成，真机视觉基线未完成。未写 UI、未联网、未构建、未安装、未操作设备、未录屏。只写本目录。

## 文件

- `baseline.json`：8 页、94 个状态/边界，控制器、布局、样式、操作、资源及缺口。
- `source-evidence.json`：40 个完整资源 XML 树和行号、控制器/视觉语句索引、二进制资源尺寸和 SHA256。
- `README.md`：逐页摘要和待用户证据。

源码根目录：`/Users/chenruixin/Documents/project/ai infini/apps/tv-android`。HEAD：`503ce5ae47802228cb4c6a4d2170ccb3d0b927fc`。源码版本 `1.0.77 (77)` 不等于设备版本。需求文档未跟踪，已单独登记 SHA256。APK、设备配置与截图均缺失。

## 证据边界

XML 不是最终画面：还需 Java set*、post 测量和 autoSize。视觉语句索引是单行定位摘录，不是完整公式或运行可达证明。所有状态 `device_verified=false`、`screenshot=null`。未发现独立视图不等于该状态已验证。

不重复 session/纯业务审查，不创建 UI 测试，不声明 TDD Red/Green/Refactor 已发生。设计稿和资源图片不是真机截图。PLAYBACK/FINISH 第一阶段保留 Android 原生整页，其他页面后续再由 Flutter 复刻。

## 共用约束

- 物理 1/3/5 请求竖屏，2/4 请求横屏；设备是否遵守未知。
- 字体依赖 Android 系统，无打包字体；dp/sp/px 和 density/fontScale 必须区分。
- 颜色在 colors.xml，主题在 themes.xml；动态覆盖必须按调用路径读取。
- 除设置外 Back 调父类；无显式 DPAD/nextFocus/requestFocus。点击监听不能证明遥控可达。
- 课表显示前3个非空项；点击先预览，同步中显示等待。

## 逐页登记

### SELECTOR

后续归属：`flutter`。真机截图**缺失**，行为**未实测**。

XML：`selectorPanel`（8）、`settingsButton`（1069）。

入口：`MainActivityPairingAndUpdateController.java:70 showSelector`；`MainActivityPairingAndUpdateController.java:206 updateSelectorPairingUi`；`MainActivityPairingAndUpdateController.java:216 createPairingQrBitmap`；`MainActivityPairingAndUpdateController.java:154 updateDeviceMetaViews`。

- 根竖向居中，padding 28dp；QR ImageView 300dp、padding 8dp；生成位图为 dpToPx(260)，不能等同最终呈现尺寸。
- showSelector 请求 UNSPECIFIED 方向；绑定后 openScreen 路由物理 1/3/5 竖屏，2/4 横屏。XML 没有五个本地选择按钮；bindScreenButton 只有定义，changeScreenButton 被 GONE。
- 品牌 34sp bold；提示 16sp bold；设备元信息 13sp；配对码 30sp bold；QR 面板 padding 24dp。

操作：扫码/配对成功由控制器回调进入对应课表；全局设置齿轮点击打开设置，未显式声明可遥控聚焦。 仅 SETTINGS 的 onBackPressed 有专门分支；其他页面调用 super.onBackPressed()。未发现自定义 DPAD/dispatchKeyEvent/nextFocus/requestFocus；不能据此认定返回会回课表、关闭覆盖层或发送 terminate。系统返回、保活重入与焦点路径待真机证据。

资源：bg_tv_root_gradient；bg_qr_panel；bg_screen_chip；ZXing 动态黑白 QR，不保存真实配对数据。

| 状态 ID | 条件 | 静态画面／缺口 |
| --- | --- | --- |
| `SELECTOR.unbound_qr` | 未绑定/解除绑定/showSelector | 品牌、设备元信息、配对码、二维码与 Coach 提示。 |
| `SELECTOR.qr_generation_failure` | QRCodeWriter 抛 WriterException | 返回白色 bitmap；未见错误文本或重试按钮。 |
| `SELECTOR.pair_code_placeholder` | currentPairToken 为空时更新元信息 | 配对码 '--'；一般随后 ensurePairToken，不证明会被用户看见。 |
| `SELECTOR.assigned` | 合法绑定回调/openScreen | selectorPanel GONE，contentPanel VISIBLE，进入对应课表。 |
| `SELECTOR.loading_failure_offline_not_distinct` | 需求要求加载/失败/断网覆盖 | 当前选择页未发现独立加载、配对失败或断网提示；不能凭空补画面。 |
| `SELECTOR.long_text` | 设备元信息/提示长文本 | 品牌 maxLines=1，说明 maxLines=2；实际溢出和俄文字形未验证。 |

### VERTICAL_SCHEDULE

后续归属：`flutter`。真机截图**缺失**，行为**未实测**。

XML：`contentTopBar`（106）、`pageTitle`（154）、`pageSubtitle`（167）、`verticalSchedulePanel`（224）、`scheduleStateText`（231）、`scheduleList`（244）。

入口：`MainActivityScreenPlaybackController.java:336 renderVerticalSchedule`；`MainActivityScreenPlaybackController.java:389 bindScheduleItems`；`MainActivityScreenPlaybackController.java:422 limitScheduleCards`；`MainActivityRemotePlaybackController.java:423 syncTodaySchedule`；`MainActivityScheduleUiController.java:197 createVerticalScheduleCard`。

- 最多前三个非空项；列表和状态区宽 min(screenWidth*0.88,936dp)，居中；标题+日期+分隔线。
- 卡片 topMargin 24dp，padding(horizontal=26dp,vertical=24dp)，minHeight 268dp；图标 132dp FIT_CENTER，正文左距 32dp；metrics 四等分。
- 标题 38sp 自动24..38、2行；描述22sp 自动15..22、3行；metric 高88dp，label15sp，value22sp；Switch 长值可2行。
- 卡片 bg_schedule_card: 8dp radius, 2dp tv_outline；背景 tv_schedule_background；文字 tv_text_main/subtle；金色标签。
- 实际动态覆盖见 ReadyResponsiveController.applyResponsiveLayout/updateScheduleLayoutBounds。

操作：卡片 clickable/focusable，点击 startCourse 进入预览，不是立即正式播放；同步中点击显示等待。 卡片背景是 shape，不是 focused selector；焦点高亮与初始位置未验证。 仅 SETTINGS 的 onBackPressed 有专门分支；其他页面调用 super.onBackPressed()。未发现自定义 DPAD/dispatchKeyEvent/nextFocus/requestFocus；不能据此认定返回会回课表、关闭覆盖层或发送 terminate。系统返回、保活重入与焦点路径待真机证据。

资源：bg_schedule_card；bg_schedule_info_chip；bg_schedule_metric_chip；课程 logoSource 外部图片；加载失败回退 logoText；bg_schedule_badge_* 仅辅助函数存在，当前 createScheduleHeader 未调用，不能视为已显示。

| 状态 ID | 条件 | 静态画面／缺口 |
| --- | --- | --- |
| `VERTICAL_SCHEDULE.initial_loading` | 进入课表 | 正在同步今日课程资源...；清空列表。 |
| `VERTICAL_SCHEDULE.sync_progress` | 同步回调 total>0 | message + 换行 + 同步进度 completed/total · percent%；total<=0 只有 message。 |
| `VERTICAL_SCHEDULE.refreshing` | 非 immediate 同步 | 显示检测到课程更新及重新同步资源/数据文案；旧列表是否同时保留按具体路径验证，不假设全屏替换。 |
| `VERTICAL_SCHEDULE.empty` | 无课表或过滤后为空 | 今天还没有排课。 |
| `VERTICAL_SCHEDULE.success_1_to_3` | 存在课程 | 隐藏状态文案，显示前1..3个非空课表卡；超过三条不显示第4条。 |
| `VERTICAL_SCHEDULE.sync_error_offline` | 同步异常/断网导致同步失败 | 同步课程资源失败，请检查网络后重试。 |
| `VERTICAL_SCHEDULE.selection_while_syncing` | 同步期间选择课程 | 正在下载今日课程资源，请稍候进入课程。无独立按钮。 |
| `VERTICAL_SCHEDULE.logo_fallback` | logoSource 缺失或图片加载失败 | ImageView 隐藏；logoText 居中最多3行且自动缩小。 |
| `VERTICAL_SCHEDULE.long_text` | 名称/描述/指标长文本 | 按对应卡片 autoSize/maxLines/ellipsize=end；数字/长 Switch 值另有两行分支。 |

### HORIZONTAL_SCHEDULE

后续归属：`flutter`。真机截图**缺失**，行为**未实测**。

XML：`horizontalPlaybackPanel`（528）、`horizontalLoadingText`（539）、`horizontalScheduleScroll`（550）、`horizontalScheduleList`（586）。

入口：`MainActivityScreenPlaybackController.java:351 renderHorizontalScreen`；`MainActivityHorizontalScheduleController.java:156 syncHorizontalCourse`；`MainActivityHorizontalScheduleController.java:247 bindHorizontalSchedule`；`MainActivityHorizontalScheduleController.java:326 calculateHorizontalScheduleRowHeight`；`MainActivityScheduleUiController.java:243 createHorizontalScheduleCard`。

- 横屏课表复用 horizontalPlaybackPanel；外层 contentPanel padding 清零，但内部 XML padding 24dp。顶部 pageTitle/subtitle/divider 隐藏，列表自带标题，subtitle 清空隐藏。
- 每行一个卡片，最多前三个非空项；行高 clamp(shortSide*0.2,178dp,226dp)，间隔 8dp；isPortraitViewport 时改用竖屏卡。
- 紧凑卡 padding(18dp,16dp)，图标 76dp；标题 26sp 自动 16..26 一行；描述 15sp 自动 10..15 一行；metrics 宽390dp 高58dp，分列88/92/92/104dp。
- 卡片 bg_schedule_card: 8dp radius, 2dp tv_outline；背景 tv_schedule_background；文字 tv_text_main/subtle；金色标签。
- 实际动态覆盖见 ReadyResponsiveController.applyResponsiveLayout/updateScheduleLayoutBounds。

操作：卡片 clickable/focusable，点击 startCourse 进入预览，不是立即正式播放；同步中点击显示等待。 卡片背景是 shape，不是 focused selector；焦点高亮与初始位置未验证。 仅 SETTINGS 的 onBackPressed 有专门分支；其他页面调用 super.onBackPressed()。未发现自定义 DPAD/dispatchKeyEvent/nextFocus/requestFocus；不能据此认定返回会回课表、关闭覆盖层或发送 terminate。系统返回、保活重入与焦点路径待真机证据。

资源：bg_schedule_card；bg_schedule_info_chip；bg_schedule_metric_chip；课程 logoSource 外部图片；加载失败回退 logoText；bg_schedule_badge_* 仅辅助函数存在，当前 createScheduleHeader 未调用，不能视为已显示。

| 状态 ID | 条件 | 静态画面／缺口 |
| --- | --- | --- |
| `HORIZONTAL_SCHEDULE.initial_loading` | 进入课表 | 初始同步资源文案随后可能改为同步数据；居中 loadingText。 |
| `HORIZONTAL_SCHEDULE.sync_progress` | 同步回调 total>0 | message + 换行 + 同步进度 completed/total · percent%；total<=0 只有 message。 |
| `HORIZONTAL_SCHEDULE.refreshing` | 非 immediate 同步 | 显示检测到课程更新及重新同步资源/数据文案；旧列表是否同时保留按具体路径验证，不假设全屏替换。 |
| `HORIZONTAL_SCHEDULE.empty` | 无课表或过滤后为空 | 今天还没有排课。 |
| `HORIZONTAL_SCHEDULE.success_1_to_3` | 存在课程 | 隐藏状态文案，显示前1..3个非空课表卡；超过三条不显示第4条。 |
| `HORIZONTAL_SCHEDULE.sync_error_offline` | 同步异常/断网导致同步失败 | 同步横屏课程资源失败，请检查网络后重试。 |
| `HORIZONTAL_SCHEDULE.selection_while_syncing` | 同步期间选择课程 | 正在下载今日课程资源，请稍候进入课程。无独立按钮。 |
| `HORIZONTAL_SCHEDULE.logo_fallback` | logoSource 缺失或图片加载失败 | ImageView 隐藏；logoText 居中最多3行且自动缩小。 |
| `HORIZONTAL_SCHEDULE.long_text` | 名称/描述/指标长文本 | 按对应卡片 autoSize/maxLines/ellipsize=end；数字/长 Switch 值另有两行分支。 |
| `HORIZONTAL_SCHEDULE.portrait_viewport` | 横屏编号但测得竖向 viewport | 使用竖屏卡片，列表宽度受88%/936dp约束。 |

### SETTINGS

后续归属：`flutter`。真机截图**缺失**，行为**未实测**。

XML：`settingsPanel`（907）、`settingsBackButton`（926）、`settingsTitle`（931）、`settingsContent`（952）。

入口：`MainActivitySettingsPlanController.java:217 showSettingsHome`；`MainActivitySettingsPlanController.java:264 showAppVersionInfo`；`MainActivitySettingsPlanController.java:281 showAppPackageList`；`MainActivitySettingsPlanController.java:301 renderAppPackageList`；`MainActivitySettingsPlanController.java:351 createSettingsItem`；`MainActivitySettingsPlanController.java:242 handleSettingsBack`；`MainActivitySettingsPlanController.java:403 onBackPressed`。

- 全屏覆盖层 padding28dp；顶部返回按钮、30sp标题；下方 ScrollView 动态条目。
- 条目 padding22/18dp、bottomMargin14dp；8dp圆角、1dp描边。
- 条目标题22sp bold，副标题15sp，间距8dp，均单行 ellipsize=end。

操作：条目 clickable/focusable；信息块也用空点击监听的相同条目。 子页返回设置首页；首页返回隐藏设置面板、恢复齿轮。隐藏操作没有显式焦点恢复。 选择版本直接进入更新流程，未发现确认对话框。

资源：bg_tv_root_gradient；bg_outline_button；动态 GradientDrawable tv_schedule_card/tv_outline。

| 状态 ID | 条件 | 静态画面／缺口 |
| --- | --- | --- |
| `SETTINGS.home` | 点击设置 | 仅 App版本信息、App版本列表两项。未见语言/网络/缓存/解绑设置表单。 |
| `SETTINGS.version` | 选择 App版本信息 | 当前版本、设备ID、屏幕、场馆；缺值显示未生成/未绑定屏幕/未绑定场馆。 |
| `SETTINGS.packages_loading` | 进入版本列表 | 正在拉取版本列表 / 请稍候...。 |
| `SETTINGS.packages_success` | 包列表非空 | label 或 TV+version；当前版本标记；副标题版本、MB、更新时间。 |
| `SETTINGS.packages_empty` | 包列表空 | 暂无可安装版本 / 服务器没有返回 TV App 安装包。 |
| `SETTINGS.packages_error_offline` | 加载抛异常 | 版本列表加载失败 + error.getMessage；重试条目。 |
| `SETTINGS.invalid_package` | 选择的包没有下载地址 | 追加 无法安装 / 这个版本没有下载地址。 |
| `SETTINGS.long_text` | label/设备/场馆/错误过长 | 标题与副标题单行尾部省略，完整错误信息可能不可见。 |

### UPDATE

后续归属：`flutter_overlay_with_native_system_handoff`。真机截图**缺失**，行为**未实测**。

XML：`updatePanel`（961）、`updateCard`（969）、`updateProgressBar`（1003）、`updateActionRow`（1036）。

入口：`MainActivityPairingAndUpdateController.java:241 setUpdateUiState`；`MainActivityPairingAndUpdateController.java:281 refreshUpdateActionButtons`；`MainActivityPairingAndUpdateController.java:316 installAppUpdateFromRemote`；`MainActivityPairingAndUpdateController.java:433 installDownloadedApk`；`MainActivityInstallerAndAudioController.java:218 launchApkInstaller`；`MainActivityInstallerAndAudioController.java:256 tryManualInstallFromUpdateUi`。

- 全屏 tv_overlay，padding28dp；中央满宽自适应高卡片padding32dp；进度条16dp，0..100。
- 动作行权限按钮和手动安装按钮条件显示，两者都显示时14dp间距。
- 标题28sp金色、版本16sp、副文16sp最多3行省略、百分比30sp bold。

操作：updatePanel/card/手动按钮点击均尝试安装；未下载时点击可显示无可安装包错误。 权限按钮打开系统未知来源安装设置；系统安装器不属于该XML；不执行安装。 仅 SETTINGS 的 onBackPressed 有专门分支；其他页面调用 super.onBackPressed()。未发现自定义 DPAD/dispatchKeyEvent/nextFocus/requestFocus；不能据此认定返回会回课表、关闭覆盖层或发送 terminate。系统返回、保活重入与焦点路径待真机证据。

资源：bg_tv_panel_glow；tv_overlay #F2090B11；系统 ProgressBar 和系统权限/安装界面（缺实际设备证据）。

| 状态 ID | 条件 | 静态画面／缺口 |
| --- | --- | --- |
| `UPDATE.hidden_idle` | clearUpdateUiState | 面板GONE，状态IDLE。 |
| `UPDATE.downloading` | 更新开始/下载回调 | TV 正在准备更新；目标版本；进度百分比与回调文案。 |
| `UPDATE.downloaded` | 下载成功 | 下载完成，准备安装...；100%。 |
| `UPDATE.installing_silent` | 尝试静默安装 | 正在尝试静默安装更新...。 |
| `UPDATE.installed` | 静默成功 | 静默安装完成，正在重启应用...；100%。 |
| `UPDATE.installer_fallback` | 静默不可用 | 静默安装不可用，正在打开系统安装器...。 |
| `UPDATE.system_installer` | 安装器启动 | 已打开安装器，请完成更新安装。；真实系统外观未知。 |
| `UPDATE.permission_required` | Android O+ 无安装权限 | 请先允许此应用安装未知来源应用，然后点击下方按钮继续安装。；权限按钮。 |
| `UPDATE.download_error_offline` | 下载异常 | 异常文本/安装包下载失败；此 catch 路径4秒后清除ERROR面板。其他ERROR不等同自动消失。 |
| `UPDATE.missing_apk` | APK不存在 | 安装包不存在，请重新下载。 |
| `UPDATE.installer_error` | 无法打开系统安装器 | 无法打开系统安装器，请检查盒子安装权限。 |
| `UPDATE.manual_without_package` | 无下载文件时点击面板/卡片/按钮 | 当前没有可安装的更新包，请先重新下载更新。 |
| `UPDATE.action_combinations` | 权限缺失 × 本地包存在 × state | 权限按钮独立检查权限；手动按钮需文件存在且DOWNLOADED/INSTALLING/ERROR。 |
| `UPDATE.long_text_missing_version` | 版本空/错误文本长 | 版本信息待确认；版本最多2行，错误最多3行省略。 |

### COURSE_PLAN

后续归属：`flutter`。真机截图**缺失**，行为**未实测**。

XML：`coursePlanPanel`（900）。

入口：`MainActivityCoursePlanController.java:28 showCoursePlanFromRemote`；`MainActivityCoursePlanController.java:129 renderCoursePlanPanel`；`MainActivityCoursePlanController.java:256 createCoursePlanSectionView`；`MainActivityCoursePlanController.java:18 hideCoursePlanPanel`。

- 通过远端展示入口，内容动态生成；不新增本地菜单。
- 实际像素宽>高为landscape：两列、索引交替入左右列、列距18dp；竖屏单列。横屏section/条目按weight分配，>=4节/列进入密集字号。
- 页padding 横clamp(shortSide*.045,28dp,58dp)，竖clamp(shortSide*.055,24dp,46dp)；内容ScrollView。
- COURSE PLAN 金色；课程标题最多2行尾省略；section/item 使用 autoSize、balanced break、禁止断字、includeFontPadding=false。
- 卡片 tv_playback_surface、1dp tv_outline、radius8dp；完整字号公式见 controller 行索引。

操作：面板 clickable/focusable，未见 onClick 关闭、返回按钮或专门返回分支。 hideCoursePlanPanel 由切屏/播放等路径调用；updatePanel 可 bringToFront，但 transitionDesignPanel 有24dp elevation，最终叠层需截图。 仅 SETTINGS 的 onBackPressed 有专门分支；其他页面调用 super.onBackPressed()。未发现自定义 DPAD/dispatchKeyEvent/nextFocus/requestFocus；不能据此认定返回会回课表、关闭覆盖层或发送 terminate。系统返回、保活重入与焦点路径待真机证据。

资源：bg_tv_root_gradient；动态 GradientDrawable；课程计划标题/条目来自展示数据，不当成系统翻译文本。

| 状态 ID | 条件 | 静态画面／缺口 |
| --- | --- | --- |
| `COURSE_PLAN.populated_portrait` | width<=height且计划有sections | 单列，课程名居中，逐节展示。 |
| `COURSE_PLAN.populated_landscape` | width>height且有sections | 双列交替布局，课程名左对齐。 |
| `COURSE_PLAN.fallback_cached_plan` | 传入计划无有效内容 | 回退所匹配课程已有计划；再无内容则空态。 |
| `COURSE_PLAN.empty` | sections为空 | 暂无课程计划。 |
| `COURSE_PLAN.unnamed_section` | section标题为空 | 小节 N。 |
| `COURSE_PLAN.dense_long_text` | 横屏每列>=4节/长条目 | section标题最多1行；其他通常2行；条目横屏最多4或5行、无省略；是否裁剪未验证。 |
| `COURSE_PLAN.loading_error_offline_not_distinct` | 需求加载/失败/断网维度 | 未见独立请求loading/error/offline视图；这里只渲染已给定或回退内容。 |
| `COURSE_PLAN.hidden` | 切屏/播放等路径调用hide | removeAllViews，GONE，取消clickable/focusable。 |

### PLAYBACK

后续归属：`android_native_entire_page_phase_1`。真机截图**缺失**，行为**未实测**。

XML：`verticalPlaybackPanel`（285）、`playbackStatusGroup`（292）、`playbackScrollView`（496）、`warmupRowsContainer`（511）、`trainingCardsContainer`（517）、`horizontalPlaybackPanel`（528）、`horizontalContentPanel`（595）、`transitionDesignPanel`（824）。

入口：`MainActivityRemotePlaybackController.java:348 renderPreviewState`；`MainActivityHorizontalScheduleController.java:379 refreshPlayback`；`MainActivityTrainingStateController.java:186 updateTrainingPlayback`；`MainActivityPreviewTransitionController.java:296 showTransitionDesignState`；`MainActivityTrainingCardRendererController.java:21 renderTrainingCards`；`MainActivityWaterfallPlaybackController.java:74 updateWaterfallPlayback`。

- 竖屏头部高clamp(shortSide*.22,150dp,238dp)，timer/state权重.28/.72；预览隐藏timer，state满宽。XML的.25/.75不是最终比例。
- 训练显式行1或2列；renderer以5行为间距计算上限，但不截断第6行。normalizeRowLayouts 在声明行不足时补单列；这与需求最多5行/不自动补行存在待确认边界。
- 视频卡按16:9期望尺寸；VideoView prepared后按实际视频比例fit-center，不裁切。宽卡/双列标题27/23sp，station34/30sp，target按长度动态圆圈。
- 瀑布流三行窗口，gap12dp，rowHeight=max(min(width*9/16,max((viewportHeight-24dp)/3,150dp)),150dp)。active dim alpha0，inactive .56；预绑定windowStart..+3（最多4条），不能称只有3播放器。
- 横屏信息页环+状态+连续底部进度条，不是逐段格子；横屏dots/icon/logo被隐藏；正式时长文本只在既有白名单场馆且total>0时显示。
- 全屏过渡overlay elevation24dp；横/竖环位置不同；SWITCH动态A/B两轨箭头，9段明暗随进度变化；subtitle/logo强制隐藏。
- 普通蓝#236EE8；READY/REST红#E45245；HYDRATE及冷身前FINISH蓝绿#51A9C5；MOVE_STATION/MOVE_ZONE/SWITCH绿#2CBE78；WORK全屏暗背景。
- 竖屏dot16dp、gap12dp；RingProgressView圆端，从-90度画360*p，无thumb；普通头部倒计时mm:ss，过渡<60为整数，否则m:ss。
- 所有 responsive clamp、XML autoSize 与系统字体交互只能在目标 density/fontScale 下确认，不能把px当Flutter逻辑像素。

操作：预览容器 click 监听 beginPreviewedCourse；未见显式遥控OK/播放暂停映射或焦点请求。 暂停刷新仍复用当前阶段画面，未见独立PAUSED遮罩；不能断言所有视频帧已暂停。 播放/暂停/恢复/终止只登记UI入口和画面，不重复session/时间线业务审查。 仅 SETTINGS 的 onBackPressed 有专门分支；其他页面调用 super.onBackPressed()。未发现自定义 DPAD/dispatchKeyEvent/nextFocus/requestFocus；不能据此认定返回会回课表、关闭覆盖层或发送 terminate。系统返回、保活重入与焦点路径待真机证据。

资源：bg_playback_*；bg_training_card；bg_stage_dot_*；icon_heart.png；icon_water.png；icon_cicle.png；本地课程MP4（未提供hash/媒体fixture）；warm.mp3/cool.mp3/ding.mp3/end.mp3（本轮不验音效）；RingProgressView / TimelineProgressView / SwitchFlowLineView 自绘。

| 状态 ID | 条件 | 静态画面／缺口 |
| --- | --- | --- |
| `PLAYBACK.preview_grid` | 竖屏首Pod多屏cards | PREVIEW标题，timer隐藏；训练单/双列卡。 |
| `PLAYBACK.preview_waterfall` | 竖屏首Pod单屏组 | PREVIEW+瀑布流，首行active。 |
| `PLAYBACK.preview_empty` | 竖屏首Pod无cards | showPlaybackMessage空hint；不是另加说明页。 |
| `PLAYBACK.preview_horizontal` | 2/4有可预览训练state | 显示首训练state，可能WORK而非PREVIEW；无state才PREVIEW/00:00。 |
| `PLAYBACK.missing_script` | course=null | SCRIPT或PREVIEW及当前课程没有可播放/预览的课程脚本。 |
| `PLAYBACK.warmup_ready` | 热身准备 | 竖屏先渲染热身第一项，红timer，READY FOR换行WARM UP；横屏环+同文案。 |
| `PLAYBACK.warmup` | 热身动作 | 竖屏瀑布流、当前序号/总数、计时；stageLabel虽setText但XML默认gone，不能断言WARM UP可见；横屏WARM UP。 |
| `PLAYBACK.workout_ready` | 正式训练准备 | 初始训练内容+READY FOR换行WORKOUT；横屏环状态。 |
| `PLAYBACK.training_grid` | 多屏普通/AB训练 | 显式混排1/2列、动作名、站号、可选target；timer/stage/dots。 |
| `PLAYBACK.training_waterfall` | 单屏训练组 | 瀑布流active行更新并滚动，其他行暗化。 |
| `PLAYBACK.training_message_only` | state.messageOnly | 保留头部，清空/隐藏两类卡片；无额外错误说明。 |
| `PLAYBACK.empty_screen_transition` | 该显示屏无动作但有参考训练state | 全屏WORK或对应transition，计时仍展示，无视频卡。 |
| `PLAYBACK.training_state_absent` | state=null | 00:00/TRAINING消息路径；hint空。 |
| `PLAYBACK.cooldown_ready_finish` | 冷身前准备 | 全屏FINISH倒计时，蓝绿背景；不是最终祝贺页。 |
| `PLAYBACK.cooldown` | 冷身动作 | 竖屏瀑布流；横屏COOL DOWN+环。 |
| `PLAYBACK.waterfall_empty` | section无items | showPlaybackMessage(0,stageLabel,fallbackHint)。 |
| `PLAYBACK.media_missing_grid` | 无可播放本地路径 | 暗背景+站号占位，动作caption/站号/target仍在。 |
| `PLAYBACK.media_error_grid` | VideoView onError | video GONE；不会自动创建缺文件时的站号中央占位；周边caption仍在。 |
| `PLAYBACK.media_missing_or_error_waterfall` | 缺本地媒体或播放器错误 | 隐藏video，显示动作名或暂无视频占位。 |
| `PLAYBACK.paused` | 权威PAUSED被应用 | 现有阶段渲染，ticker停止；未发现专用暂停遮罩/文字。视频循环是否继续需实测。 |
| `PLAYBACK.long_text` | 长动作名/target/station/阶段 | caption最多2行ellipsis，station单行ellipsis，target2行autoSize；横状态2/3行。 |
| `PLAYBACK.offline_no_dedicated_overlay` | 已进入播放后断网 | 本次UI入口未发现专用断网覆盖层；不得推断断网时实际播放连续性。 |
| `PLAYBACK.rest_full` | 竖屏 fullScreenTransition=true；横屏 transitionType非空 | 全屏REST：环倒计时+图标/AB示意+标题；标题MOVE STATION/MOVE ZONE换行。 |
| `PLAYBACK.rest_cards_tail` | 竖屏fullScreenTransition=false | 恢复视频卡/瀑布流与主题头部；横屏仍走全屏。fullScreen阈值 remaining > max(round(total*2/3),1)，不是固定秒数。 |
| `PLAYBACK.switch_full` | 竖屏 fullScreenTransition=true；横屏 transitionType非空 | 全屏SWITCH：环倒计时+图标/AB示意+标题；标题MOVE STATION/MOVE ZONE换行。 |
| `PLAYBACK.switch_cards_tail` | 竖屏fullScreenTransition=false | 恢复视频卡/瀑布流与主题头部；横屏仍走全屏。fullScreen阈值 remaining > max(round(total*2/3),1)，不是固定秒数。 |
| `PLAYBACK.move_station_full` | 竖屏 fullScreenTransition=true；横屏 transitionType非空 | 全屏MOVE_STATION：环倒计时+图标/AB示意+标题；标题MOVE STATION/MOVE ZONE换行。 |
| `PLAYBACK.move_station_cards_tail` | 竖屏fullScreenTransition=false | 恢复视频卡/瀑布流与主题头部；横屏仍走全屏。fullScreen阈值 remaining > max(round(total*2/3),1)，不是固定秒数。 |
| `PLAYBACK.move_zone_full` | 竖屏 fullScreenTransition=true；横屏 transitionType非空 | 全屏MOVE_ZONE：环倒计时+图标/AB示意+标题；标题MOVE STATION/MOVE ZONE换行。 |
| `PLAYBACK.move_zone_cards_tail` | 竖屏fullScreenTransition=false | 恢复视频卡/瀑布流与主题头部；横屏仍走全屏。fullScreen阈值 remaining > max(round(total*2/3),1)，不是固定秒数。 |
| `PLAYBACK.hydrate_full` | 竖屏 fullScreenTransition=true；横屏 transitionType非空 | 全屏HYDRATE：环倒计时+图标/AB示意+标题；标题MOVE STATION/MOVE ZONE换行。 |
| `PLAYBACK.hydrate_cards_tail` | 竖屏fullScreenTransition=false | 恢复视频卡/瀑布流与主题头部；横屏仍走全屏。fullScreen阈值 remaining > max(round(total*2/3),1)，不是固定秒数。 |
| `PLAYBACK.work_full` | 空动作屏等生成WORK transition | 暗底白环、WORK标题，无icon。 |
| `PLAYBACK.switch_set_rest_label` | SWITCH课程组间rest分支 | 静态stageProgress/transitionType仍写SWITCH，不私自改REST；登记待确认。 |

### FINISH

后续归属：`android_native_phase_1`。真机截图**缺失**，行为**未实测**。

XML：`finishPanel`（453）、`finishLogoImage`（471）、`finishFallbackText`（481）。

入口：`MainActivityTrainingLayoutController.java:373 showFinishState`；`MainActivityTrainingLayoutController.java:442 bindFinishContent`；`MainActivityTrainingLayoutController.java:485 showFinishFallback`；`MainActivityTrainingLayoutController.java:399 returnToScheduleListAfterFinish`；`MainActivityHorizontalProgressController.java:173 showHorizontalFinishState`；`MainActivitySettingsPlanController.java:73 prepareFinishContentLayout`。

- 复用verticalPlaybackPanel内的finishPanel，横屏也走此容器；隐藏计时、滚动视频等。
- logo FIT_CENTER；竖maxWidth clamp(shortSide*.7,220dp,560dp)，maxHeight clamp(shortSide*.38,120dp,320dp)；横对应width*.46 360..900dp、height*.38 220..460dp。
- 最终祝贺页面与PLAYBACK.cooldown_ready_finish不同；scheduleFinishReturn登记30秒回课表。
- CONGRATULATION白色bold，运行时强制单行；横字号clamp(shortSide*.09,46sp,92sp)，竖*.085,30..52sp。

操作：没有本地确认/继续按钮；自动回课表。没有显式焦点恢复。 仅 SETTINGS 的 onBackPressed 有专门分支；其他页面调用 super.onBackPressed()。未发现自定义 DPAD/dispatchKeyEvent/nextFocus/requestFocus；不能据此认定返回会回课表、关闭覆盖层或发送 terminate。系统返回、保活重入与焦点路径待真机证据。

资源：课程logoSource外部图片/本地缓存；未提供实际素材；tv_playback_background；end.mp3关联音效资源（未验证播放时机）。

| 状态 ID | 条件 | 静态画面／缺口 |
| --- | --- | --- |
| `FINISH.logo_loading` | logoSource非空，异步图片未完成 | image与祝贺文字都GONE，暂时空白，无spinner。 |
| `FINISH.logo_success` | 图片加载成功 | 显示logo+CONGRATULATION，文字topMargin18dp。 |
| `FINISH.logo_missing_or_error_offline` | 无logo或加载失败 | logo隐藏，仅CONGRATULATION，文字topMargin0。 |
| `FINISH.auto_return` | 结束显示后定时回调 | 30秒返回对应课表；未验证设备真实计时/重新进入。 |
| `FINISH.long_text_or_large_logo` | 系统字体/大logo/小viewport | 单行固定文案与maxWidth/maxHeight；裁切未知，需同设备截图。 |

## UI 文本与 i18n

- strings.xml只有app_name；未发现values-en/values-ru等locale目录，未发现res/font。
- XML与Java直接硬编码中文/英文混排；UI文案含设置、课表、暂无视频、错误、PREVIEW/WORK/REST等；须后续独立批准后抽资源，本轮不修。
- 日期固定Locale.CHINA，数字/时长常用Locale.US；MB/s/SET/POD/站号展示与动态业务字段要分开。
- CONGRATULATION、icon_cicle文件拼写、WAITING/PREVIEW等原样登记；不静默纠错。
- 齿轮为文本字形，不是固定icon资产；不同系统字体可能改变样式。QR/图片未见contentDescription资源。
- 长文本存在单行省略、autoSize、无省略但限行等不同策略；俄文字形与真实文本覆盖未验证。

## 待确认差异

- 需求提及选择屏幕/设置配置等能力，不等同旧UI实际提供按钮；当前扫码主导、设置仅两项。
- 课表badge辅助函数和drawable存在，但当前卡头只加入number/topic；不能把进行中/已结束标记当已呈现。
- getReadyPanel、horizontalTransitionPanel、horizontalPlaceholderPanel有XML，但当前主路径多为隐藏/替代；不按XML占位文字发明页面。
- 显式行不足时normalizeRowLayouts会追加单列；renderer不硬截断5行。只登记布局边界，不重复课程业务审查。
- PLAYBACK的冷身前FINISH和真正FINISH页面不同；暂停未见独立视觉遮罩。
- overlay bringToFront与transition elevation24dp同时存在；静态不能保证最终盖住关系。
- 无自定义焦点图和除设置之外的返回处理；不能把Back实现为terminate或保证回课表。

## 待用户证据

- **EV-01**：旧APK文件或SHA256、实际安装版本、对应commit；目前只有源码声明版本。
- **EV-02**：目标盒子型号/Android版本、物理和逻辑分辨率、density/scaledDensity/fontScale、语言、屏幕旋转/overscan/insets配置。
- **EV-03**：八页各已登记状态的原尺寸截图；至少真实1/3/5竖屏与2/4横屏各一组，含0/1/3课表、加载失败、计划空/密集、设置错误、更新状态。
- **EV-04**：遥控器逐键记录：初始焦点、四方向、OK、Back、长按、滚动、关闭设置后的焦点；播放预览/正式/暂停/结束/更新/课程计划分别记录。无需本轮录屏。
- **EV-05**：匿名课程展示fixture与授权logo/视频hash；混排行、1/6/8/10卡、target长文本、缺媒体/坏媒体、空动作屏、各过渡首段/尾段截图。
- **EV-06**：现有中文/英文/俄文环境截图及期望文案确认；区别系统UI翻译与用户课程文本，保留当前CONGRATULATION等拼写待批准。
- **EV-07**：设置/课程计划/更新/transition同时存在的层级截图；系统安装权限与安装器截图仅由用户提供，不执行安装。
- **EV-08**：1:1截图比对的区域mask、像素容差、字体抗锯齿容差与已知缺陷处置；当前不自定通过阈值。

请以 `PAGE.state` 标识已有截图/行为记录，附版本、设备、匿名展示fixture；二维码/设备ID/场馆标识需脱敏。本清单不是设备操作授权，不要求录屏。

## 校验

完成 XML 解析、JSON 反解析、登记方法与 XML ID 查找。未运行 App、视觉测试或设备行为测试；不声明1:1验收通过。
