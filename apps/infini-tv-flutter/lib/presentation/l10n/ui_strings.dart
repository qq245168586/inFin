import 'package:flutter/widgets.dart';
import '../ui_controller.dart';

class UiStrings {
  const UiStrings(this.language);
  final UiLanguage language;
  static UiStrings of(BuildContext context) =>
      Localizations.of<UiStrings>(context, UiStrings)!;
  String text(UiText key, [Map<String, String> arguments = const {}]) {
    var value = _resources[key]![language.index];
    for (final entry in arguments.entries) {
      value = value.replaceAll('{${entry.key}}', entry.value);
    }
    return value;
  }

  String message(UiMessage value) => text(value.key, value.arguments);
  String packageSize(int bytes) => text(UiText.packageSize, {
    UiArguments.size: ((bytes < 0 ? 0 : bytes) / UiFormats.bytesPerMebibyte)
        .toStringAsFixed(UiFormats.sizeDecimalPlaces),
  });
  String date(DateTime value) {
    final months = _months[language.index];
    return switch (language) {
      UiLanguage.zh => '${value.year}年${value.month}月${value.day}日',
      UiLanguage.en => '${months[value.month - 1]} ${value.day}, ${value.year}',
      UiLanguage.ru => '${value.day} ${months[value.month - 1]} ${value.year}',
    };
  }
}

class UiStringsDelegate extends LocalizationsDelegate<UiStrings> {
  const UiStringsDelegate();
  @override
  bool isSupported(Locale locale) =>
      UiLanguage.values.any((l) => l.name == locale.languageCode);
  @override
  Future<UiStrings> load(Locale locale) async => UiStrings(
    UiLanguage.values.firstWhere(
      (l) => l.name == locale.languageCode,
      orElse: () => UiLanguage.en,
    ),
  );
  @override
  bool shouldReload(UiStringsDelegate old) => false;
}

const _months = <List<String>>[
  [],
  [
    'January',
    'February',
    'March',
    'April',
    'May',
    'June',
    'July',
    'August',
    'September',
    'October',
    'November',
    'December',
  ],
  [
    'января',
    'февраля',
    'марта',
    'апреля',
    'мая',
    'июня',
    'июля',
    'августа',
    'сентября',
    'октября',
    'ноября',
    'декабря',
  ],
];

// Resource ordering follows UiLanguage: Chinese, English, Russian.
const _resources = <UiText, List<String>>{
  UiText.language: ['语言', 'Language', 'Язык'],
  UiText.bootAutostart: ['开机自动启动', 'Start on boot', 'Запуск при включении'],
  UiText.chinese: ['简体中文', '简体中文', '简体中文'],
  UiText.english: ['English', 'English', 'English'],
  UiText.russian: ['Русский', 'Русский', 'Русский'],
  UiText.brand: ['INFINI TV', 'INFINI TV', 'INFINI TV'],
  UiText.brandShort: ['INFINI.', 'INFINI.', 'INFINI.'],
  UiText.settings: ['设置', 'Settings', 'Настройки'],
  UiText.back: ['返回', 'Back', 'Назад'],
  UiText.retry: ['重试', 'Retry', 'Повторить'],
  UiText.close: ['关闭', 'Close', 'Закрыть'],
  UiText.save: ['保存', 'Save', 'Сохранить'],
  UiText.saving: ['正在保存…', 'Saving…', 'Сохранение…'],
  UiText.pairingHint: ['扫码绑定屏幕', 'Pair screen', 'Привязка экрана'],
  UiText.pairCode: ['配对码', 'Pairing code', 'Код сопряжения'],
  UiText.pairCoach: [
    'Coach 屏幕绑定',
    'Coach screen pairing',
    'Привязка экрана Coach',
  ],
  UiText.qrLabel: [
    '屏幕配对二维码',
    'Screen pairing QR code',
    'QR-код сопряжения экрана',
  ],
  UiText.pairingLoading: [
    '正在准备配对…',
    'Preparing pairing…',
    'Подготовка сопряжения…',
  ],
  UiText.pairingExpired: [
    '配对码已过期',
    'Pairing code expired',
    'Код сопряжения истёк',
  ],
  UiText.pairingError: [
    '无法生成配对二维码',
    'Pairing QR code unavailable',
    'QR-код сопряжения недоступен',
  ],
  UiText.pairingAssigned: ['屏幕已绑定', 'Screen paired', 'Экран привязан'],
  UiText.offline: ['网络未连接', 'Offline', 'Нет подключения'],
  UiText.placeholder: ['--', '--', '--'],
  UiText.deviceId: ['设备 ID', 'Device ID', 'ID устройства'],
  UiText.notGenerated: ['未生成', 'Not generated', 'Не создан'],
  UiText.screen: ['屏幕', 'Screen', 'Экран'],
  UiText.screenNumber: ['屏幕 {number}', 'Screen {number}', 'Экран {number}'],
  UiText.unboundScreen: ['未绑定屏幕', 'No screen assigned', 'Экран не назначен'],
  UiText.venue: ['场馆', 'Venue', 'Площадка'],
  UiText.unboundVenue: ['未绑定场馆', 'No venue assigned', 'Площадка не назначена'],
  UiText.scheduleTitle: ['今日课程表', "Today's schedule", 'Расписание на сегодня'],
  UiText.scheduleLoading: [
    '正在同步今日课程资源…',
    "Syncing today's course resources…",
    'Синхронизация ресурсов занятий…',
  ],
  UiText.scheduleRefreshing: [
    '检测到课程更新，正在重新同步…',
    'Course changes found. Syncing…',
    'Обнаружены изменения. Синхронизация…',
  ],
  UiText.scheduleEmpty: [
    '今天还没有排课。',
    'No courses scheduled today.',
    'Сегодня занятий нет.',
  ],
  UiText.scheduleError: [
    '同步课程资源失败，请检查网络后重试。',
    'Course sync failed. Check the connection and retry.',
    'Не удалось синхронизировать занятия. Проверьте подключение.',
  ],
  UiText.syncProgress: [
    '同步进度 {completed}/{total} · {percent}%',
    'Sync {completed}/{total} · {percent}%',
    'Синхронизация {completed}/{total} · {percent}%',
  ],
  UiText.syncWaiting: [
    '正在下载今日课程资源，请稍候进入课程。',
    'Course resources are downloading. Please wait.',
    'Ресурсы занятий загружаются. Подождите.',
  ],
  UiText.unnamedCourse: ['未命名课程', 'Untitled course', 'Занятие без названия'],
  UiText.setLabel: ['Set', 'Set', 'Подход'],
  UiText.workLabel: ['Work', 'Work', 'Работа'],
  UiText.restLabel: ['Rest', 'Rest', 'Отдых'],
  UiText.switchLabel: ['Switch', 'Switch', 'Смена'],
  UiText.versionInfo: [
    'App 版本信息',
    'App version information',
    'Информация о приложении',
  ],
  UiText.packageList: ['App 版本列表', 'App versions', 'Версии приложения'],
  UiText.currentVersion: ['当前版本', 'Current version', 'Текущая версия'],
  UiText.version: ['版本 {version}', 'Version {version}', 'Версия {version}'],
  UiText.packageLoading: [
    '正在拉取版本列表',
    'Loading versions',
    'Загрузка списка версий',
  ],
  UiText.pleaseWait: ['请稍候…', 'Please wait…', 'Подождите…'],
  UiText.packagesEmpty: [
    '暂无可安装版本',
    'No versions available',
    'Нет доступных версий',
  ],
  UiText.packagesError: [
    '版本列表加载失败',
    'Could not load versions',
    'Не удалось загрузить версии',
  ],
  UiText.cannotInstall: ['无法安装', 'Cannot install', 'Установка недоступна'],
  UiText.packageUnavailable: [
    '此版本当前不可安装。',
    'This version is not available for installation.',
    'Эта версия недоступна для установки.',
  ],
  UiText.packageTitle: ['TV {version}', 'TV {version}', 'TV {version}'],
  UiText.packageSize: ['{size} MB', '{size} MB', '{size} МБ'],
  UiText.packageDetails: [
    '{version} · {size} {updated}',
    '{version} · {size} {updated}',
    '{version} · {size} {updated}',
  ],
  UiText.currentPackage: [
    '{title} · 当前版本',
    '{title} · Current version',
    '{title} · Текущая версия',
  ],
  UiText.updateTitle: ['TV 正在准备更新', 'TV update', 'Обновление TV'],
  UiText.versionUnknown: [
    '版本信息待确认',
    'Version not yet available',
    'Версия пока неизвестна',
  ],
  UiText.updateDownloading: [
    '正在下载安装包…',
    'Downloading update…',
    'Загрузка обновления…',
  ],
  UiText.updateDownloaded: [
    '下载完成，准备安装…',
    'Download complete. Preparing installation…',
    'Загрузка завершена. Подготовка установки…',
  ],
  UiText.updateInstalling: [
    '正在尝试静默安装更新…',
    'Attempting silent installation…',
    'Попытка автоматической установки…',
  ],
  UiText.updateInstalled: [
    '安装完成，正在重启应用…',
    'Installed. Restarting app…',
    'Установлено. Перезапуск приложения…',
  ],
  UiText.updateFallback: [
    '正在打开系统安装器…',
    'Opening system installer…',
    'Открытие системного установщика…',
  ],
  UiText.updateSystemInstaller: [
    '已打开安装器，请完成更新安装。',
    'System installer opened.',
    'Системный установщик открыт.',
  ],
  UiText.updatePermission: [
    '请允许此应用安装未知来源应用。',
    'Installation permission is required.',
    'Необходимо разрешение на установку.',
  ],
  UiText.updateError: [
    '安装包下载失败',
    'Update download failed',
    'Ошибка загрузки обновления',
  ],
  UiText.missingPackage: [
    '安装包不存在，请重新下载。',
    'Update package is missing. Download again.',
    'Пакет обновления отсутствует. Загрузите снова.',
  ],
  UiText.installerError: [
    '无法打开系统安装器，请检查安装权限。',
    'Cannot open system installer. Check installation permission.',
    'Не удалось открыть установщик. Проверьте разрешения.',
  ],
  UiText.noInstallPackage: [
    '当前没有可安装的更新包。',
    'No downloaded update package.',
    'Нет загруженного пакета обновления.',
  ],
  UiText.permissionAction: [
    '安装权限',
    'Installation permission',
    'Разрешение на установку',
  ],
  UiText.installAction: ['手动安装', 'Install', 'Установить'],
  UiText.progressPercent: ['{percent}%', '{percent}%', '{percent}%'],
  UiText.coursePlan: ['COURSE PLAN', 'COURSE PLAN', 'ПЛАН ЗАНЯТИЯ'],
  UiText.planEmpty: [
    '暂无课程计划。',
    'No course plan available.',
    'План занятия отсутствует.',
  ],
  UiText.sectionNumber: ['小节 {number}', 'Section {number}', 'Раздел {number}'],
  UiText.actionError: [
    '操作失败，请重试。',
    'Action failed. Please retry.',
    'Ошибка операции. Повторите попытку.',
  ],
  UiText.connectionSettings: [
    '连接配置',
    'Connection settings',
    'Настройки подключения',
  ],
  UiText.apiBase: [
    'HTTPS API 地址',
    'HTTPS API base URL',
    'Базовый URL API (HTTPS)',
  ],
  UiText.broker: ['WSS 消息服务地址', 'WSS broker URL', 'URL брокера (WSS)'],
  UiText.mqttUsername: [
    'MQTT 用户名（可选）',
    'MQTT username (optional)',
    'Имя пользователя MQTT (необязательно)',
  ],
  UiText.mqttPassword: ['MQTT 密码', 'MQTT password', 'Пароль MQTT'],
  UiText.credentials: ['MQTT 凭据', 'MQTT credentials', 'Учётные данные MQTT'],
  UiText.preserveCredentials: [
    '保留已存凭据',
    'Keep stored credentials',
    'Сохранить учётные данные',
  ],
  UiText.replaceCredentials: [
    '替换凭据',
    'Replace credentials',
    'Заменить учётные данные',
  ],
  UiText.clearCredentials: [
    '清除凭据',
    'Clear credentials',
    'Удалить учётные данные',
  ],
  UiText.invalidHttps: [
    '请输入有效的 HTTPS 地址（不含凭据或片段）。',
    'Enter a valid HTTPS URL without credentials or a fragment.',
    'Введите URL HTTPS без учётных данных и фрагмента.',
  ],
  UiText.invalidWss: [
    '请输入有效的 WSS 地址（不含凭据或片段）。',
    'Enter a valid WSS URL without credentials or a fragment.',
    'Введите URL WSS без учётных данных и фрагмента.',
  ],
  UiText.passwordRequired: [
    '请输入新密码，或选择保留或清除凭据。',
    'Enter a new password, or keep or clear credentials.',
    'Введите новый пароль либо сохраните или удалите данные.',
  ],
  UiText.configSaved: ['配置已保存', 'Configuration saved', 'Настройки сохранены'],
  UiText.hidePassword: ['隐藏密码', 'Hide password', 'Скрыть пароль'],
  UiText.showPassword: ['显示密码', 'Show password', 'Показать пароль'],
};
