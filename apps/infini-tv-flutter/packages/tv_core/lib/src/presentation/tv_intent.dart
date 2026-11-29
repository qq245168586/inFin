import 'package:tv_contracts/tv_contracts.dart';

abstract interface class TvIntent {}

final class SelectScreen implements TvIntent {
  const SelectScreen(this.screenNumber);
  final int screenNumber;
}

final class ShowSurface implements TvIntent {
  const ShowSurface(this.surface);
  final TvSurface surface;
}

final class StartPlayback implements TvIntent {
  const StartPlayback(String? scheduleId, this.courseId, this.preview)
    : scheduleId = scheduleId ?? '';
  final String scheduleId;
  final int courseId;
  final bool preview;
}

final class PausePlayback implements TvIntent {
  const PausePlayback();
}

final class ResumePlayback implements TvIntent {
  const ResumePlayback();
}

final class FinishPlayback implements TvIntent {
  const FinishPlayback();
}

final class UpdateSyncState implements TvIntent {
  const UpdateSyncState(this.inProgress, this.failed);
  final bool inProgress;
  final bool failed;
}
