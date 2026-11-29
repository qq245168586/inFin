import 'package:flutter/material.dart';
import '../../presentation/l10n/ui_strings.dart';
import '../../presentation/tv_theme.dart';
import '../../presentation/ui_controller.dart';
import '../../presentation/ui_projection.dart';
import '../../presentation/widgets/tv_widgets.dart';

class CoursePlanPage extends StatelessWidget {
  const CoursePlanPage({super.key, required this.plan});
  final CoursePlanUi plan;
  @override
  Widget build(BuildContext context) {
    final strings = UiStrings.of(context);
    return LayoutBuilder(
      builder: (context, box) {
        final landscape =
            MediaQuery.sizeOf(context).width >
            MediaQuery.sizeOf(context).height;
        final columns = planColumnIndices(plan.sections.length, landscape);
        final dense =
            landscape && columns.first.length >= TvLayout.densePlanSections;
        return SingleChildScrollView(
          key: const PageStorageKey('plan-scroll'),
          padding: const EdgeInsets.all(TvSpace.page),
          child: Column(
            crossAxisAlignment:
                landscape
                    ? CrossAxisAlignment.start
                    : CrossAxisAlignment.center,
            children: [
              Text(
                strings.text(UiText.coursePlan),
                style: const TextStyle(
                  fontSize: TvType.subtitle,
                  fontWeight: FontWeight.bold,
                  color: TvTokens.gold,
                ),
              ),
              const SizedBox(height: TvSpace.control),
              FitText(
                plan.title,
                size: TvType.pageHeading,
                minSize: TvType.minimumHeading,
                maxLines: TvType.titleLines,
                weight: FontWeight.bold,
                align: landscape ? TextAlign.start : TextAlign.center,
              ),
              const SizedBox(height: TvSpace.group),
              if (plan.message != null)
                StatusBlock(message: strings.message(plan.message!)),
              if (plan.sections.isEmpty)
                StatusBlock(message: strings.text(UiText.planEmpty)),
              Row(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  for (var column = 0; column < columns.length; column++) ...[
                    if (column > 0) const SizedBox(width: TvSpace.roomy),
                    Expanded(
                      child: Column(
                        crossAxisAlignment: CrossAxisAlignment.stretch,
                        children: [
                          for (final index in columns[column])
                            Padding(
                              padding: const EdgeInsets.only(
                                bottom: TvSpace.roomy,
                              ),
                              child: TvAction(
                                autofocus: index == 0,
                                // A focusable section provides remote scroll reachability.
                                onPressed: () {},
                                padding: EdgeInsets.all(
                                  dense ? TvSpace.regular : TvSpace.content,
                                ),
                                child: Column(
                                  crossAxisAlignment: CrossAxisAlignment.start,
                                  children: [
                                    FitText(
                                      plan.sections[index].title.isEmpty
                                          ? strings.text(UiText.sectionNumber, {
                                            UiArguments.number: '${index + 1}',
                                          })
                                          : plan.sections[index].title,
                                      size:
                                          dense
                                              ? TvType.subtitle
                                              : TvType.sectionHeading,
                                      minSize: TvType.body,
                                      maxLines:
                                          landscape
                                              ? TvType.singleLine
                                              : TvType.titleLines,
                                      color: TvTokens.brightGold,
                                      weight: FontWeight.bold,
                                    ),
                                    for (final item
                                        in plan.sections[index].items) ...[
                                      const SizedBox(height: TvSpace.control),
                                      Text(
                                        item,
                                        style: TextStyle(
                                          fontSize:
                                              dense
                                                  ? TvType.emphasized
                                                  : TvType.subtitle,
                                        ),
                                      ),
                                    ],
                                  ],
                                ),
                              ),
                            ),
                        ],
                      ),
                    ),
                  ],
                ],
              ),
            ],
          ),
        );
      },
    );
  }
}
