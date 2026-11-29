import 'package:tv_contracts/tv_contracts.dart';
import 'package:tv_core/src/common/text_normalization.dart';

abstract final class MediaDownloadRequestHeaders {
  static const headerIntent = Headers.mediaIntent;
  static const headerDeviceId = Headers.deviceId;
  static const headerScreenNumber = Headers.screenNumber;
  static const headerChecksum = Headers.mediaChecksum;
  static const headerAppVersion = Headers.appVersion;
  static Map<String, String> create(
    String? deviceId,
    int screenNumber,
    String? checksum,
    String? appVersion,
  ) {
    final headers = <String, String>{headerIntent: HttpValues.mediaIntent};
    void putIfPresent(String name, String? value) {
      final normalized = trimLegacyWhitespace(value ?? '');
      if (normalized.isNotEmpty) {
        headers[name] = normalized;
      }
    }

    putIfPresent(headerDeviceId, deviceId);
    if (screenNumber > 0) {
      headers[headerScreenNumber] = '$screenNumber';
    }
    putIfPresent(headerChecksum, checksum);
    putIfPresent(headerAppVersion, appVersion);
    return headers;
  }
}
