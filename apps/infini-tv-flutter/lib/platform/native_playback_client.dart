import 'dart:async';

import 'generated/playback.g.dart';

export 'generated/playback.g.dart';

/// Application-scoped bridge endpoint. It owns no session or transport policy.
/// The caller filters event session/revision against its own authoritative state.
class NativePlaybackClient implements PlaybackEvents {
  NativePlaybackClient({NativePlaybackApi? api})
    : api = api ?? NativePlaybackApi();

  final NativePlaybackApi api;
  final _failures = StreamController<PlayerFailure>.broadcast();
  final _closures = StreamController<PlaybackHostClosed>.broadcast();
  final _network = StreamController<bool>.broadcast();
  static NativePlaybackClient? _attached;
  bool _disposed = false;

  Stream<PlayerFailure> get playerFailures => _failures.stream;
  Stream<PlaybackHostClosed> get hostClosures => _closures.stream;
  Stream<bool> get networkChanges => _network.stream;

  void attach() {
    if (_disposed) throw StateError('Disposed playback client');
    if (_attached != null && !identical(_attached, this)) {
      throw StateError('A playback event client is already attached');
    }
    PlaybackEvents.setUp(this);
    _attached = this;
  }

  @override
  void playerFailure(PlayerFailure event) {
    if (!_disposed) _failures.add(event);
  }

  @override
  void hostClosed(PlaybackHostClosed event) {
    if (!_disposed) _closures.add(event);
  }

  @override
  void networkChanged(bool available) {
    if (!_disposed) _network.add(available);
  }

  Future<void> dispose() async {
    if (_disposed) return;
    _disposed = true;
    if (identical(_attached, this)) {
      PlaybackEvents.setUp(null);
      _attached = null;
    }
    await Future.wait([_failures.close(), _closures.close(), _network.close()]);
  }
}
