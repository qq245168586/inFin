import 'dart:math' as math;
import 'package:flutter/material.dart';
import '../../presentation/l10n/ui_strings.dart';
import '../../presentation/tv_theme.dart';
import '../../presentation/ui_controller.dart';
import '../../presentation/ui_projection.dart';
import '../../presentation/widgets/tv_widgets.dart';

class SchedulePage extends StatelessWidget {
  const SchedulePage({
    super.key,
    required this.schedule,
    required this.onSelect,
    required this.onRetry,
  });
  final ScheduleUi schedule;
  final ValueChanged<String> onSelect;
  final VoidCallback onRetry;
  @override
  Widget build(BuildContext context) {
    final strings = UiStrings.of(context);
    final courses = visibleCourses(schedule.courses);
    final busy = schedule.syncing || schedule.phase == LoadPhase.loading;
    final progress = progressFraction(schedule.completed, schedule.total);
    final failed =
        schedule.phase == LoadPhase.error ||
        schedule.phase == LoadPhase.offline;
    var message =
        schedule.message == null
            ? strings.text(
              busy
                  ? (courses.isEmpty
                      ? UiText.scheduleLoading
                      : UiText.scheduleRefreshing)
                  : failed
                  ? UiText.scheduleError
                  : UiText.scheduleEmpty,
            )
            : strings.message(schedule.message!);
    if (busy && progress != null) {
      message +=
          '\n${strings.text(UiText.syncProgress, {UiArguments.completed: schedule.completed.clamp(0, schedule.total).toString(), UiArguments.total: schedule.total.toString(), UiArguments.percent: (progress * UiFormats.percentScale).round().toString()})}';
    }
    return LayoutBuilder(
      builder: (context, box) {
        final landscape =
            MediaQuery.sizeOf(context).width >
            MediaQuery.sizeOf(context).height;
        final width =
            landscape
                ? math.max(0.0, box.maxWidth - TvLayout.pairedInsets)
                : math.min(
                  box.maxWidth * TvLayout.scheduleWidthFraction,
                  TvLayout.scheduleMaxWidth,
                );
        return Align(
          alignment: Alignment.topCenter,
          child: SizedBox(
            width: width,
            child: ListView(
              key: const PageStorageKey('schedule-scroll'),
              padding: const EdgeInsets.symmetric(vertical: TvSpace.content),
              children: [
                FitText(
                  strings.text(UiText.scheduleTitle),
                  size: TvType.pageHeading,
                  minSize: TvType.minimumHeading,
                  weight: FontWeight.bold,
                  align: TextAlign.center,
                ),
                if (schedule.date != null) ...[
                  const SizedBox(height: TvSpace.small),
                  Text(
                    strings.date(schedule.date!),
                    textAlign: TextAlign.center,
                    style: const TextStyle(
                      fontSize: TvType.caption,
                      color: TvTokens.subtle,
                    ),
                  ),
                ],
                const SizedBox(height: TvSpace.regular),
                const Divider(height: TvLayout.hairline),
                if (busy ||
                    failed ||
                    courses.isEmpty ||
                    schedule.message != null)
                  StatusBlock(
                    message: message,
                    busy: busy,
                    progress: progress,
                    onRetry: failed ? onRetry : null,
                  ),
                for (var index = 0; index < courses.length; index++)
                  Padding(
                    padding: EdgeInsets.only(
                      top: landscape ? TvSpace.compact : TvSpace.group,
                    ),
                    child: ScheduleCard(
                      key: ValueKey('course-${courses[index].id}'),
                      course: courses[index],
                      compact: landscape,
                      autofocus: index == 0,
                      onPressed: () => onSelect(courses[index].id),
                    ),
                  ),
              ],
            ),
          ),
        );
      },
    );
  }
}

class ScheduleCard extends StatelessWidget {
  const ScheduleCard({
    super.key,
    required this.course,
    required this.compact,
    required this.onPressed,
    this.autofocus = false,
  });
  final CourseUi course;
  final bool compact;
  final bool autofocus;
  final VoidCallback onPressed;
  @override
  Widget build(BuildContext context) {
    final strings = UiStrings.of(context);
    return TvAction(
      onPressed: onPressed,
      autofocus: autofocus,
      padding: EdgeInsets.symmetric(
        horizontal: compact ? TvSpace.roomy : TvSpace.cardHorizontal,
        vertical: compact ? TvSpace.regular : TvSpace.group,
      ),
      child: LayoutBuilder(
        builder: (context, box) {
          final narrow = box.maxWidth < TvLayout.narrowCardBreakpoint;
          final horizontalMetrics =
              compact && box.maxWidth >= TvLayout.inlineMetricsBreakpoint;
          final iconSize =
              compact || narrow ? TvLayout.compactLogo : TvLayout.portraitLogo;
          final details = Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              FitText(
                course.name.isEmpty
                    ? strings.text(UiText.unnamedCourse)
                    : course.name,
                size: compact ? TvType.compactHeading : TvType.pageHeading,
                minSize: compact ? TvType.body : TvType.minimumHeading,
                maxLines: compact ? TvType.singleLine : TvType.titleLines,
                weight: FontWeight.bold,
              ),
              if (course.description.isNotEmpty) ...[
                SizedBox(height: compact ? TvSpace.tiny : TvSpace.small),
                FitText(
                  course.description,
                  size: compact ? TvType.caption : TvType.subtitle,
                  minSize: compact ? TvType.minimum : TvType.caption,
                  maxLines:
                      compact ? TvType.singleLine : TvType.descriptionLines,
                  color: TvTokens.subtle,
                ),
              ],
              if (!narrow && !compact) ...[
                const SizedBox(height: TvSpace.content),
                _metrics(context, compact: false),
              ],
            ],
          );
          return ConstrainedBox(
            constraints: BoxConstraints(
              minHeight:
                  compact
                      ? TvLayout.compactCardBody
                      : TvLayout.portraitCardBody,
            ),
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              mainAxisAlignment: MainAxisAlignment.center,
              children: [
                Row(
                  children: [
                    if (course.number.isNotEmpty)
                      Container(
                        width: TvLayout.numberWidth,
                        height: TvLayout.numberHeight,
                        alignment: Alignment.center,
                        color: TvTokens.strongPanel,
                        child: FitText(
                          course.number,
                          size: compact ? TvType.emphasized : TvType.label,
                          maxLines: TvType.singleLine,
                          color: TvTokens.brightGold,
                          align: TextAlign.center,
                          weight: FontWeight.bold,
                        ),
                      ),
                    if (course.topic.isNotEmpty) ...[
                      const SizedBox(width: TvSpace.regular),
                      Expanded(
                        child: FitText(
                          course.topic,
                          size: TvType.label,
                          minSize: TvType.small,
                          maxLines: TvType.titleLines,
                          color: TvTokens.brightGold,
                        ),
                      ),
                    ],
                  ],
                ),
                SizedBox(height: compact ? TvSpace.small : TvSpace.page),
                Row(
                  crossAxisAlignment: CrossAxisAlignment.center,
                  children: [
                    _CourseLogo(course: course, size: iconSize),
                    SizedBox(
                      width: compact || narrow ? TvSpace.roomy : TvSpace.gutter,
                    ),
                    Expanded(child: details),
                    if (horizontalMetrics) ...[
                      const SizedBox(width: TvSpace.roomy),
                      SizedBox(
                        width: TvLayout.metricsWidth,
                        child: _metrics(context, compact: true),
                      ),
                    ],
                  ],
                ),
                if (narrow || (compact && !horizontalMetrics)) ...[
                  const SizedBox(height: TvSpace.roomy),
                  _metrics(context, compact: compact),
                ],
              ],
            ),
          );
        },
      ),
    );
  }

  Widget _metrics(BuildContext context, {required bool compact}) {
    final strings = UiStrings.of(context);
    final values = [
      course.sets,
      course.work,
      course.rest,
      compact && course.compactSwitchText.isNotEmpty
          ? course.compactSwitchText
          : course.switchText,
    ];
    const labels = [
      UiText.setLabel,
      UiText.workLabel,
      UiText.restLabel,
      UiText.switchLabel,
    ];
    return SizedBox(
      height:
          compact
              ? TvLayout.compactMetricsHeight
              : TvLayout.portraitMetricsHeight,
      child: Row(
        children: [
          for (var i = 0; i < labels.length; i++)
            Expanded(
              child: Container(
                padding: const EdgeInsets.symmetric(horizontal: TvSpace.tiny),
                decoration: BoxDecoration(
                  border:
                      i == 0
                          ? null
                          : const Border(
                            left: BorderSide(color: TvTokens.outline),
                          ),
                ),
                child: Column(
                  mainAxisAlignment: MainAxisAlignment.center,
                  children: [
                    FitText(
                      strings.text(labels[i]),
                      size: compact ? TvType.metadata : TvType.caption,
                      minSize: TvType.minimum,
                      maxLines: TvType.singleLine,
                      align: TextAlign.center,
                      color: TvTokens.subtle,
                    ),
                    const SizedBox(height: TvSpace.tight),
                    Expanded(
                      child: Center(
                        child: FitText(
                          values[i].isEmpty
                              ? strings.text(UiText.placeholder)
                              : values[i],
                          size: compact ? TvType.emphasized : TvType.subtitle,
                          minSize: TvType.metadata,
                          maxLines: TvType.titleLines,
                          weight: FontWeight.bold,
                          align: TextAlign.center,
                        ),
                      ),
                    ),
                  ],
                ),
              ),
            ),
        ],
      ),
    );
  }
}

class _CourseLogo extends StatelessWidget {
  const _CourseLogo({required this.course, required this.size});
  final CourseUi course;
  final double size;
  @override
  Widget build(BuildContext context) {
    final fallback = Center(
      child: FitText(
        course.logoText.isNotEmpty
            ? course.logoText
            : course.name.isNotEmpty
            ? course.name
            : UiStrings.of(context).text(UiText.unnamedCourse),
        size:
            size > TvLayout.largeLogoBreakpoint
                ? TvType.logo
                : TvType.compactLogo,
        minSize: TvType.minimum,
        maxLines: TvType.descriptionLines,
        align: TextAlign.center,
        weight: FontWeight.bold,
      ),
    );
    return SizedBox(
      width: size,
      height: size,
      child:
          course.logoBytes == null
              ? fallback
              : Image.memory(
                course.logoBytes!,
                fit: BoxFit.contain,
                errorBuilder: (_, _, _) => fallback,
              ),
    );
  }
}
