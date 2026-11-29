import 'dart:convert';
import 'package:test/test.dart';
import 'package:tv_core/tv_core.dart' hide PlaybackPolicy;
import 'package:tv_playback/tv_playback.dart';
import 'fixtures/course_input.dart';

void main() {
  const codec = CourseJsonCodec();
  final compiler = PlaybackCompiler();
  const evaluate = PlaybackEvaluator();
  test('PB-ROTATION: legacy parser normalizes the three supported modes', () {
    for (final entry
        in <Object?, String>{
          'region': 'REGION',
          ' lane ': 'LANE',
          'SNAKE': 'SNAKE',
          'unsupported': 'REGION',
          '': 'REGION',
          null: 'REGION',
        }.entries) {
      expect(
        codec
            .fromJson({
              'metadata': {'rotationType': entry.key},
            })
            .metadata!
            .rotationType,
        entry.value,
      );
    }
  });
  test(
    'PB-INFO-IDLE: waterfall idle uses the horizontal TRAINING fallback',
    () {
      final p = compiler.compile(
        codec.fromJson(waterfallInput()),
        physicalScreen: 2,
      );
      expect(evaluate.evaluate(p, elapsedMs: 18000).stage.label, 'TRAINING');
    },
  );
  test('PB-COERCION-STRING: JSON numeric strings narrow like Java double', () {
    final c = CourseJsonCodec().fromJson({
      'metadata': {
        'trainingPanel': {
          'setCount': '4294967297',
          'breakCount': '-4294967297',
        },
      },
    });
    expect(c.metadata!.setCount, 2147483647);
    expect(c.metadata!.breakCount, -2147483648);
  });

  test('PB-DTO-FACADE: native adapter accessors and nonconstant evaluator', () {
    final p = compiler.compile(
      codec.fromJson(courseInput(6)),
      physicalScreen: 1,
    );
    final s = PlaybackEvaluator().evaluate(p, elapsedMs: 17000).stage;
    expect(s.label, 'SWITCH');
    expect(s.cue, TransitionCue.valueSwitch);
    expect(s.rowLayouts, [2, 2, 2]);
    expect(s.countdownDurationMs, 2000);
    expect(s.view.tiles.length, 6);
  });

  test(
    'PB-ZERO-WARMUP: ready still exists for zero-duration item collection',
    () {
      final p = compiler.compile(
        codec.fromJson({
          'sections': {
            'warmup': {
              'items': [
                {'seconds': 0},
                {'seconds': -2},
              ],
            },
          },
        }),
        physicalScreen: 1,
      );
      expect(p.totalMs, 15000);
      expect(p.stages.first.phase, PlaybackPhase.readyWarmup);
      expect(p.stages.first.view.activeTileIndex, 1);
      expect(p.stages.last.phase, PlaybackPhase.finish);
    },
  );
  PlaybackPlan compile(Map<String, Object?> input, [int screen = 1]) =>
      compiler.compile(codec.fromJson(input), physicalScreen: screen);
  Map<String, Object?> simple({
    int cards = 2,
    int loops = 1,
    String flow = 'NORMAL',
    List<Object?>? sets,
    List<Object?>? rows,
    int stationRest = 2,
    String ending = '',
    Object? endingSeconds = 'missing',
  }) => {
    'metadata': {
      'defaultHydrateSeconds': 7,
      'readyDurations': {'workoutSeconds': 0},
    },
    'training': {
      'videoGroups': [
        {
          'id': 'g',
          'screenCount': 3,
          'screens': [
            {
              'screenIndex': 1,
              if (rows != null) 'rowLayouts': rows,
              'videoCards': [
                for (var i = 0; i < cards; i++)
                  {'actionId': 'a$i', 'stationNumber': i + 1},
              ],
            },
          ],
        },
      ],
      'pods': [
        {
          'name': 'Pod',
          'videoGroupId': 'g',
          'stationFlow': flow,
          'ending': ending,
          if (endingSeconds != 'missing') 'endingSeconds': endingSeconds,
          'screens': [
            {
              'screenIndex': 1,
              'loopCount': loops,
              'stationRestSeconds': stationRest,
              'setConfigs':
                  sets ??
                  [
                    {'workSeconds': 3},
                  ],
            },
          ],
        },
      ],
    },
  };

  test(
    'PB-EMPTY: no sections, pods, zero finish and canonical empty codec',
    () {
      final p = compile({});
      expect(p.totalMs, 0);
      expect(p.stages.single.phase, PlaybackPhase.finish);
      expect(p.preview.label, 'PREVIEW');
      expect(compile(codec.toJson(codec.fromJson({}))).toJson(), p.toJson());
      expect(compile({}, 2).preview.layout, PlaybackLayout.information);
      expect(
        compiler.compile(const CourseScript(), physicalScreen: 1).totalMs,
        0,
      );
      expect(() => codec.decode('[]'), throwsFormatException);
      expect(() => codec.decode('{'), throwsFormatException);
    },
  );
  test(
    'PB-DEFAULTS: absent ready uses contracts, present malformed/negative disables',
    () {
      final input = {
        'sections': {
          'warmup': {
            'items': [
              {'seconds': 1},
            ],
          },
          'cooldown': {
            'items': [
              {'seconds': 2},
            ],
          },
        },
        'training': {
          'pods': [{}],
        },
      };
      final p = compile(input);
      expect(p.totalMs, 43000); // 15+1+15+10+2
      expect(p.trainingStartMs, 31000);
      final altered = <String, Object?>{
        ...input,
        'metadata': {
          'readyDurations': {
            'warmupSeconds': -3,
            'workoutSeconds': null,
            'cooldownSeconds': 'bad',
          },
        },
      };
      expect(compile(altered).totalMs, 3000);
    },
  );
  test('PB-NORMAL: sets/rest/move and no final set-rest', () {
    final p = compile(
      simple(
        loops: 2,
        sets: [
          {'workSeconds': 3, 'restSeconds': 2},
          {'workSeconds': 4, 'restSeconds': 99},
        ],
      ),
    );
    expect(p.trainingTotalMs, 20000);
    expect(
      evaluate.evaluate(p, elapsedMs: 3000).stage.phase,
      PlaybackPhase.rest,
    );
    expect(evaluate.evaluate(p, elapsedMs: 3000).stage.view.completedDots, 1);
    expect(evaluate.evaluate(p, elapsedMs: 3000).stage.view.totalDots, 2);
    expect(
      evaluate.evaluate(p, elapsedMs: 9000).stage.phase,
      PlaybackPhase.moveStation,
    );
    expect(
      evaluate.evaluate(p, elapsedMs: 11000).stage.phase,
      PlaybackPhase.work,
    );
  });
  test('PB-ENDING: per-pod explicit zero, negative, missing, unknown', () {
    expect(compile(simple(ending: 'HYDRATE')).totalMs, 10000);
    expect(compile(simple(ending: 'HYDRATE', endingSeconds: 0)).totalMs, 3000);
    expect(compile(simple(ending: 'HYDRATE', endingSeconds: -4)).totalMs, 3000);
    expect(
      compile(simple(ending: 'HYDRATE', endingSeconds: '4.8')).totalMs,
      7000,
    );
    expect(compile(simple(ending: 'OTHER', endingSeconds: 50)).totalMs, 3000);
    final direct = codec.fromJson(simple(ending: 'HYDRATE'));
    expect(
      compiler
          .compile(
            CourseScript(videoGroups: direct.videoGroups, pods: direct.pods),
            physicalScreen: 1,
          )
          .trainingTotalMs,
      3000,
    );
  });
  test('PB-SWITCH-ODD: unpaired tail displayed but never selected', () {
    final p = compile(simple(cards: 3, loops: 3, flow: 'SWITCH'));
    expect(p.trainingTotalMs, 28000);
    expect(p.preview.tiles, hasLength(3));
    expect(
      p.stages
          .where((s) => s.phase == PlaybackPhase.work)
          .map((s) => s.view.activeTileIndex),
      [0, 1, 0, 1, 0, 1],
    );
    expect(compile(simple(cards: 1, flow: 'SWITCH')).trainingTotalMs, 0);
  });
  test(
    'PB-ZERO: empty configs still station rests, nonpositive loops clamp',
    () {
      expect(compile(simple(sets: [], loops: 2)).trainingTotalMs, 2000);
      expect(compile(simple(loops: 0)).trainingTotalMs, 3000);
      expect(compile(simple(loops: -2)).trainingTotalMs, 3000);
      expect(
        compile(
          simple(
            loops: 2,
            stationRest: -4,
            sets: [
              {'workSeconds': -4, 'restSeconds': -1},
              {'workSeconds': 0},
            ],
          ),
        ).trainingTotalMs,
        0,
      );
      final p = compile(simple(flow: 'SWITCH', sets: [], loops: 2));
      expect(p.trainingTotalMs, 6000);
      expect(p.stages.where((s) => s.phase == PlaybackPhase.work), isEmpty);
    },
  );
  test('PB-ROWS: rows 1 through 5, single/double/mixed and removed rows', () {
    for (var rows = 1; rows <= 5; rows++) {
      for (final columns in [1, 2]) {
        final p = compile(
          simple(cards: rows * columns, rows: List.filled(rows, columns)),
        );
        expect(p.preview.rowLayouts, List.filled(rows, columns));
        expect(p.preview.tiles.last.row, rows);
        expect(p.preview.tiles.last.column, columns);
      }
    }
    expect(
      compile(
        simple(cards: 5, rows: [1, 2, 1, 1]),
      ).preview.tiles.map((t) => [t.row, t.column]),
      [
        [1, 1],
        [2, 1],
        [2, 2],
        [3, 1],
        [4, 1],
      ],
    );
    expect(
      compile(simple(cards: 6, rows: [2, 2, 2, 2, 2])).preview.rowLayouts,
      [2, 2, 2],
    );
    expect(compile(simple(cards: 4, rows: [8])).preview.rowLayouts, [
      1,
      1,
      1,
      1,
    ]);
    expect(compile(simple(cards: 3)).preview.rowLayouts, [1, 1, 1]);
  });
  test('PB-EMPTY-SCREEN: fallback timeline but no action leakage', () {
    final input = simple(loops: 2, ending: 'HYDRATE');
    final p = compile(input, 3);
    expect(p.trainingTotalMs, 15000);
    expect(p.preview.tiles, isEmpty);
    final work = evaluate.evaluate(p, elapsedMs: 0).stage;
    expect(work.phase, PlaybackPhase.work);
    expect(work.fullScreen, isTrue);
    expect(work.tiles, isEmpty);
    expect(work.view.work, isFalse);
    // Legacy ending previews current effective progress screen when no next pod.
    expect(evaluate.evaluate(p, elapsedMs: 8000).stage.tiles, hasLength(2));
  });
  test(
    'PB-PREVIEW: portrait first-pod only; info searches later playable pod',
    () {
      final input = simple();
      final training = input['training'] as Map;
      (training['pods'] as List).insert(0, {
        'name': 'Missing',
        'videoGroupId': 'missing',
      });
      expect(compile(input).preview.tiles, isEmpty);
      expect(compile(input, 2).preview.label, 'WORK');
      expect(compile(input, 2).previewRemainingMs, 3000);
      final zero = compile(
        simple(
          sets: [
            {'workSeconds': 0},
          ],
          stationRest: 0,
        ),
        2,
      );
      expect(zero.preview.label, 'WORK');
      expect(zero.previewRemainingMs, 0);
    },
  );
  test(
    'PB-MISMATCH: global most-segments cutoff clips longer display countdown',
    () {
      final input = simple();
      final t = input['training'] as Map;
      final g = (t['videoGroups'] as List).first as Map;
      (g['screens'] as List).add({
        'screenIndex': 2,
        'videoCards': [
          {'actionId': 'long'},
        ],
      });
      final p = (t['pods'] as List).first as Map;
      (p['screens'] as List).add({
        'screenIndex': 2,
        'loopCount': 1,
        'setConfigs': [
          {'workSeconds': 20},
        ],
      });
      final result = compile(input, 3);
      expect(result.trainingTotalMs, 3000); // tie retains logical 1
      expect(result.stages.first.durationMs, 3000);
      expect(result.stages.first.countdownEndMs, 20000);
      expect(result.warnings, contains('screen-duration-mismatch:0:20:3'));
      expect(evaluate.evaluate(result, elapsedMs: 2999).remainingSeconds, 18);
      expect(
        evaluate.evaluate(result, elapsedMs: 3000).stage.phase,
        PlaybackPhase.finish,
      );
      // More work segments on logical 2 now wins even if display logical 1 ends early.
      ((p['screens'] as List).last as Map)['loopCount'] = 2;
      final short = compile(input);
      expect(short.trainingTotalMs, 40000);
      expect(
        evaluate.evaluate(short, elapsedMs: 3000).stage.phase,
        PlaybackPhase.idle,
      );
      expect(evaluate.evaluate(short, elapsedMs: 3000).remainingSeconds, 0);
    },
  );
  test(
    'PB-WATERFALL-CUTOFF: actual first-set evaluator can exceed duration',
    () {
      final input = waterfallInput();
      final p = (((input['training'] as Map)['pods'] as List).first as Map);
      ((p['screens'] as List).first as Map)['setConfigs'] = [
        {'workSeconds': 3},
        {'workSeconds': -20},
      ];
      expect(compile(input).trainingTotalMs, 18000);
      final missing = waterfallInput();
      (((((missing['training'] as Map)['pods'] as List).first as Map)['screens']
                      as List)
                  .first
              as Map)['setConfigs'] =
          [];
      expect(compile(missing).trainingTotalMs, 6000);
      expect(compile(missing).stages.first.phase, PlaybackPhase.rest);
    },
  );
  test('PB-PLAN-CODEC: repository/message dialect difference explicit', () {
    final raw = {
      'sections': [
        null,
        {
          'title': '  A ',
          'items': [
            'scalar',
            {'text': ' text '},
            {'text': '  '},
          ],
        },
        {'title': ' ', 'items': []},
        3,
      ],
    };
    final repo = codec.decodePlan(raw);
    expect(repo.sections!.length, 2);
    expect(repo.sections!.first.title, '  A ');
    expect(repo.sections!.first.items!.map((i) => i.text), ['text']);
    final message = codec.decodePlan(raw, message: true);
    expect(message.sections!.length, 1);
    expect(message.sections!.first.title, 'A');
    expect(message.sections!.first.items!.map((i) => i.text), [
      'scalar',
      'text',
    ]);
  });
  test(
    'PB-CODEC-TARGET: all aliases, objects, scalar/null, no numeric inference',
    () {
      final targets = [
        null,
        'null',
        ' 8 ',
        12,
        true,
        ['a'],
        {},
        {'text': 'first', 'label': 'later'},
        {'label': 'L'},
        {'display': 'D'},
        {'displayText': 'DT'},
        {'name': 'N'},
        {'value': 5, 'unit': ' reps '},
        {'value': 5},
        {'unit': 'reps'},
      ];
      final input = simple(cards: 0);
      final screen =
          ((((input['training'] as Map)['videoGroups'] as List).first
                          as Map)['screens']
                      as List)
                  .first
              as Map;
      screen['videoCards'] = [
        for (final t in targets) {'actionId': 'a', 'target': t},
      ];
      final cards =
          codec.fromJson(input).videoGroups!.first!.screens!.first!.videoCards!;
      expect(cards.map((c) => c!.target), [
        '',
        '',
        '8',
        '12',
        'true',
        '["a"]',
        '',
        'first',
        'L',
        'D',
        'DT',
        'N',
        '5reps',
        '5',
        '',
      ]);
    },
  );
  test(
    'PB-CODEC-COERCION: skipped malformed entries retain original index default',
    () {
      final c = codec.fromJson({
        'metadata': {
          'name': 7,
          'id': null,
          'description': {'x': 1},
          'trainingPanel': {
            'setCount': 4294967297,
            'workSeconds': '3.8',
            'restSeconds': false,
            'breakCount': 'NaN',
          },
        },
        'training': {
          'videoGroups': [
            null,
            {
              'screens': [
                null,
                {
                  'videoCards': [
                    null,
                    {'actionName': 'a'},
                  ],
                },
              ],
            },
          ],
          'pods': [
            null,
            {
              'screens': [
                null,
                {
                  'setConfigs': [
                    false,
                    {'workSeconds': 1e30},
                  ],
                },
              ],
            },
          ],
        },
      });
      expect(c.metadata!.name, '7');
      expect(c.metadata!.id, 'null');
      expect(c.metadata!.description, '{"x":1}');
      expect(c.metadata!.setCount, 1);
      expect(c.metadata!.workSeconds, 3);
      expect(c.metadata!.restSeconds, 0);
      expect(c.metadata!.breakCount, 0);
      expect(c.videoGroups!.single!.screens!.single!.screenIndex, 2);
      expect(c.pods!.single!.screens!.single!.screenIndex, 2);
      expect(
        c.pods!.single!.screens!.single!.setConfigs!.single!.workSeconds,
        2147483647,
      );
      expect(() => c.pods!.clear(), throwsUnsupportedError);
    },
  );
  test('PB-SECONDARY: source context includes deduplicated station labels', () {
    final p = compile(simple());
    expect(
      p.stages.first.view.secondaryText,
      'SET 1/1 \u00b7 POD \u00b7 \u7ad9\u70b9 1 / 2',
    );
  });
  test(
    'PB-DTO-REJECT: version/interval/screen/cue/tile tampering rejected',
    () {
      final p = compile(simple());
      Map<String, Object?> clone() =>
          (jsonDecode(jsonEncode(p.toJson())) as Map).cast<String, Object?>();
      for (final edit in <void Function(Map<String, Object?>)>[
        (j) => j['schemaVersion'] = 999,
        (j) => j['physicalScreen'] = 0,
        (j) => j['logicalScreen'] = 2,
        (j) => j['trainingStartMs'] = -1,
        (j) => j['totalMs'] = 999,
        (j) => j['stages'] = [],
        (j) => ((j['stages'] as List).first as Map)['durationMs'] = 0,
        (j) => ((j['stages'] as List).first as Map)['startMs'] = 1,
        (j) => ((j['stages'] as List).last as Map)['id'] = 'stage-0',
        (j) =>
            (((j['stages'] as List).first as Map)['view'] as Map)['cue'] =
                'bad',
        (j) =>
            (((j['preview'] as Map)['tiles'] as List).first as Map)['row'] = 0,
        (j) =>
            (((j['preview'] as Map)['tiles'] as List).first as Map)['column'] =
                3,
        (j) => j['informationOnly'] = true,
      ]) {
        final j = clone();
        edit(j);
        expect(() => PlaybackPlan.fromJson(j), throwsFormatException);
      }
      final j =
          clone()
            ..['physicalScreen'] = 2
            ..['informationOnly'] = true;
      expect(() => PlaybackPlan.fromJson(j), throwsFormatException);
    },
  );
  test('PB-POLICY: generated standard and invalid policy fail closed', () {
    expect(PlaybackPolicy.standard.planSchemaVersion, 1);
    for (final entry in [0, -1]) {
      expect(
        () => PlaybackPolicy(
          planSchemaVersion: 1,
          warmupReadySeconds: 0,
          workoutReadySeconds: 0,
          cooldownReadySeconds: 0,
          waterfallWindowSize: entry,
          transitionRetainedNumerator: 2,
          transitionRetainedDenominator: 3,
        ),
        throwsArgumentError,
      );
    }
  });
}
