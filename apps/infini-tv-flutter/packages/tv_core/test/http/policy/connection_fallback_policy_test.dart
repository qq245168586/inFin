import 'package:test/test.dart';
import 'package:tv_core/src/http/policy/connection_fallback_policy.dart';

const base = 'https://primary.example.test';
const api = '$base/api';
const backup = 'https://backup.example.test';
const backupApi = '$backup/api';

void main() {
  test('LEG-FALLBACK-001 shouldUseBackup_respectsFailureThresholdBoundary', () {
    expect(ConnectionFallbackPolicy.shouldUseBackup(1, 2), isFalse);
    expect(ConnectionFallbackPolicy.shouldUseBackup(2, 2), isTrue);
  });
  test(
    'LEG-FALLBACK-002 resolveMediaUrlCandidates_keepsPrimaryOnlyBeforeFallback',
    () {
      expect(
        ConnectionFallbackPolicy.resolveMediaUrlCandidates(
          'bundle.json',
          base,
          api,
          backup,
          backupApi,
          false,
        ),
        ['$api/bundle.json'],
      );
    },
  );
  test(
    'LEG-FALLBACK-003 resolveMediaUrlCandidates_rewritesRelativeAndAbsolutePrimaryUrlsForFallback',
    () {
      expect(
        ConnectionFallbackPolicy.resolveMediaUrlCandidates(
          '/media/a.mp4',
          base,
          api,
          backup,
          backupApi,
          true,
        ),
        ['$base/media/a.mp4', '$backup/media/a.mp4'],
      );
      expect(
        ConnectionFallbackPolicy.resolveMediaUrlCandidates(
          '$base/media/a.mp4',
          base,
          api,
          backup,
          backupApi,
          true,
        ),
        ['$base/media/a.mp4', '$backup/media/a.mp4'],
      );
      expect(
        ConnectionFallbackPolicy.resolveMediaUrlCandidates(
          'bundle.json',
          base,
          api,
          backup,
          backupApi,
          true,
        ),
        ['$api/bundle.json', '$backupApi/bundle.json'],
      );
    },
  );
  test('LEG-FALLBACK-004 brokerUris_addsMqttBackupOnlyWhenRequested', () {
    expect(
      ConnectionFallbackPolicy.brokerUris(
        'wss://primary.example.test/mqtt',
        'wss://backup.example.test/mqtt',
        false,
      ),
      ['wss://primary.example.test/mqtt'],
    );
    expect(
      ConnectionFallbackPolicy.brokerUris(
        'wss://primary.example.test/mqtt',
        'wss://backup.example.test/mqtt',
        true,
      ),
      ['wss://primary.example.test/mqtt', 'wss://backup.example.test/mqtt'],
    );
  });
  test('G1_HTTP_001_candidatesDeduplicateAndOmitMissingOrigins', () {
    expect(ConnectionFallbackPolicy.baseUrlCandidates(null, '', true), isEmpty);
    expect(ConnectionFallbackPolicy.baseUrlCandidates('a', 'a', true), ['a']);
    expect(ConnectionFallbackPolicy.baseUrlCandidates('a', 'b', false), ['a']);
    expect(ConnectionFallbackPolicy.shouldUseBackup(0, -1), isTrue);
    expect(ConnectionFallbackPolicy.brokerUris(null, null, true).length, 0);
  });
  test(
    'G1_HTTP_002_absoluteExternalAndIndependentApiOriginsKeepLegacyOrdering',
    () {
      expect(
        ConnectionFallbackPolicy.resolveMediaUrlCandidates(
          null,
          'a',
          'b',
          'c',
          'd',
          true,
        ),
        isEmpty,
      );
      expect(
        ConnectionFallbackPolicy.resolveMediaUrlCandidates(
          'https://api.example.test/a',
          null,
          'https://api.example.test',
          '',
          'https://backup-api.example.test',
          true,
        ),
        ['https://api.example.test/a', 'https://backup-api.example.test/a'],
      );
      expect(
        ConnectionFallbackPolicy.resolveMediaUrlCandidates(
          'http://external.example.test/a',
          '',
          'https://api.example.test',
          '',
          '',
          true,
        ),
        ['http://external.example.test/a'],
      );
      expect(
        ConnectionFallbackPolicy.resolveMediaUrlCandidates(
          'https://external.example.test/a',
          'a',
          'b',
          'c',
          'd',
          false,
        ),
        ['https://external.example.test/a'],
      );
    },
  );
}
