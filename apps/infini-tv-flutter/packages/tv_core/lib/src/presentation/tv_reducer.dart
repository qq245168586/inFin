import 'package:tv_contracts/tv_contracts.dart';
import 'tv_intent.dart';
import 'tv_view_state.dart';

abstract final class TvReducer {
  /// Projects immutable display state only, never authoritative session state.
  /// Unknown/null intents preserve object identity and perform no side effects.
  static TvViewState reduce(TvViewState? state, TvIntent? intent) {
    final current = state ?? TvViewState.initial();
    if (intent is SelectScreen) {
      return current.withScreenNumber(intent.screenNumber);
    }
    if (intent is ShowSurface) {
      return current.withSurface(intent.surface);
    }
    if (intent is StartPlayback) {
      return current.withPlayback(
        intent.preview
            ? LocalPlaybackStatus.valuePreview
            : LocalPlaybackStatus.valueRunning,
        intent.scheduleId,
        intent.courseId,
        TvSurface.valuePlayback,
      );
    }
    if (intent is PausePlayback) {
      return current.withPlayback(
        LocalPlaybackStatus.valuePaused,
        current.scheduleId,
        current.courseId,
        TvSurface.valuePlayback,
      );
    }
    if (intent is ResumePlayback) {
      return current.withPlayback(
        LocalPlaybackStatus.valueRunning,
        current.scheduleId,
        current.courseId,
        TvSurface.valuePlayback,
      );
    }
    if (intent is FinishPlayback) {
      return current.withPlayback(
        LocalPlaybackStatus.valueFinished,
        '',
        0,
        TvSurface.valueFinish,
      );
    }
    if (intent is UpdateSyncState) {
      return current.withSync(intent.inProgress, intent.failed);
    }
    return current;
  }
}
