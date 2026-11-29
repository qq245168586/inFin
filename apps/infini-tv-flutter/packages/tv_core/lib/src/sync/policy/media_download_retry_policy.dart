import 'package:tv_contracts/tv_contracts.dart';
import 'package:tv_core/src/common/text_normalization.dart';

abstract final class MediaDownloadRetryPolicy {
  static const maxAttemptsPerUrl = MediaRetryPolicy.maxAttemptsPerUrl;
  static bool isRetryableStatus(int statusCode) =>
      MediaRetryPolicy.retryableStatuses.contains(statusCode);

  /// Returns milliseconds after a one-based failed attempt. Retry-After is
  /// decimal seconds only; signed Java overflow is compatibility, not policy advice.
  static int delayMs(int failedAttempt, String? retryAfterHeader) {
    final value = trimLegacyWhitespace(retryAfterHeader ?? '');
    if (RegExp(r'^[+-]?[0-9]+$').hasMatch(value)) {
      final seconds = BigInt.tryParse(value);
      final signedLongLimit =
          BigInt.one << (IntegerCompatibilityPolicy.signedLongBits - 1);
      if (seconds != null &&
          seconds >= -signedLongLimit &&
          seconds < signedLongLimit) {
        // Java multiplies a signed long without overflow checking. Keep that
        // behavior explicit and identical on Dart VM and JavaScript runtimes.
        final delay = ((seconds < BigInt.zero ? BigInt.zero : seconds) *
                BigInt.from(Duration.millisecondsPerSecond))
            .toSigned(IntegerCompatibilityPolicy.signedLongBits);
        if (delay > BigInt.zero) {
          return delay > BigInt.from(MediaRetryPolicy.maxDelayMs)
              ? MediaRetryPolicy.maxDelayMs
              : delay.toInt();
        }
      }
    }
    final exponent = (failedAttempt - 1)
        .toSigned(IntegerCompatibilityPolicy.signedIntBits)
        .clamp(0, MediaRetryPolicy.maxBackoffExponent);
    final delay = MediaRetryPolicy.baseDelayMs << exponent;
    return delay > MediaRetryPolicy.maxDelayMs
        ? MediaRetryPolicy.maxDelayMs
        : delay;
  }
}
