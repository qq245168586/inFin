// Independent synthetic course, no production/compiler imports.
Map<String, Object?> courseInput(int cardCount) => {
  'metadata': {
    'id': 'synthetic-course',
    'name': 'Fixture',
    'version': 'v1',
    'defaultHydrateSeconds': 9,
    'readyDurations': {
      'warmupSeconds': 2,
      'workoutSeconds': 3,
      'cooldownSeconds': 2,
    },
  },
  'sections': {
    'warmup': {
      'items': [
        {'actionId': 'warm1', 'mediaUrl': 'media:warm1', 'seconds': 3},
        {'actionId': 'warm2', 'mediaUrl': 'media:warm2', 'seconds': 4},
      ],
    },
    'cooldown': {
      'items': [
        {'actionId': 'cool', 'mediaUrl': 'media:cool', 'seconds': 5},
      ],
    },
  },
  'training': {
    'videoGroups': [
      {
        'id': 'group',
        'screenCount': 3,
        'screens': [
          for (var screen = 1; screen <= 3; screen++)
            {
              'screenIndex': screen,
              'rowLayouts': [for (var i = 0; i < cardCount ~/ 2; i++) 2],
              'videoCards': [
                for (var i = 0; i < cardCount; i++)
                  {
                    'actionId': 's$screen-a$i',
                    'actionName': 'Action $i',
                    'mediaUrl': 'media:s$screen-a$i',
                    'stationNumber': '${i + 1}',
                    'target': {'value': i + 1, 'unit': 'reps'},
                  },
              ],
            },
        ],
      },
    ],
    'pods': [
      {
        'name': 'Switch',
        'videoGroupId': 'group',
        'stationFlow': 'SWITCH',
        'ending': 'MOVE_ZONE',
        'endingSeconds': 4,
        'screens': [
          for (var s = 1; s <= 3; s++)
            {
              'screenIndex': s,
              'loopCount': 6,
              'stationRestSeconds': 2,
              'setConfigs': [
                {'workSeconds': 5, 'restSeconds': 3},
                {'workSeconds': 7, 'restSeconds': 999},
              ],
            },
        ],
      },
      {
        'name': 'Station',
        'videoGroupId': 'group',
        'ending': 'HYDRATE',
        'screens': [
          for (var s = 1; s <= 3; s++)
            {
              'screenIndex': s,
              'loopCount': 1,
              'setConfigs': [
                {'workSeconds': 11, 'restSeconds': 999},
              ],
            },
        ],
      },
      {
        'name': 'Switch again',
        'videoGroupId': 'group',
        'stationFlow': 'SWITCH',
        'ending': 'HYDRATE',
        'endingSeconds': 0,
        'screens': [
          for (var s = 1; s <= 3; s++)
            {
              'screenIndex': s,
              'loopCount': 3,
              'stationRestSeconds': 1,
              'setConfigs': [
                {'workSeconds': 4, 'restSeconds': 999},
              ],
            },
        ],
      },
    ],
  },
  'plan': {
    'sections': [
      {
        'title': 'One',
        'items': [
          {'text': ' Item one '},
        ],
      },
      {
        'title': 'Two',
        'items': [
          {'text': 'Item two'},
        ],
      },
      {
        'title': 'Three',
        'items': [
          {'text': 'Item three'},
        ],
      },
    ],
  },
};

Map<String, Object?> waterfallInput() => {
  'metadata': {
    'readyDurations': {'workoutSeconds': 0},
  },
  'training': {
    'videoGroups': [
      {
        'id': 'w',
        'screenCount': 1,
        'screens': [
          {
            'videoCards': [
              for (var i = 0; i < 4; i++)
                {'actionId': 'a$i', 'mediaUrl': 'media:$i'},
            ],
          },
        ],
      },
    ],
    'pods': [
      {
        'name': 'Waterfall',
        'videoGroupId': 'w',
        'screens': [
          {
            'loopCount': 1,
            'stationRestSeconds': 2,
            'setConfigs': [
              {'workSeconds': 3, 'restSeconds': 1},
              {'workSeconds': 5},
            ],
          },
        ],
      },
    ],
  },
};
