import 'package:flutter/material.dart';
import '../../presentation/l10n/ui_strings.dart';
import '../../presentation/tv_theme.dart';
import '../../presentation/ui_controller.dart';
import '../../presentation/widgets/tv_widgets.dart';

enum SettingsRoute { home, version, packages, connection }

class SettingsPage extends StatelessWidget {
  const SettingsPage({
    super.key,
    required this.state,
    required this.route,
    required this.onNavigate,
    required this.onBack,
    required this.onReload,
    required this.onPackage,
    required this.onLanguage,
    required this.onBootAutostart,
  });
  final UiState state;
  final SettingsRoute route;
  final ValueChanged<SettingsRoute> onNavigate;
  final VoidCallback onBack;
  final VoidCallback onReload;
  final ValueChanged<PackageUi> onPackage;
  final ValueChanged<UiLanguage> onLanguage;
  final ValueChanged<bool> onBootAutostart;
  @override
  Widget build(BuildContext context) {
    final strings = UiStrings.of(context);
    final titleKey = switch (route) {
      SettingsRoute.home => UiText.settings,
      SettingsRoute.version => UiText.versionInfo,
      SettingsRoute.packages => UiText.packageList,
      SettingsRoute.connection => UiText.connectionSettings,
    };
    return Padding(
      padding: const EdgeInsets.all(TvTokens.pagePadding),
      child: Column(
        children: [
          PageHeading(title: strings.text(titleKey), onBack: onBack),
          Expanded(
            child: ListView(
              key: PageStorageKey('settings-${route.name}'),
              children: switch (route) {
                SettingsRoute.home => [
                  SettingsItem(
                    title: strings.text(UiText.versionInfo),
                    icon: Icons.info_outline,
                    autofocus: true,
                    onPressed: () => onNavigate(SettingsRoute.version),
                  ),
                  SettingsItem(
                    title: strings.text(UiText.packageList),
                    icon: Icons.system_update,
                    onPressed: () => onNavigate(SettingsRoute.packages),
                  ),
                  SettingsItem(
                    title: strings.text(UiText.connectionSettings),
                    icon: Icons.settings_ethernet,
                    onPressed: () => onNavigate(SettingsRoute.connection),
                  ),
                  Padding(
                    padding: const EdgeInsets.only(bottom: TvSpace.control),
                    child: SwitchListTile(
                      key: const ValueKey('boot-autostart-switch'),
                      value: state.bootAutostart,
                      onChanged:
                          state.bootAutostartBusy ? null : onBootAutostart,
                      contentPadding: const EdgeInsets.symmetric(
                        horizontal: TvSpace.content,
                        vertical: TvSpace.compact,
                      ),
                      shape: const RoundedRectangleBorder(
                        borderRadius: TvTokens.radius,
                      ),
                      tileColor: TvTokens.panel,
                      secondary: const Icon(
                        Icons.power_settings_new,
                        color: TvTokens.brightGold,
                      ),
                      title: Text(
                        strings.text(UiText.bootAutostart),
                        style: const TextStyle(
                          fontSize: TvType.subtitle,
                          fontWeight: FontWeight.bold,
                        ),
                      ),
                    ),
                  ),
                  DropdownButtonFormField<UiLanguage>(
                    style: Theme.of(context).textTheme.bodyMedium!.copyWith(
                      fontSize: TvType.body,
                      height: TvType.lineHeight,
                      color: TvTokens.text,
                    ),
                    key: const ValueKey('language-selector'),
                    value: state.language,
                    decoration: InputDecoration(
                      labelText: strings.text(UiText.language),
                    ),
                    items: [
                      for (final language in UiLanguage.values)
                        DropdownMenuItem(
                          value: language,
                          child: Text(
                            strings.text(switch (language) {
                              UiLanguage.zh => UiText.chinese,
                              UiLanguage.en => UiText.english,
                              UiLanguage.ru => UiText.russian,
                            }),
                          ),
                        ),
                    ],
                    onChanged: (value) {
                      if (value != null) onLanguage(value);
                    },
                  ),
                ],
                SettingsRoute.version => [
                  SettingsItem(
                    title: strings.text(UiText.currentVersion),
                    subtitle: _fallback(
                      state.device.version,
                      strings,
                      UiText.versionUnknown,
                    ),
                  ),
                  SettingsItem(
                    title: strings.text(UiText.deviceId),
                    subtitle: _fallback(
                      state.device.id,
                      strings,
                      UiText.notGenerated,
                    ),
                  ),
                  SettingsItem(
                    title: strings.text(UiText.screen),
                    subtitle:
                        state.device.screenNumber == null
                            ? strings.text(UiText.unboundScreen)
                            : strings.text(UiText.screenNumber, {
                              UiArguments.number:
                                  '${state.device.screenNumber}',
                            }),
                  ),
                  SettingsItem(
                    title: strings.text(UiText.venue),
                    subtitle: _fallback(
                      state.device.venue,
                      strings,
                      UiText.unboundVenue,
                    ),
                  ),
                ],
                SettingsRoute.packages => _packageItems(strings),
                SettingsRoute.connection => [],
              },
            ),
          ),
        ],
      ),
    );
  }

  String _fallback(String value, UiStrings strings, UiText key) =>
      value.isEmpty ? strings.text(key) : value;

  List<Widget> _packageItems(UiStrings strings) {
    final packages = state.packages;
    if (packages.phase == LoadPhase.idle ||
        packages.phase == LoadPhase.loading) {
      return [
        StatusBlock(message: strings.text(UiText.packageLoading), busy: true),
      ];
    }
    if (packages.phase == LoadPhase.error ||
        packages.phase == LoadPhase.offline) {
      return [
        StatusBlock(
          message:
              packages.message == null
                  ? strings.text(UiText.packagesError)
                  : strings.message(packages.message!),
          onRetry: onReload,
        ),
      ];
    }
    return [
      if (packages.message != null)
        StatusBlock(message: strings.message(packages.message!)),
      if (packages.items.isEmpty)
        StatusBlock(message: strings.text(UiText.packagesEmpty)),
      for (var index = 0; index < packages.items.length; index++)
        _packageItem(packages.items[index], strings, index == 0),
    ];
  }

  Widget _packageItem(PackageUi package, UiStrings strings, bool autofocus) {
    var title =
        package.label.isEmpty
            ? strings.text(UiText.packageTitle, {
              UiArguments.version: package.version,
            })
            : package.label;
    if (package.isCurrent) {
      title = strings.text(UiText.currentPackage, {UiArguments.title: title});
    }
    return SettingsItem(
      key: ValueKey('package-${package.id}'),
      title: title,
      autofocus: autofocus,
      icon: Icons.download,
      subtitle: strings.text(UiText.packageDetails, {
        UiArguments.version: strings.text(UiText.version, {
          UiArguments.version: package.version,
        }),
        UiArguments.size: strings.packageSize(package.sizeBytes),
        UiArguments.updated: package.updatedAt,
      }),
      onPressed: () => onPackage(package),
    );
  }
}

class SettingsItem extends StatelessWidget {
  const SettingsItem({
    super.key,
    required this.title,
    this.subtitle,
    this.onPressed,
    this.icon,
    this.autofocus = false,
  });
  final String title;
  final String? subtitle;
  final VoidCallback? onPressed;
  final IconData? icon;
  final bool autofocus;
  @override
  Widget build(BuildContext context) => Padding(
    padding: const EdgeInsets.only(bottom: TvSpace.control),
    child: TvAction(
      onPressed: onPressed,
      readOnlyFocusable: onPressed == null,
      autofocus: autofocus,
      padding: const EdgeInsets.symmetric(
        horizontal: TvSpace.content,
        vertical: TvSpace.roomy,
      ),
      child: Row(
        children: [
          if (icon != null) ...[
            Icon(icon, color: TvTokens.brightGold),
            const SizedBox(width: TvSpace.roomy),
          ],
          Expanded(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                FitText(
                  title,
                  size: TvType.subtitle,
                  minSize: TvType.body,
                  maxLines: TvType.titleLines,
                  weight: FontWeight.bold,
                ),
                if (subtitle != null) ...[
                  const SizedBox(height: TvSpace.compact),
                  Text(
                    subtitle!,
                    style: const TextStyle(
                      fontSize: TvType.caption,
                      color: TvTokens.subtle,
                    ),
                  ),
                ],
              ],
            ),
          ),
          if (onPressed != null) ...[
            const SizedBox(width: TvSpace.medium),
            const Icon(Icons.chevron_right),
          ],
        ],
      ),
    ),
  );
}
