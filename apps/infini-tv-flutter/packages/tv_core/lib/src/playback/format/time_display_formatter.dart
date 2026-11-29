import 'package:tv_contracts/tv_contracts.dart';

abstract final class TimeDisplayFormatter {
  /// Formats nonnegative seconds, showing minutes only at the minute boundary.
  static String formatCountdownSeconds(int seconds) {
    final safeSeconds = seconds < 0 ? 0 : seconds;
    if (safeSeconds < Duration.secondsPerMinute) {
      return '$safeSeconds';
    }
    return '${safeSeconds ~/ Duration.secondsPerMinute}:${_seconds(safeSeconds)}';
  }

  /// Formats elapsed seconds as minute/second fields, without wrapping at an hour.
  static String formatClockCountdown(int seconds) {
    final safeSeconds = seconds < 0 ? 0 : seconds;
    final minutes = (safeSeconds ~/ Duration.secondsPerMinute)
        .toString()
        .padLeft(TimeDisplayPolicy.clockFieldMinDigits, '0');
    return '$minutes:${_seconds(safeSeconds)}';
  }

  static String _seconds(int seconds) => (seconds % Duration.secondsPerMinute)
      .toString()
      .padLeft(TimeDisplayPolicy.clockFieldMinDigits, '0');
}
