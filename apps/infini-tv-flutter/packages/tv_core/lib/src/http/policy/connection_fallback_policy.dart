abstract final class ConnectionFallbackPolicy {
  static bool shouldUseBackup(int secureFailureCount, int threshold) =>
      secureFailureCount >= (threshold < 0 ? 0 : threshold);
  static List<String> baseUrlCandidates(
    String? primaryBaseUrl,
    String? backupBaseUrl,
    bool includeBackup,
  ) {
    final candidates = <String>[];
    _addIfPresent(candidates, primaryBaseUrl);
    if (includeBackup) {
      _addIfPresent(candidates, backupBaseUrl);
    }
    return candidates;
  }

  /// Preserves primary-first ordering and legacy path-prefix rewriting.
  /// This constructs candidates only; it does not execute HTTP or approve hosts.
  static List<String> resolveMediaUrlCandidates(
    String? url,
    String? primaryBaseUrl,
    String? primaryApiBaseUrl,
    String? backupBaseUrl,
    String? backupApiBaseUrl,
    bool includeBackup,
  ) {
    final candidates = <String>[];
    if (url == null) {
      return candidates;
    }
    if (url.startsWith('http://') || url.startsWith('https://')) {
      _addIfPresent(candidates, url);
      if (includeBackup && _startsWithPath(url, primaryBaseUrl)) {
        _addIfPresent(
          candidates,
          '$backupBaseUrl${url.substring(primaryBaseUrl!.length)}',
        );
      } else if (includeBackup && _startsWithPath(url, primaryApiBaseUrl)) {
        _addIfPresent(
          candidates,
          '$backupApiBaseUrl${url.substring(primaryApiBaseUrl!.length)}',
        );
      }
      return candidates;
    }
    if (url.startsWith('/')) {
      for (final base in baseUrlCandidates(
        primaryBaseUrl,
        backupBaseUrl,
        includeBackup,
      )) {
        _addIfPresent(candidates, '$base$url');
      }
      return candidates;
    }
    for (final api in baseUrlCandidates(
      primaryApiBaseUrl,
      backupApiBaseUrl,
      includeBackup,
    )) {
      _addIfPresent(candidates, '$api/$url');
    }
    return candidates;
  }

  static List<String> brokerUris(
    String? primaryBrokerUri,
    String? backupBrokerUri,
    bool includeBackup,
  ) => baseUrlCandidates(primaryBrokerUri, backupBrokerUri, includeBackup);
  static bool _startsWithPath(String value, String? prefix) =>
      prefix != null && prefix.isNotEmpty && value.startsWith('$prefix/');
  static void _addIfPresent(List<String> values, String? value) {
    if (value == null || value.isEmpty || values.contains(value)) {
      return;
    }
    values.add(value);
  }
}
