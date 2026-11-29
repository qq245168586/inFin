import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_localizations/flutter_localizations.dart';
import '../features/course_plan/course_plan_page.dart';
import '../features/pairing/pairing_page.dart';
import '../features/schedule/schedule_page.dart';
import '../features/settings/connection_page.dart';
import '../features/settings/settings_page.dart';
import '../features/update/update_overlay.dart';
import 'l10n/ui_strings.dart';
import 'tv_theme.dart';
import 'ui_controller.dart';

export 'ui_controller.dart';

class InfiniTvApp extends StatelessWidget {
  const InfiniTvApp({super.key, required this.controller});
  final UiController controller;
  @override
  Widget build(BuildContext context) => ValueListenableBuilder<UiState>(
    valueListenable: controller.state,
    builder:
        (context, state, _) => MaterialApp(
          debugShowCheckedModeBanner: false,
          theme: TvTokens.theme,
          locale: Locale(state.language.name),
          supportedLocales: [
            for (final language in UiLanguage.values) Locale(language.name),
          ],
          localizationsDelegates: const [
            UiStringsDelegate(),
            GlobalMaterialLocalizations.delegate,
            GlobalWidgetsLocalizations.delegate,
            GlobalCupertinoLocalizations.delegate,
          ],
          home: _TvShell(controller: controller, state: state),
        ),
  );
}

class _BackIntent extends Intent {
  const _BackIntent();
}

class _TvShell extends StatefulWidget {
  const _TvShell({required this.controller, required this.state});
  final UiController controller;
  final UiState state;
  @override
  State<_TvShell> createState() => _TvShellState();
}

class _TvShellState extends State<_TvShell> {
  final routes = <SettingsRoute>[];
  final settingsFocus = FocusNode(debugLabel: 'settings');
  final updateFocus = FocusScopeNode(debugLabel: 'update');
  FocusNode? focusBeforeUpdate;
  bool actionPending = false;
  @override
  void didUpdateWidget(_TvShell oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (oldWidget.state.surface != widget.state.surface) routes.clear();
    final wasUpdating = oldWidget.state.update.phase != UpdatePhase.hidden;
    final updating = widget.state.update.phase != UpdatePhase.hidden;
    if (!wasUpdating && updating) {
      focusBeforeUpdate = FocusManager.instance.primaryFocus;
      WidgetsBinding.instance.addPostFrameCallback((_) {
        if (mounted) updateFocus.requestFocus();
      });
    } else if (wasUpdating && !updating) {
      WidgetsBinding.instance.addPostFrameCallback((_) {
        if (!mounted) return;
        final previous = focusBeforeUpdate;
        if (previous?.context != null && previous!.canRequestFocus) {
          previous.requestFocus();
        } else if (routes.isEmpty) {
          settingsFocus.requestFocus();
        }
        focusBeforeUpdate = null;
      });
    }
  }

  @override
  void dispose() {
    settingsFocus.dispose();
    updateFocus.dispose();
    super.dispose();
  }

  void message(UiText key) {
    final messenger = ScaffoldMessenger.of(context);
    messenger.hideCurrentSnackBar();
    messenger.showSnackBar(
      SnackBar(content: Text(UiStrings.of(context).text(key))),
    );
  }

  Future<void> run(Future<void> Function() action) async {
    if (actionPending) return;
    actionPending = true;
    try {
      await action();
    } catch (_) {
      if (mounted) message(UiText.actionError);
    } finally {
      actionPending = false;
    }
  }

  void navigate(SettingsRoute route) {
    setState(() => routes.add(route));
    if (route == SettingsRoute.packages) run(widget.controller.loadPackages);
  }

  void back() {
    if (widget.state.update.phase != UpdatePhase.hidden) {
      if (widget.state.update.canDismiss) run(widget.controller.dismissUpdate);
    } else if (routes.isNotEmpty) {
      setState(() => routes.removeLast());
      if (routes.isEmpty) {
        WidgetsBinding.instance.addPostFrameCallback((_) {
          if (mounted) settingsFocus.requestFocus();
        });
      }
    } else if (widget.state.surface == UiSurface.coursePlan) {
      run(widget.controller.closeCoursePlan);
    } else {
      run(widget.controller.requestBack);
    }
  }

  void selectCourse(String id) {
    if (widget.state.schedule.syncing ||
        widget.state.schedule.phase == LoadPhase.loading) {
      message(UiText.syncWaiting);
    } else {
      run(() => widget.controller.previewCourse(id));
    }
  }

  void selectPackage(PackageUi package) {
    if (!package.canInstall) {
      message(UiText.packageUnavailable);
    } else {
      run(() => widget.controller.selectPackage(package.id));
    }
  }

  @override
  Widget build(BuildContext context) {
    final state = widget.state;
    final updateVisible = state.update.phase != UpdatePhase.hidden;
    return Shortcuts(
      shortcuts: const {
        SingleActivator(LogicalKeyboardKey.select): ActivateIntent(),
        SingleActivator(LogicalKeyboardKey.escape): _BackIntent(),
        SingleActivator(LogicalKeyboardKey.goBack): _BackIntent(),
      },
      child: Actions(
        actions: {
          _BackIntent: CallbackAction<_BackIntent>(
            onInvoke: (_) {
              back();
              return null;
            },
          ),
        },
        child: PopScope(
          canPop: false,
          onPopInvokedWithResult: (didPop, _) {
            if (!didPop) back();
          },
          child: Scaffold(
            body: SafeArea(
              child: Stack(
                children: [
                  ExcludeFocus(
                    excluding: updateVisible,
                    child: ExcludeSemantics(
                      excluding: updateVisible,
                      child: AbsorbPointer(
                        absorbing: updateVisible,
                        child: Navigator(
                          pages: [
                            MaterialPage(
                              key: const ValueKey('base'),
                              child: _base(context),
                            ),
                            for (final route in routes)
                              MaterialPage(
                                key: ValueKey(route),
                                child: Scaffold(
                                  body:
                                      route == SettingsRoute.connection
                                          ? ConnectionPage(
                                            configuration: state.configuration,
                                            onBack: back,
                                            onSave:
                                                (draft) => run(
                                                  () => widget.controller
                                                      .saveConfiguration(draft),
                                                ),
                                          )
                                          : SettingsPage(
                                            state: state,
                                            route: route,
                                            onNavigate: navigate,
                                            onBack: back,
                                            onReload:
                                                () => run(
                                                  widget
                                                      .controller
                                                      .loadPackages,
                                                ),
                                            onPackage: selectPackage,
                                            onLanguage:
                                                (language) => run(
                                                  () => widget.controller
                                                      .setLanguage(language),
                                                ),
                                            onBootAutostart:
                                                (enabled) => run(
                                                  () => widget.controller
                                                      .setBootAutostart(
                                                        enabled,
                                                      ),
                                                ),
                                          ),
                                ),
                              ),
                          ],
                          onDidRemovePage: (page) {
                            if (page.key case ValueKey<SettingsRoute>(
                              :final value,
                            )) {
                              if (routes.contains(value)) {
                                setState(() => routes.remove(value));
                              }
                            }
                          },
                        ),
                      ),
                    ),
                  ),
                  if (updateVisible)
                    Positioned.fill(
                      child: FocusScope(
                        node: updateFocus,
                        autofocus: true,
                        child: UpdateOverlay(
                          update: state.update,
                          onInstall:
                              () => run(
                                widget.controller.installDownloadedUpdate,
                              ),
                          onPermission:
                              () =>
                                  run(widget.controller.openInstallPermission),
                          onClose: back,
                        ),
                      ),
                    ),
                ],
              ),
            ),
          ),
        ),
      ),
    );
  }

  Widget _base(BuildContext context) {
    final state = widget.state;
    if (state.surface == UiSurface.nativePlayback) {
      return const ColoredBox(color: TvTokens.background);
    }
    final strings = UiStrings.of(context);
    return Column(
      children: [
        Container(
          color:
              state.surface == UiSurface.pairing
                  ? TvTokens.background
                  : TvTokens.topBar,
          padding: const EdgeInsets.symmetric(
            horizontal: TvSpace.content,
            vertical: TvSpace.tight,
          ),
          child: Row(
            children: [
              if (state.surface != UiSurface.pairing)
                Text(
                  strings.text(UiText.brandShort),
                  style: const TextStyle(
                    fontSize: TvType.label,
                    fontWeight: FontWeight.bold,
                  ),
                ),
              if (state.surface == UiSurface.pairing) const Spacer(),
              if (state.surface != UiSurface.pairing) ...[
                const SizedBox(width: TvSpace.small),
                Expanded(
                  child: Text(
                    state.device.id,
                    textAlign: TextAlign.end,
                    maxLines: TvType.singleLine,
                    overflow: TextOverflow.ellipsis,
                    style: const TextStyle(
                      fontSize: TvType.metadata,
                      color: TvTokens.subtle,
                    ),
                  ),
                ),
                const SizedBox(width: TvSpace.small),
                if (state.device.screenNumber != null)
                  Text(
                    strings.text(UiText.screenNumber, {
                      UiArguments.number: '${state.device.screenNumber}',
                    }),
                    maxLines: TvType.singleLine,
                    overflow: TextOverflow.ellipsis,
                    style: const TextStyle(fontSize: TvType.metadata),
                  ),
              ],
              if (!state.device.online)
                Padding(
                  padding: const EdgeInsets.symmetric(
                    horizontal: TvSpace.small,
                  ),
                  child: Icon(
                    Icons.wifi_off,
                    semanticLabel: strings.text(UiText.offline),
                  ),
                ),
              IconButton(
                key: const ValueKey('open-settings'),
                focusNode: settingsFocus,
                autofocus: state.surface == UiSurface.pairing,
                tooltip: strings.text(UiText.settings),
                onPressed: () => navigate(SettingsRoute.home),
                icon: const Icon(Icons.settings),
              ),
            ],
          ),
        ),
        Expanded(
          child: switch (state.surface) {
            UiSurface.pairing => PairingPage(
              state: state,
              onRetry: () => run(widget.controller.refreshPairing),
            ),
            UiSurface.schedule => SchedulePage(
              schedule: state.schedule,
              onSelect: selectCourse,
              onRetry: () => run(widget.controller.refreshSchedule),
            ),
            UiSurface.coursePlan => CoursePlanPage(plan: state.coursePlan),
            UiSurface.nativePlayback => const SizedBox.shrink(),
          },
        ),
      ],
    );
  }
}
