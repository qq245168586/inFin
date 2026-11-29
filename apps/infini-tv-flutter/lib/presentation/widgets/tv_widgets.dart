import 'package:flutter/material.dart';
import '../l10n/ui_strings.dart';
import '../tv_theme.dart';
import '../ui_controller.dart';

typedef UiActionRunner = Future<void> Function(Future<void> Function() action);

class TvAction extends StatefulWidget {
  const TvAction({
    super.key,
    required this.child,
    this.onPressed,
    this.readOnlyFocusable = false,
    this.autofocus = false,
    this.padding = const EdgeInsets.all(TvSpace.section),
    this.fill = TvTokens.panel,
    this.semanticLabel,
  });
  final Widget child;
  final VoidCallback? onPressed;
  final bool readOnlyFocusable;
  final bool autofocus;
  final EdgeInsets padding;
  final Color fill;
  final String? semanticLabel;
  @override
  State<TvAction> createState() => _TvActionState();
}

class _TvActionState extends State<TvAction> {
  bool focused = false;
  bool receivedFocus = false;
  @override
  Widget build(BuildContext context) => Semantics(
    button: widget.onPressed != null,
    onTap: widget.onPressed,
    label: widget.semanticLabel,
    child: Material(
      color: widget.fill,
      borderRadius: TvTokens.radius,
      child: InkWell(
        onTap: widget.onPressed ?? (widget.readOnlyFocusable ? () {} : null),
        excludeFromSemantics: true,
        autofocus: widget.autofocus,
        canRequestFocus: widget.onPressed != null || widget.readOnlyFocusable,
        borderRadius: TvTokens.radius,
        onFocusChange: (value) {
          setState(() => focused = value);
          if (value) {
            final initialAutofocus = widget.autofocus && !receivedFocus;
            receivedFocus = true;
            if (initialAutofocus) return;
            WidgetsBinding.instance.addPostFrameCallback((_) {
              if (mounted) {
                Scrollable.ensureVisible(
                  context,
                  alignment: TvLayout.focusScrollAlignment,
                  alignmentPolicy:
                      ScrollPositionAlignmentPolicy.keepVisibleAtEnd,
                  duration: TvLayout.focusScrollDuration,
                );
              }
            });
          }
        },
        child: Container(
          decoration: BoxDecoration(
            borderRadius: TvTokens.radius,
            border: Border.all(
              width: TvLayout.focusBorder,
              color: focused ? TvTokens.brightGold : TvTokens.outline,
            ),
          ),
          padding: widget.padding,
          child: widget.child,
        ),
      ),
    ),
  );
}

class PageHeading extends StatelessWidget {
  const PageHeading({super.key, required this.title, required this.onBack});
  final String title;
  final VoidCallback onBack;
  @override
  Widget build(BuildContext context) => Padding(
    padding: const EdgeInsets.only(bottom: TvSpace.group),
    child: Row(
      children: [
        IconButton(
          key: const ValueKey('page-back'),
          tooltip: UiStrings.of(context).text(UiText.back),
          onPressed: onBack,
          icon: const Icon(Icons.arrow_back),
        ),
        const SizedBox(width: TvSpace.control),
        Expanded(
          child: Text(
            title,
            maxLines: TvType.titleLines,
            overflow: TextOverflow.ellipsis,
            style: Theme.of(context).textTheme.titleLarge,
          ),
        ),
      ],
    ),
  );
}

class StatusBlock extends StatelessWidget {
  const StatusBlock({
    super.key,
    required this.message,
    this.busy = false,
    this.progress,
    this.onRetry,
  });
  final String message;
  final bool busy;
  final double? progress;
  final VoidCallback? onRetry;
  @override
  Widget build(BuildContext context) => Padding(
    padding: const EdgeInsets.symmetric(vertical: TvSpace.group),
    child: Column(
      mainAxisSize: MainAxisSize.min,
      children: [
        if (busy) ...[
          SizedBox(
            width: TvLayout.statusProgressWidth,
            child: LinearProgressIndicator(value: progress),
          ),
          const SizedBox(height: TvSpace.section),
        ],
        Semantics(
          liveRegion: true,
          child: Text(
            message,
            textAlign: TextAlign.center,
            style: const TextStyle(
              fontSize: TvType.label,
              color: TvTokens.subtle,
            ),
          ),
        ),
        if (onRetry != null) ...[
          const SizedBox(height: TvSpace.roomy),
          IconButton(
            tooltip: UiStrings.of(context).text(UiText.retry),
            onPressed: onRetry,
            icon: const Icon(Icons.refresh),
          ),
        ],
      ],
    ),
  );
}

/// Content-driven text fitting, not viewport-scaled typography.
class FitText extends StatelessWidget {
  const FitText(
    this.text, {
    super.key,
    required this.size,
    this.minSize = TvType.small,
    this.maxLines = TvType.titleLines,
    this.color = TvTokens.text,
    this.weight = FontWeight.normal,
    this.align = TextAlign.start,
  });
  final String text;
  final double size;
  final double minSize;
  final int maxLines;
  final Color color;
  final FontWeight weight;
  final TextAlign align;
  @override
  Widget build(BuildContext context) => LayoutBuilder(
    builder: (context, box) {
      var chosen = size;
      final painter = TextPainter(
        textDirection: Directionality.of(context),
        maxLines: maxLines,
        textScaler: MediaQuery.textScalerOf(context),
      );
      TextStyle fittedStyle(double fontSize) =>
          DefaultTextStyle.of(context).style.merge(
            TextStyle(
              fontSize: fontSize,
              fontWeight: weight,
              color: color,
              letterSpacing: 0,
              height: TvType.lineHeight,
            ),
          );
      while (chosen > minSize) {
        painter.text = TextSpan(text: text, style: fittedStyle(chosen));
        painter.layout(maxWidth: box.maxWidth);
        if (!painter.didExceedMaxLines &&
            (!box.hasBoundedHeight || painter.height <= box.maxHeight)) {
          break;
        }
        chosen -= 1;
      }
      painter.dispose();
      return Text(
        text,
        maxLines: maxLines,
        overflow: TextOverflow.ellipsis,
        textAlign: align,
        style: fittedStyle(chosen),
      );
    },
  );
}
