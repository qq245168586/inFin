import 'package:flutter_test/flutter_test.dart';
import 'package:infini_tv_flutter/application/schedule_codec.dart';
import 'package:tv_contracts/tv_contracts.dart';

Map<String, Object?> scheduleFixture() => {
  'id': 12,
  'courseId': 34,
  'courseName': 'Listing',
  'beginTime': '2026-11-19T00:30:00Z',
  'duration': 45,
  'set': 'Schedule sets',
  'course': {
    'name': 'Fallback name',
    'description': 'Listing description',
    'topic': 'Listing topic',
    'rotationType': 'lane',
    'logoMedia': {'url': '/media/logo.png'},
    'script': {
      'metadata': {'name': 'Script name', 'description': 'Old', 'topic': 'Old'},
      'sections': {
        'warmup': {
          'items': [
            {'mediaUrl': '/media/warm.mp4'},
          ],
        },
      },
      'training': {
        'videoGroups': [
          {
            'screens': [
              {
                'videoCards': [
                  {'mediaUrl': '/media/train.mp4'},
                ],
              },
            ],
          },
        ],
      },
    },
  },
};

void main() {
  test(
    'APP-SCHEDULE-001 nested script metadata and original are preserved',
    () {
      final source = scheduleFixture();
      final record = ScheduleCodec.record(
        source,
        mediaPolicy: MediaPolicy.valueCacheRequired,
        localMedia: {
          '/media/warm.mp4': '/private/warm',
          '/media/train.mp4': '/private/train',
        },
      );
      expect(record.scheduleId, '12');
      expect(record.courseId, '34');
      expect(record.mediaReady, isTrue);
      final script = record.payload[BundleFields.courseScript] as Map;
      expect(
        script[CourseFields.metadata],
        containsPair('name', 'Script name'),
      );
      expect(
        script[CourseFields.metadata],
        containsPair('description', 'Listing description'),
      );
      expect(
        script[CourseFields.metadata],
        containsPair('topic', 'Listing topic'),
      );
      expect(
        script[CourseFields.metadata],
        containsPair('rotationType', 'LANE'),
      );
      expect(record.payload[ApplicationFields.payload], source);
      expect(
        record.payload[ApplicationFields.startTime],
        '2026-11-19T08:30:00.000Z',
      );
      expect(
        (record.payload[ApplicationFields.display] as Map)[ApplicationFields
            .sets],
        'Schedule sets',
      );
      expect(
        ((source['course'] as Map)['script'] as Map)['metadata'],
        containsPair('description', 'Old'),
      );
    },
  );

  test('APP-SCHEDULE-002 only complete required media can be ready', () {
    expect(
      ScheduleCodec.record(
        scheduleFixture(),
        mediaPolicy: MediaPolicy.valueCacheRequired,
        localMedia: {'/media/warm.mp4': '/private/warm'},
      ).mediaReady,
      isFalse,
    );
    expect(
      ScheduleCodec.record(
        scheduleFixture(),
        mediaPolicy: MediaPolicy.valueMetadataOnly,
      ).mediaReady,
      isTrue,
    );
    expect(
      ScheduleCodec.record({
        'id': 12,
        'courseId': 34,
      }, mediaPolicy: MediaPolicy.valueCacheRequired).mediaReady,
      isFalse,
    );
  });

  test('APP-SCHEDULE-003 optional plan and display alias precedence', () {
    final source = scheduleFixture()..remove('set');
    final course = source['course'] as Map<String, Object?>;
    source['scheduleDisplay'] = {'set': 'Nested schedule'};
    course['SetText'] = 'Direct course';
    source['coursePlan'] = {
      'sections': [
        {'title': 'Plan', 'items': []},
      ],
    };
    final record = ScheduleCodec.record(
      source,
      mediaPolicy: MediaPolicy.valueMetadataOnly,
    );
    expect(
      (record.payload[ApplicationFields.display] as Map)['sets'],
      'Direct course',
    );
    expect(
      (record.payload[BundleFields.courseScript] as Map)['plan'],
      source['coursePlan'],
    );
  });
}
