import 'dart:io';
import 'dart:isolate';
import 'package:test/test.dart';
import 'package:tv_playback/resources/playback_text.dart';

void main() {
  test(
    'PB-RESOURCES: exact compatibility display strings and no executable policy',
    () async {
      expect(
        [
          PlaybackText.remaining,
          PlaybackText.training,
          PlaybackText.work,
          PlaybackText.rest,
          PlaybackText.switchStation,
          PlaybackText.moveStation,
          PlaybackText.moveZone,
          PlaybackText.hydrate,
          PlaybackText.finish,
          PlaybackText.preview,
          PlaybackText.warmup,
          PlaybackText.cooldown,
          PlaybackText.readyWarmup,
          PlaybackText.readyWorkout,
          PlaybackText.warmupTitle,
          PlaybackText.cooldownTitle,
          PlaybackText.setPrefix,
          PlaybackText.stationPrefix,
          PlaybackText.contextSeparator,
          PlaybackText.stationSeparator,
        ],
        [
          'REMAINING',
          'TRAINING',
          'WORK',
          'REST',
          'SWITCH',
          'MOVE STATION',
          'MOVE ZONE',
          'HYDRATE',
          'FINISH',
          'PREVIEW',
          'WARM UP',
          'COOL DOWN',
          'READY FOR\nWARM UP',
          'READY FOR\nWORKOUT',
          '\u70ed\u8eab',
          '\u51b7\u8eab',
          'SET ',
          '\u7ad9\u70b9 ',
          ' \u00b7 ',
          ' / ',
        ],
      );
      final uri = await Isolate.resolvePackageUri(
        Uri.parse('package:tv_playback/resources/playback_text.dart'),
      );
      final source = File.fromUri(uri!).readAsStringSync();
      final body = source
          .replaceAll(RegExp(r'///[^\n]*'), '')
          .replaceAll('abstract final class PlaybackText {', '')
          .replaceAll('}', '');
      final statements = body
          .split(';')
          .map((s) => s.trim())
          .where((s) => s.isNotEmpty);
      expect(statements.length, 20);
      for (final statement in statements) {
        expect(
          RegExp(
            r"^static const String [a-zA-Z]+ = '(?:[^'\\]|\\.)*'$",
            dotAll: true,
          ).hasMatch(statement),
          isTrue,
          reason: statement,
        );
      }
    },
  );
}
