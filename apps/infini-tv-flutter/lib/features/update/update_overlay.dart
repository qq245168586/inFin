import 'package:flutter/material.dart';
import '../../presentation/l10n/ui_strings.dart';
import '../../presentation/tv_theme.dart';
import '../../presentation/ui_controller.dart';
import '../../presentation/ui_projection.dart';
import '../../presentation/widgets/tv_widgets.dart';

class UpdateOverlay extends StatelessWidget {
  const UpdateOverlay({
    super.key,
    required this.update,
    required this.onInstall,
    required this.onPermission,
    required this.onClose,
  });
  final UpdateUi update;
  final VoidCallback onInstall;
  final VoidCallback onPermission;
  final VoidCallback onClose;
  @override
  Widget build(BuildContext context) {
    final strings = UiStrings.of(context);
    final progress = boundedProgress(update.progress);
    final message =
        update.message == null
            ? strings.text(switch (update.phase) {
              UpdatePhase.hidden ||
              UpdatePhase.downloading => UiText.updateDownloading,
              UpdatePhase.downloaded => UiText.updateDownloaded,
              UpdatePhase.installing => UiText.updateInstalling,
              UpdatePhase.installed => UiText.updateInstalled,
              UpdatePhase.installerFallback => UiText.updateFallback,
              UpdatePhase.systemInstaller => UiText.updateSystemInstaller,
              UpdatePhase.permissionRequired => UiText.updatePermission,
              UpdatePhase.error => UiText.updateError,
            })
            : strings.message(update.message!);
    return Semantics(
      scopesRoute: true,
      explicitChildNodes: true,
      namesRoute: true,
      label: strings.text(UiText.updateTitle),
      child: ColoredBox(
        color: TvTokens.overlay,
        child: LayoutBuilder(
          builder:
              (context, box) => SingleChildScrollView(
                child: ConstrainedBox(
                  constraints: BoxConstraints(minHeight: box.maxHeight),
                  child: Padding(
                    padding: const EdgeInsets.all(TvSpace.page),
                    child: Center(
                      child: Container(
                        width: double.infinity,
                        padding: const EdgeInsets.all(TvSpace.gutter),
                        decoration: BoxDecoration(
                          color: TvTokens.strongPanel,
                          borderRadius: TvTokens.radius,
                          border: Border.all(color: TvTokens.outline),
                        ),
                        child: Column(
                          mainAxisSize: MainAxisSize.min,
                          crossAxisAlignment: CrossAxisAlignment.start,
                          children: [
                            Row(
                              children: [
                                Expanded(
                                  child: FitText(
                                    strings.text(UiText.updateTitle),
                                    size: TvType.sectionHeading,
                                    minSize: TvType.label,
                                    color: TvTokens.gold,
                                    weight: FontWeight.bold,
                                  ),
                                ),
                                if (update.canDismiss)
                                  IconButton(
                                    tooltip: strings.text(UiText.close),
                                    onPressed: onClose,
                                    icon: const Icon(Icons.close),
                                  ),
                              ],
                            ),
                            const SizedBox(height: TvSpace.control),
                            Text(
                              update.version.isEmpty
                                  ? strings.text(UiText.versionUnknown)
                                  : strings.text(UiText.version, {
                                    UiArguments.version: update.version,
                                  }),
                              maxLines: TvType.titleLines,
                            ),
                            const SizedBox(height: TvSpace.group),
                            LinearProgressIndicator(
                              value: progress,
                              minHeight: TvLayout.updateProgressHeight,
                            ),
                            const SizedBox(height: TvSpace.regular),
                            if (progress != null)
                              Text(
                                strings.text(UiText.progressPercent, {
                                  UiArguments.percent:
                                      (progress * UiFormats.percentScale)
                                          .round()
                                          .toString(),
                                }),
                                style: const TextStyle(
                                  fontSize: TvType.heading,
                                  fontWeight: FontWeight.bold,
                                ),
                              ),
                            const SizedBox(height: TvSpace.control),
                            Semantics(
                              liveRegion: true,
                              child: Text(
                                message,
                                style: const TextStyle(
                                  fontSize: TvType.body,
                                  color: TvTokens.subtle,
                                ),
                              ),
                            ),
                            const SizedBox(height: TvSpace.group),
                            Wrap(
                              spacing: TvSpace.control,
                              runSpacing: TvSpace.control,
                              children: [
                                if (update.canOpenPermission)
                                  FilledButton.icon(
                                    autofocus: true,
                                    onPressed: onPermission,
                                    icon: const Icon(Icons.security),
                                    label: Text(
                                      strings.text(UiText.permissionAction),
                                    ),
                                  ),
                                if (update.canInstall)
                                  FilledButton.icon(
                                    autofocus: !update.canOpenPermission,
                                    onPressed: onInstall,
                                    icon: const Icon(Icons.install_mobile),
                                    label: Text(
                                      strings.text(UiText.installAction),
                                    ),
                                  ),
                              ],
                            ),
                          ],
                        ),
                      ),
                    ),
                  ),
                ),
              ),
        ),
      ),
    );
  }
}
