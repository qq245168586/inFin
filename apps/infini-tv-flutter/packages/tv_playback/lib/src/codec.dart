import '../resources/playback_text.dart';
import 'dart:convert';
import 'dart:math' as math;
import 'package:tv_core/tv_core.dart';

class CourseJsonCodec {
  const CourseJsonCodec();
  CourseScript decode(String source) {
    final value = jsonDecode(source);
    if (value is! Map<String, dynamic>) {
      throw FormatException('Course must be an object');
    }
    return fromJson(value);
  }

  CourseScript fromJson(Map<String, Object?> source) {
    final m = _object(source[CourseFields.metadata]);
    final ready = _object(m[CourseFields.readyDurations]);
    final panel = _object(m[CourseFields.trainingPanel]);
    final sections = _object(source[CourseFields.sections]);
    final training = _object(source[CourseFields.training]);
    final rotation =
        trimLegacyWhitespace(
          _string(m, CourseFields.rotationType),
        ).toUpperCase();
    return CourseScript(
      metadata: Metadata(
        id: _string(m, CourseFields.id),
        name: _string(m, CourseFields.nameKey),
        version: _string(m, CourseFields.version),
        creator: _string(m, CourseFields.creator),
        defaultHydrateSeconds: _integer(m[CourseFields.defaultHydrateSeconds]),
        readyWarmupSeconds: _optional(ready, CourseFields.warmupSeconds),
        readyWorkoutSeconds: _optional(ready, CourseFields.workoutSeconds),
        readyCooldownSeconds: _optional(ready, CourseFields.cooldownSeconds),
        setCount: _integer(panel[CourseFields.setCount]),
        breakCount: _integer(panel[CourseFields.breakCount]),
        workSeconds: _integer(panel[CourseFields.workSeconds]),
        restSeconds: _integer(panel[CourseFields.restSeconds]),
        description: _string(m, CourseFields.description),
        topic: _string(m, CourseFields.topic),
        rotationType:
            CoursePolicy.allowedRotationTypes.contains(rotation)
                ? rotation
                : CoursePolicy.defaultRotationType,
      ),
      warmup: _waterfall(
        _object(sections[CourseFields.warmup]),
        PlaybackText.warmupTitle,
      ),
      cooldown: _waterfall(
        _object(sections[CourseFields.cooldown]),
        PlaybackText.cooldownTitle,
      ),
      videoGroups: List.unmodifiable([
        for (final g in _objects(training[CourseFields.videoGroups]))
          VideoGroup(
            id: _string(g, CourseFields.id),
            name: _string(g, CourseFields.nameKey),
            screenCount: _integer(g[CourseFields.screenCount], 1),
            screens: List.unmodifiable([
              for (final (index, s) in _indexedObjects(g[CourseFields.screens]))
                VideoGroupScreen(
                  screenIndex: _integer(s[CourseFields.screenIndex], index + 1),
                  stationLabel: _string(s, CourseFields.stationLabel),
                  rowLayouts: List.unmodifiable([
                    for (final n in _list(s[CourseFields.rowLayouts]))
                      _integer(n, 1) == TrainingLayoutPolicy.doubleColumnCount
                          ? TrainingLayoutPolicy.doubleColumnCount
                          : 1,
                  ]),
                  videoCards: List.unmodifiable([
                    for (final c in _objects(s[CourseFields.videoCards]))
                      VideoCard(
                        actionId: _string(c, CourseFields.actionId),
                        actionName: _string(c, CourseFields.actionName),
                        mediaUrl: _string(c, CourseFields.mediaUrl),
                        stationNumber: _string(c, CourseFields.stationNumber),
                        target: _target(c[CourseFields.target]),
                      ),
                  ]),
                ),
            ]),
          ),
      ]),
      pods: List.unmodifiable([
        for (final p in _objects(training[CourseFields.pods]))
          Pod(
            name: _string(p, CourseFields.nameKey),
            videoGroupId: _string(p, CourseFields.videoGroupId),
            ending: _string(p, CourseFields.ending),
            endingSeconds:
                p.containsKey(CourseFields.endingSeconds)
                    ? math.max(_integer(p[CourseFields.endingSeconds]), 0)
                    : -1,
            stationFlow: _string(
              p,
              CourseFields.stationFlow,
              StationFlow.valueNormal.wireValue,
            ),
            screens: List.unmodifiable([
              for (final (index, s) in _indexedObjects(p[CourseFields.screens]))
                PodScreen(
                  screenIndex: _integer(s[CourseFields.screenIndex], index + 1),
                  loopCount: _integer(s[CourseFields.loopCount]),
                  stationRestSeconds: _integer(
                    s[CourseFields.stationRestSeconds],
                  ),
                  setConfigs: List.unmodifiable([
                    for (final c in _objects(s[CourseFields.setConfigs]))
                      PodSetConfig(
                        workSeconds: _integer(c[CourseFields.workSeconds]),
                        restSeconds: _integer(c[CourseFields.restSeconds]),
                      ),
                  ]),
                ),
            ]),
          ),
      ]),
      plan: decodePlan(_object(source[CourseFields.plan])),
    );
  }

  /// Repository scripts accept object items only. Remote plan messages also
  /// accept string/scalar items and discard wholly empty sections.
  Plan decodePlan(Map<String, Object?> source, {bool message = false}) => Plan(
    sections: List.unmodifiable([
      for (final s in _objects(source[CourseFields.sections]))
        for (final section in [
          PlanSection(
            title:
                message
                    ? trimLegacyWhitespace(_string(s, CourseFields.title))
                    : _string(s, CourseFields.title),
            items: List.unmodifiable([
              for (final i in _list(s[CourseFields.items]))
                if (i is Map || message)
                  for (final text in [
                    trimLegacyWhitespace(
                      i is Map
                          ? _string(_object(i), CourseFields.text)
                          : _valueString(i),
                    ),
                  ])
                    if (text.isNotEmpty) PlanItem(text: text),
            ]),
          ),
        ])
          if (!message ||
              section.title!.isNotEmpty ||
              section.items!.isNotEmpty)
            section,
    ]),
  );

  WaterfallSection _waterfall(Map<String, Object?> s, String fallback) =>
      WaterfallSection(
        title: _string(s, CourseFields.title, fallback),
        items: List.unmodifiable([
          for (final i in _objects(s[CourseFields.items]))
            WaterfallItem(
              actionId: _string(i, CourseFields.actionId),
              actionName: _string(i, CourseFields.actionName),
              mediaUrl: _string(i, CourseFields.mediaUrl),
              cue: _string(i, CourseFields.cue),
              seconds: _integer(i[CourseFields.seconds]),
            ),
        ]),
      );

  String _target(Object? value) {
    if (value == null) {
      return '';
    }
    if (value is Map) {
      final j = _object(value);
      for (final key in [
        CourseFields.text,
        CourseFields.label,
        CourseFields.display,
        CourseFields.displayText,
        CourseFields.nameKey,
      ]) {
        final text = trimLegacyWhitespace(_string(j, key));
        if (text.isNotEmpty) {
          return text;
        }
      }
      final amount = trimLegacyWhitespace(_string(j, CourseFields.value));
      final unit = trimLegacyWhitespace(_string(j, CourseFields.unit));
      return amount.isEmpty ? '' : '$amount$unit';
    }
    final text = trimLegacyWhitespace(_valueString(value));
    return text.toLowerCase() == 'null' ? '' : text;
  }

  /// Canonical normalized codec output, not a byte-preserving raw JSON archive.
  Map<String, Object?> toJson(CourseScript course) {
    final m = course.metadata;
    Map<String, Object?> waterfall(WaterfallSection? s) => {
      CourseFields.title: s?.title ?? '',
      CourseFields.items: [
        for (final i in s?.items ?? <WaterfallItem>[])
          {
            CourseFields.actionId: i.actionId,
            CourseFields.actionName: i.actionName,
            CourseFields.mediaUrl: i.mediaUrl,
            CourseFields.seconds: i.seconds,
            CourseFields.cue: i.cue,
          },
      ],
    };
    return {
      CourseFields.metadata: {
        CourseFields.id: m?.id ?? '',
        CourseFields.nameKey: m?.name ?? '',
        CourseFields.version: m?.version ?? '',
        CourseFields.creator: m?.creator ?? '',
        CourseFields.description: m?.description ?? '',
        CourseFields.topic: m?.topic ?? '',
        CourseFields.rotationType:
            m?.rotationType ?? CoursePolicy.defaultRotationType,
        CourseFields.defaultHydrateSeconds: m?.defaultHydrateSeconds ?? 0,
        CourseFields.readyDurations: {
          if (m != null && m.readyWarmupSeconds >= 0)
            CourseFields.warmupSeconds: m.readyWarmupSeconds,
          if (m != null && m.readyWorkoutSeconds >= 0)
            CourseFields.workoutSeconds: m.readyWorkoutSeconds,
          if (m != null && m.readyCooldownSeconds >= 0)
            CourseFields.cooldownSeconds: m.readyCooldownSeconds,
        },
        CourseFields.trainingPanel: {
          CourseFields.setCount: m?.setCount ?? 0,
          CourseFields.breakCount: m?.breakCount ?? 0,
          CourseFields.workSeconds: m?.workSeconds ?? 0,
          CourseFields.restSeconds: m?.restSeconds ?? 0,
        },
      },
      CourseFields.sections: {
        CourseFields.warmup: waterfall(course.warmup),
        CourseFields.cooldown: waterfall(course.cooldown),
      },
      CourseFields.training: {
        CourseFields.videoGroups: [
          for (final g in course.videoGroups ?? <VideoGroup>[])
            if (g != null)
              {
                CourseFields.id: g.id,
                CourseFields.nameKey: g.name,
                CourseFields.screenCount: g.screenCount,
                CourseFields.screens: [
                  for (final s in g.screens ?? <VideoGroupScreen>[])
                    if (s != null)
                      {
                        CourseFields.screenIndex: s.screenIndex,
                        CourseFields.stationLabel: s.stationLabel,
                        CourseFields.rowLayouts: s.rowLayouts,
                        CourseFields.videoCards: [
                          for (final c in s.videoCards ?? <VideoCard>[])
                            if (c != null)
                              {
                                CourseFields.actionId: c.actionId,
                                CourseFields.actionName: c.actionName,
                                CourseFields.mediaUrl: c.mediaUrl,
                                CourseFields.stationNumber: c.stationNumber,
                                CourseFields.target: c.target,
                              },
                        ],
                      },
                ],
              },
        ],
        CourseFields.pods: [
          for (final p in course.pods ?? <Pod>[])
            if (p != null)
              {
                CourseFields.nameKey: p.name,
                CourseFields.videoGroupId: p.videoGroupId,
                CourseFields.ending: p.ending,
                if (p.endingSeconds >= 0)
                  CourseFields.endingSeconds: p.endingSeconds,
                CourseFields.stationFlow: p.stationFlow,
                CourseFields.screens: [
                  for (final s in p.screens ?? <PodScreen>[])
                    if (s != null)
                      {
                        CourseFields.screenIndex: s.screenIndex,
                        CourseFields.loopCount: s.loopCount,
                        CourseFields.stationRestSeconds: s.stationRestSeconds,
                        CourseFields.setConfigs: [
                          for (final c in s.setConfigs ?? <PodSetConfig>[])
                            if (c != null)
                              {
                                CourseFields.workSeconds: c.workSeconds,
                                CourseFields.restSeconds: c.restSeconds,
                              },
                        ],
                      },
                ],
              },
        ],
      },
      CourseFields.plan: {
        CourseFields.sections: [
          for (final s in course.plan?.sections ?? <PlanSection>[])
            {
              CourseFields.title: s.title,
              CourseFields.items: [
                for (final i in s.items ?? <PlanItem>[])
                  {CourseFields.text: i.text},
              ],
            },
        ],
      },
    };
  }
}

Map<String, Object?> _object(Object? v) =>
    v is Map ? v.cast<String, Object?>() : const {};
List<Object?> _list(Object? v) => v is List ? v : const [];
Iterable<Map<String, Object?>> _objects(Object? v) =>
    _indexedObjects(v).map((v) => v.$2);
Iterable<(int, Map<String, Object?>)> _indexedObjects(Object? v) sync* {
  final list = _list(v);
  for (var i = 0; i < list.length; i++) {
    if (list[i] is Map) {
      yield (i, _object(list[i]));
    }
  }
}

String _valueString(Object? v) =>
    v is Map || v is List ? jsonEncode(v) : v?.toString() ?? '';
String _string(Map<String, Object?> m, String key, [String fallback = '']) =>
    m.containsKey(key)
        ? (m[key] == null ? 'null' : _valueString(m[key]))
        : fallback;
int _integer(Object? value, [int fallback = 0]) {
  final number =
      value is num
          ? value
          : value is String
          ? num.tryParse(value)
          : null;
  if (number == null) {
    return fallback;
  }
  if (number.isNaN) {
    return 0;
  }
  // Android JSONObject.optInt uses Number.intValue / double-to-int narrowing.
  if (value is int) {
    return value.toSigned(IntegerCompatibilityPolicy.signedIntBits);
  }
  final max = (1 << (IntegerCompatibilityPolicy.signedIntBits - 1)) - 1;
  return number.clamp(-max - 1, max).toInt();
}

int _optional(Map<String, Object?> m, String key) =>
    m.containsKey(key) ? math.max(_integer(m[key], -1), 0) : -1;
