import 'package:test/test.dart';
import 'package:tv_core/src/sync/policy/local_video_playback_policy.dart';
import 'package:tv_core/src/sync/policy/media_download_retry_policy.dart';

void main() {
  test('G1_CACHE_005_nbspIsRetainedInObservedLocalPaths', () {
    final observed = <String>[];
    LocalFileObservation observe(String path) {
      observed.add(path);
      return LocalFileObservation(
        absolutePath: '/resolved/video.mp4',
        isFile: true,
        canRead: true,
        lengthBytes: 1,
      );
    }

    for (final path in [
      '\u00a0/cache/video.mp4\u00a0',
      '\u00a0',
      '\u00a0https://example.test/video.mp4',
    ]) {
      expect(
        LocalVideoPlaybackPolicy.resolvePlayablePath(
          path,
          observeFile: observe,
        ),
        '/resolved/video.mp4',
      );
    }
    expect(observed, [
      '\u00a0/cache/video.mp4\u00a0',
      '\u00a0',
      '\u00a0https://example.test/video.mp4',
    ]);
  });
  test('G1_CACHE_006_nulEdgesAreTrimmedBeforePathEligibility', () {
    final observed = <String>[];
    LocalFileObservation observe(String path) {
      observed.add(path);
      return LocalFileObservation(
        absolutePath: '/cache/video.mp4',
        isFile: true,
        canRead: true,
        lengthBytes: 1,
      );
    }

    expect(
      LocalVideoPlaybackPolicy.resolvePlayablePath(
        '\u0000 \t/cache/video.mp4\r\n\u0000',
        observeFile: observe,
      ),
      '/cache/video.mp4',
    );
    expect(observed, ['/cache/video.mp4']);
    observed.clear();
    for (final path in [
      '\u0000 \t\r\n',
      '\u0000https://example.test/video.mp4\u0000',
    ]) {
      expect(
        LocalVideoPlaybackPolicy.resolvePlayablePath(
          path,
          observeFile: observe,
        ),
        '',
      );
    }
    expect(observed, isEmpty);
    expect(
      LocalVideoPlaybackPolicy.resolvePlayablePath(
        '\u0000file:///cache/video.mp4\u0000',
        observeFile: observe,
      ),
      '/cache/video.mp4',
    );
    expect(observed, ['/cache/video.mp4']);
  });
  test('G1_RETRY_003_nbspRetryAfterDoesNotBecomeDecimalSeconds', () {
    expect(MediaDownloadRetryPolicy.delayMs(3, '\u00a02\u00a0'), 4000);
    expect(MediaDownloadRetryPolicy.delayMs(3, '\u00a0'), 4000);
  });
  test('G1_RETRY_004_nulRetryAfterEdgesAreTrimmedBeforeDecimalParsing', () {
    expect(MediaDownloadRetryPolicy.delayMs(3, '\u0000 \t2\r\n\u0000'), 2000);
    expect(MediaDownloadRetryPolicy.delayMs(3, '\u0000'), 4000);
    expect(MediaDownloadRetryPolicy.delayMs(3, '2\u00002'), 4000);
  });
}
