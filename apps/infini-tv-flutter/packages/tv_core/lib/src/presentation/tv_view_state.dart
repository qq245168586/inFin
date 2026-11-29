import 'package:tv_contracts/tv_contracts.dart';

final class TvViewState {
  const TvViewState._(
    this.screenNumber,
    this.surface,
    this.playbackStatus,
    this.scheduleId,
    this.courseId,
    this.syncInProgress,
    this.syncFailed,
  );
  factory TvViewState.initial() => const TvViewState._(
    0,
    TvSurface.valueSelector,
    LocalPlaybackStatus.valueIdle,
    '',
    0,
    false,
    false,
  );
  final int screenNumber;
  final TvSurface surface;
  final LocalPlaybackStatus playbackStatus;
  final String scheduleId;
  final int courseId;
  final bool syncInProgress;
  final bool syncFailed;
  TvViewState withScreenNumber(int nextScreenNumber) => TvViewState._(
    nextScreenNumber,
    surface,
    playbackStatus,
    scheduleId,
    courseId,
    syncInProgress,
    syncFailed,
  );
  TvViewState withSurface(TvSurface nextSurface) => TvViewState._(
    screenNumber,
    nextSurface,
    playbackStatus,
    scheduleId,
    courseId,
    syncInProgress,
    syncFailed,
  );
  TvViewState withPlayback(
    LocalPlaybackStatus nextPlaybackStatus,
    String? nextScheduleId,
    int nextCourseId,
    TvSurface nextSurface,
  ) => TvViewState._(
    screenNumber,
    nextSurface,
    nextPlaybackStatus,
    nextScheduleId ?? '',
    nextCourseId,
    syncInProgress,
    syncFailed,
  );
  TvViewState withSync(bool nextSyncInProgress, bool nextSyncFailed) =>
      TvViewState._(
        screenNumber,
        surface,
        playbackStatus,
        scheduleId,
        courseId,
        nextSyncInProgress,
        nextSyncFailed,
      );
}
