import 'package:test/test.dart';
import 'package:tv_contracts/tv_contracts.dart';
import 'package:tv_core/src/presentation/tv_intent.dart';
import 'package:tv_core/src/presentation/tv_reducer.dart';
import 'package:tv_core/src/presentation/tv_view_state.dart';

void main() {
  test(
    'G1_REDUCER_002_runtimeConstructedIntentsAndStateCopiesRemainImmutable',
    () {
      final initial = TvViewState.initial();
      var state = TvReducer.reduce(initial, SelectScreen(3));
      state = TvReducer.reduce(state, ShowSurface(TvSurface.valueSettings));
      state = TvReducer.reduce(state, UpdateSyncState(true, false));
      state = TvReducer.reduce(state, StartPlayback(null, 42, false));
      final started = state;
      state = TvReducer.reduce(state, PausePlayback());
      expect(started.playbackStatus.wireValue, 'RUNNING');
      state = TvReducer.reduce(state, ResumePlayback());
      state = TvReducer.reduce(state, FinishPlayback());
      expect(state.screenNumber, 3);
      expect(state.syncInProgress, isTrue);
      expect(state.syncFailed, isFalse);
      expect(state.scheduleId, '');
      expect(state.courseId, 0);
      expect(state.surface.wireValue, 'FINISH');
      expect(initial.screenNumber, 0);
      expect(initial.syncInProgress, isFalse);
      final copied = started
          .withPlayback(
            LocalPlaybackStatus.valuePaused,
            null,
            5,
            TvSurface.valuePlayback,
          )
          .withSync(false, true);
      expect(copied.scheduleId, '');
      expect(copied.courseId, 5);
      expect(copied.screenNumber, 3);
      expect(copied.syncInProgress, isFalse);
      expect(copied.syncFailed, isTrue);
      expect(started.syncFailed, isFalse);
    },
  );
}
