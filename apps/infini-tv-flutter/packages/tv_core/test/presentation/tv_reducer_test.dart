import 'package:test/test.dart';
import 'package:tv_contracts/tv_contracts.dart';
import 'package:tv_core/src/presentation/tv_intent.dart';
import 'package:tv_core/src/presentation/tv_reducer.dart';
import 'package:tv_core/src/presentation/tv_view_state.dart';

class UnknownIntent implements TvIntent {}

void main() {
  test(
    'LEG-REDUCER-001 reduce_unknownIntentKeepsNoActionScreenStateUnchanged',
    () {
      final state = TvViewState.initial();
      final reduced = TvReducer.reduce(state, UnknownIntent());
      expect(reduced, same(state));
      expect(reduced.surface.wireValue, 'SELECTOR');
      expect(reduced.playbackStatus.wireValue, 'IDLE');
      expect(reduced.syncInProgress, isFalse);
      expect(reduced.syncFailed, isFalse);
    },
  );
  test(
    'LEG-REDUCER-002 reduce_startPreviewMovesToPlaybackWithoutLosingScreenNumber',
    () {
      final state = TvReducer.reduce(
        TvViewState.initial(),
        const SelectScreen(3),
      );
      final reduced = TvReducer.reduce(
        state,
        const StartPlayback('schedule-1', 42, true),
      );
      expect(reduced.screenNumber, 3);
      expect(reduced.surface.wireValue, 'PLAYBACK');
      expect(reduced.playbackStatus.wireValue, 'PREVIEW');
      expect(reduced.scheduleId, 'schedule-1');
      expect(reduced.courseId, 42);
    },
  );
  test(
    'LEG-REDUCER-003 reduce_finishPlaybackClearsActiveCourseAndShowsFinishSurface',
    () {
      final running = TvReducer.reduce(
        TvViewState.initial(),
        const StartPlayback('schedule-1', 42, false),
      );
      final reduced = TvReducer.reduce(running, const FinishPlayback());
      expect(reduced.surface.wireValue, 'FINISH');
      expect(reduced.playbackStatus.wireValue, 'FINISHED');
      expect(reduced.scheduleId, '');
      expect(reduced.courseId, 0);
    },
  );
  test('G1_REDUCER_001_nullInitialAndEveryIntentPreserveUnrelatedFields', () {
    var state = TvReducer.reduce(null, null);
    expect(state.playbackStatus.wireValue, 'IDLE');
    state = TvReducer.reduce(state, const SelectScreen(5));
    state = TvReducer.reduce(state, const ShowSurface(TvSurface.valueSettings));
    expect(state.surface.wireValue, 'SETTINGS');
    state = TvReducer.reduce(state, const UpdateSyncState(true, true));
    state = TvReducer.reduce(state, const StartPlayback(null, 8, false));
    expect(state.scheduleId, '');
    expect(state.playbackStatus.wireValue, 'RUNNING');
    state = TvReducer.reduce(state, const PausePlayback());
    expect(state.playbackStatus.wireValue, 'PAUSED');
    state = TvReducer.reduce(state, const ResumePlayback());
    expect(state.playbackStatus.wireValue, 'RUNNING');
    expect(state.surface.wireValue, 'PLAYBACK');
    expect(state.screenNumber, 5);
    expect(state.courseId, 8);
    expect(state.syncInProgress, isTrue);
    expect(state.syncFailed, isTrue);
    expect(TvReducer.reduce(state, null), same(state));
  });
}
