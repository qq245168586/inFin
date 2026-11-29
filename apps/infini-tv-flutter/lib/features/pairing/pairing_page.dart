import 'dart:math' as math;
import 'package:flutter/material.dart';
import 'package:qr_flutter/qr_flutter.dart';
import '../../presentation/l10n/ui_strings.dart';
import '../../presentation/tv_theme.dart';
import '../../presentation/ui_controller.dart';
import '../../presentation/widgets/tv_widgets.dart';

class PairingPage extends StatelessWidget {
  const PairingPage({super.key, required this.state, required this.onRetry});
  final UiState state;
  final VoidCallback onRetry;
  @override
  Widget build(BuildContext context) {
    final strings = UiStrings.of(context);
    final pairing = state.pairing;
    final status = switch (pairing.phase) {
      PairingPhase.loading => UiText.pairingLoading,
      PairingPhase.ready => UiText.pairCoach,
      PairingPhase.expired => UiText.pairingExpired,
      PairingPhase.error => UiText.pairingError,
      PairingPhase.offline => UiText.offline,
      PairingPhase.assigned => UiText.pairingAssigned,
    };
    return LayoutBuilder(
      builder: (context, bounds) {
        final qrSize = math.min(
          TvLayout.qrSize,
          math.max(
            TvLayout.qrMinimum,
            bounds.maxWidth - TvLayout.qrHorizontalInsets,
          ),
        );
        return SingleChildScrollView(
          child: ConstrainedBox(
            constraints: BoxConstraints(minHeight: bounds.maxHeight),
            child: Padding(
              padding: const EdgeInsets.all(TvTokens.pagePadding),
              child: Column(
                mainAxisAlignment: MainAxisAlignment.center,
                children: [
                  Text(
                    strings.text(UiText.brand),
                    textAlign: TextAlign.center,
                    style: const TextStyle(
                      fontSize: TvType.brand,
                      fontWeight: FontWeight.bold,
                    ),
                  ),
                  const SizedBox(height: TvSpace.small),
                  Text(
                    strings.text(UiText.pairingHint),
                    textAlign: TextAlign.center,
                    style: const TextStyle(
                      fontSize: TvType.body,
                      fontWeight: FontWeight.bold,
                      color: TvTokens.brightGold,
                    ),
                  ),
                  const SizedBox(height: TvSpace.small),
                  Text(
                    '${strings.text(UiText.deviceId)}: ${state.device.id.isEmpty ? strings.text(UiText.notGenerated) : state.device.id}',
                    textAlign: TextAlign.center,
                    style: const TextStyle(
                      fontSize: TvType.pairingMeta,
                      color: TvTokens.subtle,
                    ),
                  ),
                  const SizedBox(height: TvSpace.page),
                  Container(
                    width: qrSize + TvLayout.pairedInsets,
                    padding: const EdgeInsets.all(TvSpace.group),
                    decoration: BoxDecoration(
                      color: TvTokens.strongPanel,
                      borderRadius: TvTokens.radius,
                      border: Border.all(
                        color: TvTokens.gold,
                        width: TvLayout.focusBorder,
                      ),
                    ),
                    child: Column(
                      children: [
                        SizedBox(
                          width: qrSize,
                          height: qrSize,
                          child:
                              pairing.phase == PairingPhase.ready &&
                                      pairing.qrPayload.isNotEmpty
                                  ? Semantics(
                                    label: strings.text(UiText.qrLabel),
                                    image: true,
                                    child: ColoredBox(
                                      color: Colors.white,
                                      child: QrImageView(
                                        data: pairing.qrPayload,
                                        size: qrSize,
                                        padding: const EdgeInsets.all(
                                          TvSpace.compact,
                                        ),
                                        backgroundColor: Colors.white,
                                        errorStateBuilder:
                                            (_, _) => Center(
                                              child: Icon(
                                                Icons.error_outline,
                                                color: TvTokens.error,
                                                semanticLabel: strings.text(
                                                  UiText.pairingError,
                                                ),
                                              ),
                                            ),
                                      ),
                                    ),
                                  )
                                  : Center(
                                    child:
                                        pairing.phase == PairingPhase.loading
                                            ? const CircularProgressIndicator()
                                            : Icon(
                                              pairing.phase ==
                                                      PairingPhase.offline
                                                  ? Icons.wifi_off
                                                  : Icons.qr_code_2,
                                              size: TvLayout.statusIcon,
                                              color: TvTokens.subtle,
                                            ),
                                  ),
                        ),
                        const SizedBox(height: TvSpace.roomy),
                        Text(
                          strings.text(UiText.pairCode),
                          style: const TextStyle(
                            fontSize: TvType.caption,
                            color: TvTokens.brightGold,
                          ),
                        ),
                        const SizedBox(height: TvSpace.tiny),
                        FitText(
                          pairing.code.isEmpty
                              ? strings.text(UiText.placeholder)
                              : pairing.code,
                          size: TvType.heading,
                          minSize: TvType.emphasized,
                          maxLines: TvType.singleLine,
                          align: TextAlign.center,
                          color: TvTokens.brightGold,
                          weight: FontWeight.bold,
                        ),
                        const SizedBox(height: TvSpace.control),
                        Semantics(
                          liveRegion: true,
                          child: Text(
                            pairing.message == null
                                ? strings.text(status)
                                : strings.message(pairing.message!),
                            textAlign: TextAlign.center,
                            style: const TextStyle(
                              fontSize: TvType.pairingMeta,
                              color: TvTokens.subtle,
                            ),
                          ),
                        ),
                        if ([
                          PairingPhase.expired,
                          PairingPhase.error,
                          PairingPhase.offline,
                        ].contains(pairing.phase))
                          IconButton(
                            tooltip: strings.text(UiText.retry),
                            onPressed: onRetry,
                            icon: const Icon(Icons.refresh),
                          ),
                      ],
                    ),
                  ),
                ],
              ),
            ),
          ),
        );
      },
    );
  }
}
