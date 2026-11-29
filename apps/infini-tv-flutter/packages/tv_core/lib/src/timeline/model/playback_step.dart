class PlaybackStep {
  final String? stage, label, stationNumber, actionName, overlayText;
  final int startOffsetSeconds, durationSeconds, screenIndex;
  const PlaybackStep({
    this.stage,
    this.label,
    this.startOffsetSeconds = 0,
    this.durationSeconds = 0,
    this.screenIndex = 0,
    this.stationNumber,
    this.actionName,
    this.overlayText,
  });
}
