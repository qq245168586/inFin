import 'package:test/test.dart';
import 'package:tv_core/src/common/text_normalization.dart';
import 'package:tv_core/src/course/model/course_script.dart';
import 'package:tv_core/src/course/model/tv_schedule_item.dart';
import 'package:tv_core/src/course/screen/effective_pod_screen.dart';

void main() {
  test('DART_TEXT_001 trimRemovesOnlyLegacyBoundaryCodeUnits', () {
    // Independent literal oracle, not generated policy values.
    for (var code = 0; code <= 32; code++) {
      final control = String.fromCharCode(code);
      expect(
        trimLegacyWhitespace('${control}value$control'),
        'value',
        reason: 'code unit $code',
      );
      expect(trimLegacyWhitespace(control), '', reason: 'all-trimmed $code');
    }
    expect(trimLegacyWhitespace(''), '');
    expect(trimLegacyWhitespace('left'), 'left');
    expect(trimLegacyWhitespace('  left'), 'left');
    expect(trimLegacyWhitespace('right\x00'), 'right');
    expect(trimLegacyWhitespace('a\x00 b'), 'a\x00 b');
    expect(trimLegacyWhitespace('\x00\t \r\n'), '');
  });
  test('DART_TEXT_002 trimRetainsUnicodeWhitespaceAndSurrogatePairs', () {
    for (final preserved in [
      '\u0021',
      '\u0085',
      '\u00a0',
      '\u2003',
      '\u2028',
      '\u202f',
      '\u3000',
      '\ufeff',
      '\u{1f600}',
    ]) {
      expect(trimLegacyWhitespace(preserved), preserved);
      expect(trimLegacyWhitespace('\x00 $preserved\t'), preserved);
      expect(
        trimLegacyWhitespace('${preserved}value$preserved'),
        '${preserved}value$preserved',
      );
    }
  });
  test('DART_MODEL_002 rotationBlankCheckRetainsJavaWhitespaceSemantics', () {
    expect(Metadata(rotationType: '\u00a0').rotationType, '\u00a0');
    expect(Metadata(rotationType: '\x00').rotationType, 'REGION');
    expect(
      Metadata(rotationType: '\x00 REGION \x00').rotationType,
      '\x00 REGION \x00',
    );
  });
  test('DART_MODEL_003 cardTargetTrimsControlsButRetainsUnicodeWhitespace', () {
    expect(VideoCard(target: '\u00a0').target, '\u00a0');
    expect(VideoCard(target: '\x00target\x00').target, 'target');
    expect(VideoCard(target: 'a\x00b').target, 'a\x00b');
  });
  test('DART_MODEL_004 scheduleDisplayUsesLegacyTrimForEveryField', () {
    for (final entry
        in {
          '\u00a0': '\u00a0',
          '\x00value\x00': 'value',
          'a\x00b': 'a\x00b',
        }.entries) {
      final fields = ScheduleDisplayFields(
        setText: entry.key,
        workText: entry.key,
        restText: entry.key,
        switchText: entry.key,
        portText: entry.key,
        leaderText: entry.key,
      );
      expect([
        fields.setText,
        fields.workText,
        fields.restText,
        fields.switchText,
        fields.portText,
        fields.leaderText,
      ], List.filled(6, entry.value));
    }
  });
  test(
    'DART_SCREEN_001 playableTextKeepsNbspAndRejectsNulInEachIdentityField',
    () {
      for (final text in ['\u00a0', '\x00']) {
        final cards = [
          VideoCard(actionId: text),
          VideoCard(actionName: text),
          VideoCard(mediaUrl: text),
        ];
        final result = EffectivePodScreen(
          sourceScreen: VideoGroupScreen(videoCards: cards),
        );
        expect(
          result.videoCards,
          text == '\u00a0' ? orderedEquals(cards) : isEmpty,
        );
      }
    },
  );
}
