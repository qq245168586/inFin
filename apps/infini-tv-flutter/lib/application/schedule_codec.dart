import 'dart:convert';
import 'package:tv_contracts/tv_contracts.dart';
import 'package:tv_runtime/tv_runtime.dart';
import 'session_codec.dart';

abstract final class ScheduleCodec {
  static CourseRecord record(
    Map<String, Object?> source, {
    required MediaPolicy mediaPolicy,
    Map<String, String> localMedia = const {},
    List<Map<String, Object?>> resources = const [],
  }) {
    final original = SessionCodec.object(jsonDecode(jsonEncode(source)));
    final listing = object(source[ScheduleFields.course]);
    final script = scriptFor(source);
    if (script != null) {
      final metadata = {...object(script[CourseFields.metadata])};
      metadata[CourseFields.nameKey] = first([
        metadata[CourseFields.nameKey],
        listing[CourseFields.nameKey],
      ]);
      for (final key in [
        CourseFields.description,
        CourseFields.topic,
        CourseFields.rotationType,
      ]) {
        metadata[key] = first([listing[key], metadata[key]]);
      }
      if (SessionCodec.text(metadata[CourseFields.topic]).isEmpty) {
        final types =
            listing[ScheduleFields.types] ??
            listing[ScheduleFields.courseTypes];
        if (types is List && types.isNotEmpty) {
          metadata[CourseFields.topic] =
              types.first is Map
                  ? first([
                    object(types.first)[CourseFields.nameKey],
                    object(types.first)[CourseFields.title],
                  ])
                  : SessionCodec.text(types.first);
        }
      }
      final rotation = SessionCodec.text(metadata[CourseFields.rotationType]);
      metadata[CourseFields.rotationType] =
          rotation.isEmpty
              ? CoursePolicy.defaultRotationType
              : rotation.toUpperCase();
      script[CourseFields.metadata] = metadata;
      final plan = source[BundleFields.coursePlan];
      if (plan is Map<String, Object?>) script[CourseFields.plan] = plan;
    }
    final start = SessionCodec.text(source[ScheduleFields.beginTime]);
    final localStart = start.isEmpty ? null : serverTime(DateTime.parse(start));
    final logo = SessionCodec.text(
      object(listing[ScheduleFields.logoMedia])[MediaFields.url],
    );
    final required = requiredMedia(source);
    return CourseRecord(
      contentChecksum: SessionCodec.text(
        source[ScheduleFields.contentChecksum],
      ),
      scheduleId: SessionCodec.text(
        source[CourseFields.id] ?? source[ApplicationFields.scheduleId],
      ),
      courseId: SessionCodec.text(
        source[ApplicationFields.courseId] ?? listing[CourseFields.id],
      ),
      mediaReady:
          script != null &&
          (mediaPolicy == MediaPolicy.valueMetadataOnly ||
              required.every(
                (url) =>
                    url.isNotEmpty && (localMedia[url]?.isNotEmpty ?? false),
              )),
      payload: {
        ...original,
        ApplicationFields.payload: original,
        BundleFields.courseScript: script,
        BundleFields.coursePlan:
            source[BundleFields.coursePlan] ?? script?[CourseFields.plan],
        ApplicationFields.localMedia: localMedia,
        ApplicationFields.mediaResources: resources,
        ApplicationFields.startTime: localStart?.toIso8601String() ?? '',
        ApplicationFields.date:
            localStart == null ? '' : date(localStart, alreadyShifted: true),
        ApplicationFields.logoUrl: localMedia[logo] ?? '',
        ApplicationFields.display: {
          ApplicationFields.sets: display(
            source,
            listing,
            ScheduleDisplayAliases.set,
          ),
          ApplicationFields.work: display(
            source,
            listing,
            ScheduleDisplayAliases.work,
          ),
          ApplicationFields.rest: display(
            source,
            listing,
            ScheduleDisplayAliases.rest,
          ),
          ApplicationFields.switchText: display(
            source,
            listing,
            ScheduleDisplayAliases.switchKey,
          ),
          ScheduleFields.port: display(
            source,
            listing,
            ScheduleDisplayAliases.port,
          ),
          ScheduleFields.leader: display(
            source,
            listing,
            ScheduleDisplayAliases.leader,
          ),
        },
      },
    );
  }

  static Map<String, Object?> object(Object? value) =>
      value is Map<String, Object?> ? value : const {};

  static Map<String, Object?>? scriptFor(Map<String, Object?> source) {
    final raw =
        object(source[ScheduleFields.course])[ScheduleFields.script] ??
        source[BundleFields.courseScript];
    return raw is Map<String, Object?>
        ? SessionCodec.object(jsonDecode(jsonEncode(raw)))
        : null;
  }

  /// Empty URLs remain required, so malformed cards cannot silently become ready.
  static Set<String> requiredMedia(Map<String, Object?> source) {
    final script = scriptFor(source);
    if (script == null) return {};
    final result = <String>{};
    final sections = object(script[CourseFields.sections]);
    for (final section in [CourseFields.warmup, CourseFields.cooldown]) {
      for (final item in list(object(sections[section])[CourseFields.items])) {
        result.add(SessionCodec.text(object(item)[CourseFields.mediaUrl]));
      }
    }
    for (final group in list(
      object(script[CourseFields.training])[CourseFields.videoGroups],
    )) {
      for (final screen in list(object(group)[CourseFields.screens])) {
        for (final card in list(object(screen)[CourseFields.videoCards])) {
          result.add(SessionCodec.text(object(card)[CourseFields.mediaUrl]));
        }
      }
    }
    return result;
  }

  static List<Object?> list(Object? value) => value is List ? value : const [];
  static DateTime serverTime(DateTime value) => value.toUtc().add(
    const Duration(minutes: CoursePolicy.timeZoneOffsetMinutes),
  );
  static String date(DateTime value, {bool alreadyShifted = false}) {
    final shifted = alreadyShifted ? value : serverTime(value);
    return '${shifted.year.toString().padLeft(4, '0')}-'
        '${shifted.month.toString().padLeft(2, '0')}-'
        '${shifted.day.toString().padLeft(2, '0')}';
  }

  static String first(Iterable<Object?> values) {
    for (final value in values) {
      final text = SessionCodec.text(value);
      if (text.isNotEmpty) return text;
    }
    return '';
  }

  static String display(
    Map<String, Object?> schedule,
    Map<String, Object?> course,
    List<String> keys,
  ) {
    String direct(Map<String, Object?> value) =>
        first(keys.map((key) => value[key]));
    const containers = [
      ScheduleFields.scheduleDisplay,
      CourseFields.display,
      ScheduleFields.displayFields,
      CourseFields.stationRules,
      ScheduleFields.siteRules,
      ScheduleFields.tvDisplay,
      ScheduleFields.tvSchedule,
      CourseFields.trainingPanel,
    ];
    String nested(Map<String, Object?> value) {
      final metadata = object(
        object(value[ScheduleFields.script])[CourseFields.metadata],
      );
      return first([
        for (final container in containers) direct(object(value[container])),
        direct(metadata),
        for (final container in containers) direct(object(metadata[container])),
      ]);
    }

    return first([
      direct(schedule),
      direct(course),
      nested(schedule),
      nested(course),
    ]);
  }
}
