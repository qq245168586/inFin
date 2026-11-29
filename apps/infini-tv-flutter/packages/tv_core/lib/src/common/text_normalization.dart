import 'package:tv_contracts/tv_contracts.dart';

/// Matches Java String.trim: remove only boundary UTF-16 code units U+0000
/// through the contract threshold. Preserve interior controls, NBSP and other
/// Unicode whitespace. Null handling remains with each caller.
String trimLegacyWhitespace(String value) {
  var start = 0;
  var end = value.length;
  while (start < end &&
      value.codeUnitAt(start) <= TextCompatibilityPolicy.maxTrimmedCodeUnit) {
    start++;
  }
  while (end > start &&
      value.codeUnitAt(end - 1) <= TextCompatibilityPolicy.maxTrimmedCodeUnit) {
    end--;
  }
  return value.substring(start, end);
}
