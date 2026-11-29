import 'package:test/test.dart';
import 'package:tv_core/src/playback/format/time_display_formatter.dart';

void main() {
  test(
    'LEG-FORMAT-001 formatCountdownSeconds_clampsNegativeAndKeepsSubMinuteCompact',
    () {
      expect(TimeDisplayFormatter.formatCountdownSeconds(-4), '0');
      expect(TimeDisplayFormatter.formatCountdownSeconds(0), '0');
      expect(TimeDisplayFormatter.formatCountdownSeconds(59), '59');
    },
  );
  test('LEG-FORMAT-002 formatCountdownSeconds_formatsMinuteBoundaries', () {
    expect(TimeDisplayFormatter.formatCountdownSeconds(60), '1:00');
    expect(TimeDisplayFormatter.formatCountdownSeconds(61), '1:01');
    expect(TimeDisplayFormatter.formatCountdownSeconds(3600), '60:00');
  });
  test('LEG-FORMAT-003 formatClockCountdown_usesStableMinuteSecondWidth', () {
    expect(TimeDisplayFormatter.formatClockCountdown(-1), '00:00');
    expect(TimeDisplayFormatter.formatClockCountdown(7), '00:07');
    expect(TimeDisplayFormatter.formatClockCountdown(61), '01:01');
  });
}
