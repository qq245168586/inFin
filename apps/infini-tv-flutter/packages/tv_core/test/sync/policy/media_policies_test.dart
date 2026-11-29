import 'package:test/test.dart';
import 'package:tv_core/src/sync/policy/local_video_playback_policy.dart';
import 'package:tv_core/src/sync/policy/media_download_retry_policy.dart';
import 'package:tv_core/src/sync/policy/screen_media_resource_policy.dart';

const readable = LocalFileObservation(
  absolutePath: '/cache/video.mp4',
  isFile: true,
  canRead: true,
  lengthBytes: 3,
);

void main() {
  test('LEG-LOCALVIDEO-001 rejectsRemoteAndMissingMedia', () {
    final observed = <String>[];
    LocalFileObservation? missing(String path) {
      observed.add(path);
      return null;
    }

    expect(
      LocalVideoPlaybackPolicy.resolvePlayablePath(
        'https://example.com/video.mp4',
        observeFile: missing,
      ),
      '',
    );
    expect(
      LocalVideoPlaybackPolicy.resolvePlayablePath(
        'http://example.com/video.mp4',
        observeFile: missing,
      ),
      '',
    );
    expect(
      LocalVideoPlaybackPolicy.resolvePlayablePath(
        '/missing/video.mp4',
        observeFile: missing,
      ),
      '',
    );
    expect(observed, ['/missing/video.mp4']);
  });
  test('LEG-LOCALVIDEO-002 acceptsReadableLocalMedia', () {
    final resolved = LocalVideoPlaybackPolicy.resolvePlayablePath(
      readable.absolutePath,
      observeFile: (_) => readable,
    );
    expect(resolved, isNotEmpty);
    expect(resolved, readable.absolutePath);
  });
  test('LEG-RETRY-001 isRetryableStatus_onlyAllowsTemporaryFailures', () {
    expect(MediaDownloadRetryPolicy.isRetryableStatus(429), isTrue);
    expect(MediaDownloadRetryPolicy.isRetryableStatus(503), isTrue);
    expect(MediaDownloadRetryPolicy.isRetryableStatus(404), isFalse);
    expect(MediaDownloadRetryPolicy.isRetryableStatus(401), isFalse);
  });
  test('LEG-RETRY-002 delayMs_prefersRetryAfterAndBoundsExponentialDelay', () {
    expect(MediaDownloadRetryPolicy.delayMs(1, '5'), 5000);
    expect(MediaDownloadRetryPolicy.delayMs(1, ''), 1000);
    expect(MediaDownloadRetryPolicy.delayMs(2, 'invalid'), 2000);
    expect(MediaDownloadRetryPolicy.delayMs(8, '120'), 30000);
  });
  test('LEG-MEDIAPOLICY-001 infoScreensUseMetadataOnly', () {
    expect(ScreenMediaResourcePolicy.forScreen(2).wireValue, 'METADATA_ONLY');
    expect(ScreenMediaResourcePolicy.forScreen(4).wireValue, 'METADATA_ONLY');
  });
  test('LEG-MEDIAPOLICY-002 videoScreensRequireCachedMedia', () {
    for (final screen in [1, 3, 5]) {
      expect(
        ScreenMediaResourcePolicy.forScreen(screen).wireValue,
        'CACHE_REQUIRED',
      );
    }
  });
  test('G1_RETRY_001_exponentCapIsSixteenSecondsWithoutRetryAfter', () {
    expect(MediaDownloadRetryPolicy.delayMs(100, ''), 16000);
    expect(MediaDownloadRetryPolicy.delayMs(0, null), 1000);
    expect(MediaDownloadRetryPolicy.delayMs(1, ' '), 1000);
    expect(MediaDownloadRetryPolicy.delayMs(1, '-2'), 1000);
    expect(MediaDownloadRetryPolicy.delayMs(1, '31'), 30000);
    expect(MediaDownloadRetryPolicy.delayMs(1, ' 2 '), 2000);
    for (final code in [408, 425, 429, 500, 502, 503, 504]) {
      expect(MediaDownloadRetryPolicy.isRetryableStatus(code), isTrue);
    }
    for (final code in [0, 200, 401, 404, 501, 505]) {
      expect(MediaDownloadRetryPolicy.isRetryableStatus(code), isFalse);
    }
  });
  test('G1_CACHE_001_localUriRequiresNonemptyRegularFile', () {
    LocalFileObservation? forbidden(String path) =>
        throw StateError('Unexpected observation: $path');
    for (final path in [
      null,
      ' ',
      ' HTTPS://example.test/v.mp4 ',
      'file://invalid host/file',
    ]) {
      expect(
        LocalVideoPlaybackPolicy.resolvePlayablePath(
          path,
          observeFile: forbidden,
        ),
        '',
      );
    }
    const directory = LocalFileObservation(
      absolutePath: '/cache',
      isFile: false,
      canRead: true,
      lengthBytes: 2,
    );
    expect(
      LocalVideoPlaybackPolicy.resolvePlayablePath(
        '/cache',
        observeFile: (_) => directory,
      ),
      '',
    );
    const empty = LocalFileObservation(
      absolutePath: '/cache/video with spaces.mp4',
      isFile: true,
      canRead: true,
      lengthBytes: 0,
    );
    expect(
      LocalVideoPlaybackPolicy.resolvePlayablePath(
        empty.absolutePath,
        observeFile: (_) => empty,
      ),
      '',
    );
    const filled = LocalFileObservation(
      absolutePath: '/cache/video with spaces.mp4',
      isFile: true,
      canRead: true,
      lengthBytes: 2,
    );
    expect(
      LocalVideoPlaybackPolicy.resolvePlayablePath(
        ' file:///cache/video%20with%20spaces.mp4 ',
        observeFile: (path) {
          expect(path, filled.absolutePath);
          return filled;
        },
      ),
      filled.absolutePath,
    );
  });
  test('G1_CACHE_002_unknownScreenKeepsLegacyCacheRequiredFallback', () {
    expect(ScreenMediaResourcePolicy.forScreen(0).wireValue, 'CACHE_REQUIRED');
    expect(ScreenMediaResourcePolicy.forScreen(6).wireValue, 'CACHE_REQUIRED');
  });
}
