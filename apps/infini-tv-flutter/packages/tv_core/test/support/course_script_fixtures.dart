import 'package:tv_core/src/course/model/course_script.dart';

/// Independent literal inputs from the Java fixtures; no generated constants.
abstract final class CourseScriptFixtures {
  static VideoCard card(String id, String name, String stationNumber) =>
      VideoCard(
        actionId: id,
        actionName: name,
        mediaUrl: 'https://cdn.example.test/$id.mp4',
        stationNumber: stationNumber,
        target: '',
      );
  static VideoCard blankCard() => VideoCard(
    actionId: '',
    actionName: ' ',
    mediaUrl: '',
    stationNumber: '',
    target: '',
  );
  static Metadata _metadata(int hydrate) => Metadata(
    id: 'fixture',
    name: 'Fixture Course',
    version: '1',
    creator: 'test',
    defaultHydrateSeconds: hydrate,
    readyWarmupSeconds: 3,
    readyWorkoutSeconds: 4,
    readyCooldownSeconds: 5,
    setCount: 2,
    breakCount: 1,
    workSeconds: 20,
    restSeconds: 10,
    description: 'fixture',
    topic: 'unit',
    rotationType: 'REGION',
  );

  static CourseScript singleScreenHydrateCourse([int podEndingSeconds = 8]) =>
      CourseScript(
        metadata: _metadata(8),
        warmup: const WaterfallSection(
          title: 'Warmup',
          items: [
            WaterfallItem(
              actionId: 'warm',
              actionName: 'Warm Up',
              mediaUrl: '',
              seconds: 10,
              cue: 'WARM',
            ),
          ],
        ),
        cooldown: const WaterfallSection(
          title: 'Cooldown',
          items: [
            WaterfallItem(
              actionId: 'cool',
              actionName: 'Cool Down',
              mediaUrl: '',
              seconds: 5,
              cue: 'COOL',
            ),
          ],
        ),
        videoGroups: [
          VideoGroup(
            id: 'group-single',
            name: 'Single Screen',
            screenCount: 1,
            screens: [
              VideoGroupScreen(
                screenIndex: 1,
                stationLabel: 'A',
                videoCards: [
                  card('burpee', 'Burpee', '1'),
                  card('row', 'Row', '2'),
                ],
              ),
            ],
          ),
        ],
        pods: [
          Pod(
            name: 'Pod A',
            videoGroupId: 'group-single',
            ending: 'HYDRATE',
            endingSeconds: podEndingSeconds,
            stationFlow: 'REGION',
            screens: const [
              PodScreen(
                screenIndex: 1,
                loopCount: 2,
                stationRestSeconds: 7,
                setConfigs: [
                  PodSetConfig(workSeconds: 20, restSeconds: 10),
                  PodSetConfig(workSeconds: 15),
                ],
              ),
            ],
          ),
        ],
        plan: const Plan(),
      );

  static CourseScript switchPairCourse() =>
      _switchPair(const [PodSetConfig(workSeconds: 30, restSeconds: 5)]);
  static CourseScript switchPairMultiSetCourse() => _switchPair(const [
    PodSetConfig(workSeconds: 30, restSeconds: 5),
    PodSetConfig(workSeconds: 30),
  ]);
  static CourseScript _switchPair(List<PodSetConfig> sets) => CourseScript(
    metadata: _metadata(0),
    warmup: const WaterfallSection(title: 'Warmup'),
    cooldown: const WaterfallSection(title: 'Cooldown'),
    videoGroups: [
      VideoGroup(
        id: 'group-switch',
        name: 'Switch Pair',
        screenCount: 2,
        screens: [
          VideoGroupScreen(
            screenIndex: 1,
            stationLabel: 'Pair',
            rowLayouts: const [2],
            videoCards: [
              card('ski', 'Ski Erg', 'A'),
              card('sled', 'Sled Push', 'B'),
            ],
          ),
        ],
      ),
    ],
    pods: [
      Pod(
        name: 'Switch Pod',
        videoGroupId: 'group-switch',
        ending: 'FINISH',
        stationFlow: 'SWITCH',
        screens: [
          PodScreen(
            screenIndex: 1,
            loopCount: 1,
            stationRestSeconds: 4,
            setConfigs: sets,
          ),
        ],
      ),
    ],
    plan: const Plan(),
  );

  static CourseScript switchRotationCourse() => CourseScript(
    metadata: _metadata(0),
    warmup: const WaterfallSection(title: 'Warmup'),
    cooldown: const WaterfallSection(title: 'Cooldown'),
    videoGroups: [
      VideoGroup(
        id: 'group-switch-rotation',
        name: 'Switch Rotation',
        screenCount: 2,
        screens: [
          VideoGroupScreen(
            screenIndex: 1,
            stationLabel: 'Pairs',
            rowLayouts: const [2, 2],
            videoCards: [
              card('ski', 'Ski Erg', 'A1'),
              card('sled', 'Sled Push', 'B1'),
              card('row', 'Row', 'A2'),
              card('burpee', 'Burpee', 'B2'),
            ],
          ),
        ],
      ),
    ],
    pods: const [
      Pod(
        name: 'Switch Rotation Pod',
        videoGroupId: 'group-switch-rotation',
        ending: 'FINISH',
        stationFlow: 'SWITCH',
        screens: [
          PodScreen(
            screenIndex: 1,
            loopCount: 4,
            stationRestSeconds: 4,
            setConfigs: [PodSetConfig(workSeconds: 30)],
          ),
        ],
      ),
    ],
    plan: const Plan(),
  );
}
