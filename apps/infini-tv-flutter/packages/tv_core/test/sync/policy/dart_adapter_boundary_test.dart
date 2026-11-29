import 'package:test/test.dart';
import 'package:tv_core/src/sync/policy/local_video_playback_policy.dart';
import 'package:tv_core/src/sync/policy/media_download_retry_policy.dart';

void main() {
  test(
    'G1_CACHE_003_injectedObservationsPreservePathsAndRejectUnreadableFiles',
    () {
      final calls = <String>[];
      LocalFileObservation observe(String path) {
        calls.add(path);
        return LocalFileObservation(
          absolutePath: '/resolved/video.mp4',
          isFile: true,
          canRead: true,
          lengthBytes: 1,
        );
      }

      for (final path in [
        'relative.mp4',
        r'C:\cache\video.mp4',
        'file:///cache/../video.mp4',
        'file:///cache%2Fvideo.mp4',
      ]) {
        expect(
          LocalVideoPlaybackPolicy.resolvePlayablePath(
            path,
            observeFile: observe,
          ),
          '/resolved/video.mp4',
        );
      }
      expect(calls, [
        'relative.mp4',
        r'C:\cache\video.mp4',
        '/cache/../video.mp4',
        '/cache/video.mp4',
      ]);
      expect(
        LocalVideoPlaybackPolicy.resolvePlayablePath(
          '/video.mp4',
          observeFile:
              (_) => LocalFileObservation(
                absolutePath: '/video.mp4',
                isFile: true,
                canRead: false,
                lengthBytes: 1,
              ),
        ),
        '',
      );
      expect(
        LocalVideoPlaybackPolicy.resolvePlayablePath(
          '/video.mp4',
          observeFile:
              (_) => LocalFileObservation(
                absolutePath: '/video.mp4',
                isFile: true,
                canRead: true,
                lengthBytes: -1,
              ),
        ),
        '',
      );
    },
  );
  test('G1_CACHE_004_invalidFileUrisNeverReachObservation', () {
    for (final path in [
      'file://localhost/video.mp4',
      'file:///video.mp4?',
      'file:///video.mp4#',
      'file://',
      'file:///video%xx.mp4',
      'file://[bad/video',
      'file:///video name.mp4',
    ]) {
      expect(
        LocalVideoPlaybackPolicy.resolvePlayablePath(
          path,
          observeFile: (_) => throw StateError('Invalid URI observed: $path'),
        ),
        '',
        reason: path,
      );
    }
  });
  test('G1_RETRY_002_decimalLongParsingAndOverflowRemainLegacyCompatible', () {
    expect(MediaDownloadRetryPolicy.maxAttemptsPerUrl, 3);
    for (final value in [
      '0',
      '0x10',
      '1.5',
      'Wed, 21 Oct 2015 07:28:00 GMT',
      '9223372036854775808',
      '-9223372036854775809',
      '9223372036854775807',
    ]) {
      expect(MediaDownloadRetryPolicy.delayMs(2, value), 2000, reason: value);
    }
    expect(MediaDownloadRetryPolicy.delayMs(1, '+2'), 2000);
    expect(MediaDownloadRetryPolicy.delayMs(2, '-9223372036854775808'), 2000);
    expect(MediaDownloadRetryPolicy.delayMs(-2147483648, null), 16000);
    expect(MediaDownloadRetryPolicy.delayMs(2147483647, null), 16000);
  });
}
