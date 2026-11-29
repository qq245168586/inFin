import 'package:flutter_test/flutter_test.dart';
import 'package:infini_tv_flutter/application/native_plan_mapper.dart';
import 'package:tv_playback/tv_playback.dart' as business;
import 'package:infini_tv_flutter/platform/generated/playback.g.dart' as native;

business.PlaybackPlan fixture({bool info = false}) {
  final view = business.PlaybackView(
    layout:
        info
            ? business.PlaybackLayout.information
            : business.PlaybackLayout.grid,
    label: 'WORK',
    tiles:
        info
            ? []
            : [
              const business.PlaybackTile(
                actionId: 'a',
                actionName: 'Move',
                mediaIdentity: 'https://test.invalid/a.mp4',
                stationLabel: '1A',
                reps: '8',
                row: 1,
                column: 1,
                sourceIndex: 0,
              ),
            ],
    rowLayouts: info ? [] : [1],
    work: true,
  );
  return business.PlaybackPlan(
    schemaVersion: 1,
    physicalScreen: info ? 2 : 1,
    logicalScreen: 1,
    informationOnly: info,
    courseId: 'C1',
    courseName: 'Test',
    courseVersion: 'v1',
    totalMs: 10000,
    trainingStartMs: 0,
    trainingTotalMs: 10000,
    stages: [
      business.PlaybackStage(
        id: 'work',
        startMs: 0,
        durationMs: 10000,
        countdownEndMs: 10000,
        phase: business.PlaybackPhase.work,
        view: view,
      ),
      business.PlaybackStage(
        id: 'end',
        startMs: 10000,
        durationMs: 0,
        countdownEndMs: 10000,
        phase: business.PlaybackPhase.finish,
        view: business.PlaybackView(
          layout: business.PlaybackLayout.message,
          label: 'CONGRATULATION',
        ),
      ),
    ],
    preview: view,
    previewRemainingMs: 10000,
    coursePlan: [],
  );
}

final audioAssets = native.NativePlaybackAssets(
  warmCuePath: '/private/app/warm.mp3',
  coolCuePath: '/private/app/cool.mp3',
  dingCuePath: '/private/app/ding.mp3',
  endCuePath: '/private/app/end.mp3',
);

business.PlaybackPlan audioFixture(
  List<business.PlaybackPhase> phases, {
  List<int>? sourceIndices,
  bool info = false,
}) {
  final total = phases.length * 1000;
  return business.PlaybackPlan(
    schemaVersion: 1,
    physicalScreen: info ? 2 : 1,
    logicalScreen: 1,
    informationOnly: info,
    courseId: 'audio-course',
    courseName: 'Audio characterization',
    courseVersion: '1',
    totalMs: total,
    trainingStartMs: 0,
    trainingTotalMs: total,
    stages: [
      for (var i = 0; i < phases.length; i++)
        business.PlaybackStage(
          id: 'audio-$i',
          startMs: i * 1000,
          durationMs: 1000,
          countdownEndMs: (i + 1) * 1000,
          phase: phases[i],
          view: business.PlaybackView(
            layout:
                info
                    ? business.PlaybackLayout.information
                    : business.PlaybackLayout.grid,
            label: phases[i].name,
            activeTileIndex: sourceIndices?[i] ?? i,
          ),
        ),
      business.PlaybackStage(
        id: 'audio-finish',
        startMs: total,
        durationMs: 0,
        countdownEndMs: total,
        phase: business.PlaybackPhase.finish,
        view: business.PlaybackView(
          layout: business.PlaybackLayout.message,
          label: 'FINISH',
        ),
      ),
    ],
    preview: business.PlaybackView(
      layout: business.PlaybackLayout.grid,
      label: 'PREVIEW',
    ),
    previewRemainingMs: 1000,
    coursePlan: [],
  );
}

native.PlaybackPlan mapAudio(
  business.PlaybackPlan source, {
  int elapsedMs = 0,
  bool preview = false,
  bool playing = true,
  native.NativePlaybackAssets? assets,
}) => nativePlan(
  source,
  sessionId: 'audio-session',
  revision: 1,
  elapsedMs: elapsedMs,
  playing: playing,
  preview: preview,
  showTrainingTime: false,
  localMedia: {},
  audioAssets: assets ?? audioAssets,
);

void main() {
  test(
    'APP-BRIDGE-06 invalid or absent logo is null on every preview/running stage',
    () {
      for (final path in <String?>[
        null,
        '',
        'https://test.invalid/logo.png',
        'logo.png',
        'file:///private/app/logo.png',
        '//server/logo.png',
        '/private/../logo.png',
        '/private/..',
        '/private/./logo.png',
        '/private/logo\u0000.png',
        '/private/',
      ]) {
        for (final preview in [false, true]) {
          final mapped = nativePlan(
            fixture(),
            sessionId: 'logo',
            revision: 1,
            elapsedMs: 0,
            playing: true,
            preview: preview,
            showTrainingTime: false,
            localMedia: {},
            logoLocalPath: path,
          );
          expect(
            mapped.stages.every((s) => s.logoLocalPath == null),
            isTrue,
            reason: 'preview=$preview path=$path',
          );
        }
      }
    },
  );
  test(
    'APP-BRIDGE-07 media and audio use the same local-path syntax boundary',
    () {
      for (final path in [
        '',
        'https://test.invalid/a.mp4',
        'a.mp4',
        '//server/a.mp4',
        '/private/..',
        '/private/./a.mp4',
        '/private/a\u0000.mp4',
        '/private/',
      ]) {
        final mapped = nativePlan(
          fixture(),
          sessionId: 'media',
          revision: 1,
          elapsedMs: 0,
          playing: true,
          preview: false,
          showTrainingTime: false,
          localMedia: {'https://test.invalid/a.mp4': path},
        );
        expect(
          mapped.stages.first.tiles.single.localPath,
          isNull,
          reason: path,
        );
        final assets = native.NativePlaybackAssets(
          warmCuePath: path,
          coolCuePath: path,
          dingCuePath: path,
          endCuePath: path,
        );
        final audio = mapAudio(
          audioFixture([
            business.PlaybackPhase.readyWorkout,
            business.PlaybackPhase.work,
          ]),
          assets: assets,
        );
        expect(
          audio.stages.every((s) => s.audioLocalPath == null),
          isTrue,
          reason: path,
        );
      }
    },
  );
  test(
    'APP-BRIDGE-AUDIO-09 compiled SWITCH head/tail boundaries have exact audio events',
    () {
      final course = const business.CourseJsonCodec().fromJson({
        'metadata': {
          'readyDurations': {
            'warmupSeconds': 1,
            'workoutSeconds': 1,
            'cooldownSeconds': 1,
          },
        },
        'sections': {
          'warmup': {
            'items': [
              {'seconds': 2},
              {'seconds': 3},
            ],
          },
          'cooldown': {
            'items': [
              {'seconds': 2},
              {'seconds': 2},
            ],
          },
        },
        'training': {
          'videoGroups': [
            {
              'id': 'g',
              'screenCount': 3,
              'screens': [
                {
                  'screenIndex': 1,
                  'videoCards': [
                    {'actionId': 'A'},
                    {'actionId': 'B'},
                  ],
                },
              ],
            },
          ],
          'pods': [
            {
              'videoGroupId': 'g',
              'stationFlow': 'SWITCH',
              'ending': 'HYDRATE',
              'endingSeconds': 3,
              'screens': [
                {
                  'screenIndex': 1,
                  'loopCount': 1,
                  'stationRestSeconds': 3,
                  'setConfigs': [
                    {'workSeconds': 2, 'restSeconds': 3},
                    {'workSeconds': 1, 'restSeconds': 100},
                  ],
                },
              ],
            },
          ],
        },
      });
      final source = business.PlaybackCompiler().compile(
        course,
        physicalScreen: 1,
      );
      expect(source.totalMs, 30000);
      final mapped = mapAudio(source);
      expect(
        {
          for (final s in mapped.stages)
            if (s.audioLocalPath != null) s.startMs: s.audioLocalPath,
        },
        {
          1000: '/private/app/warm.mp3',
          3000: '/private/app/warm.mp3',
          7000: '/private/app/ding.mp3',
          9000: '/private/app/ding.mp3',
          12000: '/private/app/ding.mp3',
          14000: '/private/app/ding.mp3',
          17000: '/private/app/ding.mp3',
          18000: '/private/app/ding.mp3',
          21000: '/private/app/ding.mp3',
          28000: '/private/app/cool.mp3',
        },
      );
      expect(
        mapped.stages
            .where(
              (s) => [
                10000,
                15000,
                19000,
                23000,
                25000,
                30000,
              ].contains(s.startMs),
            )
            .every((s) => s.audioLocalPath == null),
        isTrue,
      );
      final joined = mapAudio(source, elapsedMs: 9500);
      expect(
        joined.stages
            .where((s) => s.startMs <= 10000)
            .every((s) => s.audioLocalPath == null),
        isTrue,
      );
      expect(
        joined.stages.firstWhere((s) => s.startMs == 12000).audioLocalPath,
        '/private/app/ding.mp3',
      );
    },
  );
  test(
    'APP-BRIDGE-AUDIO-01 warm ready is silent; warm start and changed source index cue',
    () {
      final plan = audioFixture(
        [
          business.PlaybackPhase.readyWarmup,
          business.PlaybackPhase.warmup,
          business.PlaybackPhase.warmup,
          business.PlaybackPhase.warmup,
        ],
        sourceIndices: [0, 0, 0, 3],
      );
      expect(mapAudio(plan).stages.map((s) => s.audioLocalPath), [
        null,
        '/private/app/warm.mp3',
        null,
        '/private/app/warm.mp3',
        null,
      ]);
    },
  );
  test(
    'APP-BRIDGE-AUDIO-02 no-ready first warmup and first cooldown are silent; end is unused',
    () {
      final plan = audioFixture(
        [
          business.PlaybackPhase.warmup,
          business.PlaybackPhase.warmup,
          business.PlaybackPhase.readyCooldown,
          business.PlaybackPhase.cooldown,
          business.PlaybackPhase.cooldown,
          business.PlaybackPhase.cooldown,
        ],
        sourceIndices: [0, 1, -1, 0, 0, 2],
      );
      expect(mapAudio(plan).stages.map((s) => s.audioLocalPath), [
        null,
        '/private/app/warm.mp3',
        null,
        null,
        null,
        '/private/app/cool.mp3',
        null,
      ]);
    },
  );
  test(
    'APP-BRIDGE-AUDIO-03 SWITCH and MOVE ZONE share move cue phase; tails do not repeat',
    () {
      final plan = audioFixture([
        business.PlaybackPhase.readyWorkout,
        business.PlaybackPhase.work,
        business.PlaybackPhase.switchStation,
        business.PlaybackPhase.switchStation,
        business.PlaybackPhase.work,
        business.PlaybackPhase.rest,
        business.PlaybackPhase.rest,
        business.PlaybackPhase.moveStation,
        business.PlaybackPhase.moveZone,
        business.PlaybackPhase.work,
        business.PlaybackPhase.hydrate,
        business.PlaybackPhase.work,
        business.PlaybackPhase.idle,
        business.PlaybackPhase.work,
      ]);
      expect(mapAudio(plan).stages.map((s) => s.audioLocalPath), [
        null,
        '/private/app/ding.mp3',
        '/private/app/ding.mp3',
        null,
        '/private/app/ding.mp3',
        '/private/app/ding.mp3',
        null,
        '/private/app/ding.mp3',
        null,
        '/private/app/ding.mp3',
        null,
        null,
        null,
        null,
        null,
      ]);
    },
  );
  test(
    'APP-BRIDGE-AUDIO-04 exact training transition allowlist, not every phase change',
    () {
      final phases = [
        business.PlaybackPhase.readyWorkout,
        business.PlaybackPhase.work,
        business.PlaybackPhase.rest,
        business.PlaybackPhase.moveStation,
        business.PlaybackPhase.switchStation,
        business.PlaybackPhase.moveZone,
        business.PlaybackPhase.hydrate,
        business.PlaybackPhase.idle,
      ];
      final allowed = <(business.PlaybackPhase, business.PlaybackPhase)>{
        (business.PlaybackPhase.readyWorkout, business.PlaybackPhase.work),
        (business.PlaybackPhase.rest, business.PlaybackPhase.work),
        (business.PlaybackPhase.moveStation, business.PlaybackPhase.work),
        (business.PlaybackPhase.switchStation, business.PlaybackPhase.work),
        (business.PlaybackPhase.moveZone, business.PlaybackPhase.work),
        (business.PlaybackPhase.work, business.PlaybackPhase.rest),
        (business.PlaybackPhase.work, business.PlaybackPhase.moveStation),
        (business.PlaybackPhase.work, business.PlaybackPhase.switchStation),
        (business.PlaybackPhase.work, business.PlaybackPhase.moveZone),
        (business.PlaybackPhase.rest, business.PlaybackPhase.moveStation),
        (business.PlaybackPhase.rest, business.PlaybackPhase.switchStation),
        (business.PlaybackPhase.rest, business.PlaybackPhase.moveZone),
      };
      for (final from in phases) {
        for (final to in phases) {
          final mapped = mapAudio(audioFixture([from, to]));
          expect(mapped.stages.first.audioLocalPath, isNull);
          expect(
            mapped.stages[1].audioLocalPath,
            allowed.contains((from, to)) ? '/private/app/ding.mp3' : null,
            reason: '$from -> $to',
          );
        }
      }
    },
  );
  test(
    'APP-BRIDGE-AUDIO-05 seek suppresses past cues but retains boundary and future cues',
    () {
      final plan = audioFixture([
        business.PlaybackPhase.readyWorkout,
        business.PlaybackPhase.work,
        business.PlaybackPhase.rest,
        business.PlaybackPhase.work,
      ]);
      expect(
        mapAudio(plan, elapsedMs: 1001).stages.map((s) => s.audioLocalPath),
        [null, null, '/private/app/ding.mp3', '/private/app/ding.mp3', null],
      );
      expect(
        mapAudio(plan, elapsedMs: 1000).stages[1].audioLocalPath,
        '/private/app/ding.mp3',
      );
      expect(
        mapAudio(
          plan,
          elapsedMs: 99999,
        ).stages.every((s) => s.audioLocalPath == null),
        isTrue,
      );
    },
  );
  test(
    'APP-BRIDGE-AUDIO-06 preview is silent; paused plan retains future declarations',
    () {
      final source = audioFixture([
        business.PlaybackPhase.readyWorkout,
        business.PlaybackPhase.work,
      ]);
      expect(
        mapAudio(source, preview: true).stages.single.audioLocalPath,
        isNull,
      );
      final paused = mapAudio(source, playing: false);
      expect(paused.playing, isFalse);
      expect(paused.stages[1].audioLocalPath, '/private/app/ding.mp3');
      final absent = nativePlan(
        source,
        sessionId: 's',
        revision: 1,
        elapsedMs: 0,
        playing: true,
        preview: false,
        showTrainingTime: false,
        localMedia: {},
      );
      expect(absent.stages.every((s) => s.audioLocalPath == null), isTrue);
    },
  );
  test(
    'APP-BRIDGE-AUDIO-07 information screens use the same audio source rules',
    () {
      final source = audioFixture([
        business.PlaybackPhase.readyWarmup,
        business.PlaybackPhase.warmup,
        business.PlaybackPhase.readyWorkout,
        business.PlaybackPhase.work,
      ], info: true);
      expect(mapAudio(source).stages.map((s) => s.audioLocalPath), [
        null,
        '/private/app/warm.mp3',
        null,
        '/private/app/ding.mp3',
        null,
      ]);
    },
  );
  test(
    'APP-BRIDGE-AUDIO-08 blank, remote, relative and traversal audio paths fail closed',
    () {
      for (final path in [
        '',
        'https://test.invalid/cue.mp3',
        'cue.mp3',
        '/private/../cue.mp3',
        '/private/..',
      ]) {
        final assets = native.NativePlaybackAssets(
          warmCuePath: path,
          coolCuePath: path,
          dingCuePath: path,
          endCuePath: path,
        );
        final source = audioFixture([
          business.PlaybackPhase.readyWarmup,
          business.PlaybackPhase.warmup,
          business.PlaybackPhase.cooldown,
          business.PlaybackPhase.cooldown,
          business.PlaybackPhase.readyWorkout,
          business.PlaybackPhase.work,
        ]);
        expect(
          mapAudio(
            source,
            assets: assets,
          ).stages.every((s) => s.audioLocalPath == null),
          isTrue,
        );
      }
    },
  );
  test(
    'APP-BRIDGE-05 long training preview has zero training total; running totals are preserved',
    () {
      final source = audioFixture([
        business.PlaybackPhase.work,
        business.PlaybackPhase.rest,
        business.PlaybackPhase.work,
      ]);
      final preview = mapAudio(source, preview: true);
      expect(preview.totalMs, 1000);
      expect(preview.trainingTotalMs, 0);
      expect(preview.stages.single.trainingElapsedAtStartMs, 0);
      expect(preview.stages.single.trainingAdvances, isFalse);
      final running = mapAudio(source);
      expect(running.trainingTotalMs, 3000);
      expect(running.totalMs, 33000);
    },
  );
  test(
    'APP-BRIDGE-04 course logo is passed as a private local rendering input',
    () {
      final mapped = nativePlan(
        fixture(),
        sessionId: 'S1',
        revision: 1,
        elapsedMs: 0,
        playing: true,
        preview: false,
        showTrainingTime: false,
        localMedia: {},
        logoLocalPath: '/private/app/logo.png',
      );
      expect(mapped.stages.last.logoLocalPath, '/private/app/logo.png');
    },
  );
  test(
    'APP-BRIDGE-01 only resolved local media is sent across native bridge',
    () {
      final mapped = nativePlan(
        fixture(),
        sessionId: 'S1',
        revision: 2,
        elapsedMs: 1200,
        playing: true,
        preview: false,
        showTrainingTime: false,
        localMedia: {'https://test.invalid/a.mp4': '/private/app/media/a.mp4'},
      );
      expect(
        mapped.stages.first.tiles.single.localPath,
        '/private/app/media/a.mp4',
      );
      expect(mapped.stages.first.tiles.single.row, 0);
      expect(mapped.totalMs, 40000);
      expect(mapped.trainingTotalMs, 10000);
      expect(mapped.stages.last.phase, native.PlaybackPhase.finish);
    },
  );
  test(
    'APP-BRIDGE-02 cache misses and remote resolutions never reach VideoView',
    () {
      for (final media in <Map<String, String>>[
        {},
        {'https://test.invalid/a.mp4': 'https://test.invalid/a.mp4'},
      ]) {
        final plan = nativePlan(
          fixture(),
          sessionId: 'S',
          revision: 1,
          elapsedMs: 0,
          playing: false,
          preview: true,
          showTrainingTime: false,
          localMedia: media,
        );
        expect(plan.stages.single.tiles.single.localPath, isNull);
        expect(plan.stages.single.phase, native.PlaybackPhase.preview);
        expect(plan.playing, isFalse);
      }
    },
  );
  test(
    'APP-BRIDGE-03 information screen has no media even with cached files',
    () {
      final mapped = nativePlan(
        fixture(info: true),
        sessionId: 'S',
        revision: 1,
        elapsedMs: 0,
        playing: true,
        preview: false,
        showTrainingTime: true,
        localMedia: {},
      );
      expect(mapped.horizontal, isTrue);
      expect(mapped.stages.every((stage) => stage.tiles.isEmpty), isTrue);
      expect(mapped.showTrainingTime, isTrue);
    },
  );
}
