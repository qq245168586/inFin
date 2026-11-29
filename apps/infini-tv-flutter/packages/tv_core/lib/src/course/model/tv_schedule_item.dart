import 'package:tv_core/src/common/text_normalization.dart';
import 'package:tv_core/src/course/model/course_script.dart';

class TvScheduleItem {
  final String? id, courseName, version, contentChecksum, logoText, logoSource;
  final CourseScript? course;
  final int courseId;
  final DateTime? startTime, endTime;
  final bool isLive;
  final ScheduleDisplayFields displayFields;

  TvScheduleItem({
    this.id,
    this.course,
    this.courseId = 0,
    this.courseName,
    this.version,
    this.contentChecksum,
    this.startTime,
    this.endTime,
    this.isLive = false,
    this.logoText,
    this.logoSource,
    ScheduleDisplayFields? displayFields,
  }) : displayFields = displayFields ?? ScheduleDisplayFields.EMPTY;
}

class ScheduleDisplayFields {
  // Public legacy name retained for callers porting the Java model.
  // ignore: non_constant_identifier_names
  static final EMPTY = ScheduleDisplayFields();
  final String setText, workText, restText, switchText, portText, leaderText;

  ScheduleDisplayFields({
    String? setText,
    String? workText,
    String? restText,
    String? switchText,
    String? portText,
    String? leaderText,
  }) : setText = trimLegacyWhitespace(setText ?? ''),
       workText = trimLegacyWhitespace(workText ?? ''),
       restText = trimLegacyWhitespace(restText ?? ''),
       switchText = trimLegacyWhitespace(switchText ?? ''),
       portText = trimLegacyWhitespace(portText ?? ''),
       leaderText = trimLegacyWhitespace(leaderText ?? '');
}
