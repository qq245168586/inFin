import 'package:tv_core/src/common/text_normalization.dart';

/// A platform adapter supplies one observation; business code never opens files.
final class LocalFileObservation {
  const LocalFileObservation({
    required this.absolutePath,
    required this.isFile,
    required this.canRead,
    required this.lengthBytes,
  });
  final String absolutePath;
  final bool isFile;
  final bool canRead;
  final int lengthBytes;
}

/// Receives a raw local path or decoded file-URI path. The platform adapter
/// resolves platform syntax/absolute paths and supplies file facts, or null.
typedef LocalFileObserver = LocalFileObservation? Function(String path);

abstract final class LocalVideoPlaybackPolicy {
  /// Rejects remote media before observation; accepts only a readable, nonempty
  /// regular file. Observation is a snapshot, not a playback-time file lease.
  static String resolvePlayablePath(
    String? mediaPath, {
    required LocalFileObserver observeFile,
  }) {
    if (mediaPath == null) {
      return '';
    }
    final normalized = trimLegacyWhitespace(mediaPath);
    if (normalized.isEmpty) {
      return '';
    }
    final lower = normalized.toLowerCase();
    if (lower.startsWith('http://') || lower.startsWith('https://')) {
      return '';
    }
    var path = normalized;
    if (lower.startsWith('file://')) {
      try {
        final rawPath = normalized.substring('file://'.length);
        if (rawPath.isEmpty) {
          return '';
        }
        // Dart's URI parser repairs some invalid URI characters; Java rejected them.
        if (RegExp(r'[\x00-\x20<>"{}|\\^`]').hasMatch(normalized) ||
            RegExp(r'%(?![0-9a-fA-F]{2})').hasMatch(normalized)) {
          return '';
        }
        final uri = Uri.parse(normalized);
        if (uri.authority.isNotEmpty ||
            uri.hasQuery ||
            uri.hasFragment ||
            uri.path.isEmpty) {
          return '';
        }
        // URI.path normalizes dot segments, unlike Java File(URI). The
        // adapter receives decoded syntax and owns platform path resolution.
        path = Uri.decodeComponent(rawPath);
      } on FormatException {
        return '';
      }
    }
    final observation = observeFile(path);
    if (observation == null ||
        !observation.isFile ||
        !observation.canRead ||
        observation.lengthBytes <= 0) {
      return '';
    }
    return observation.absolutePath;
  }
}
