import 'dart:async';
import 'dart:io';

import 'package:tv_contracts/tv_contracts.dart';
import 'package:tv_infrastructure/tv_infrastructure.dart';

import '../platform/generated/playback.g.dart' as native;
import '../presentation/ui_controller.dart';
import 'session_codec.dart';

/// Downloads are inert until native identity/signature inspection passes. The
/// installer is opened only after a separate, explicit user confirmation.
class UpdateCoordinator {
  UpdateCoordinator({
    required this.gateway,
    required this.root,
    required this.inspect,
    required this.install,
    required this.publish,
  });
  final ApiGateway gateway;
  final Directory root;
  final Future<bool> Function(String path) inspect;
  final Future<native.InstallStatus> Function(String path) install;
  final void Function(UpdateUi state) publish;
  File? _downloaded;
  String _version = '';
  int _generation = 0;
  bool _busy = false;

  Future<void> select(Map<String, Object?> package) async {
    if (_busy) return;
    final checksum = SessionCodec.text(package[PackageFields.checksum]);
    final bytes = SessionCodec.integer(package[PackageFields.sizeBytes]);
    final source = SessionCodec.text(package[PackageFields.downloadPath]);
    final base = gateway.baseUri.replace(
      path: '${gateway.baseUri.path.replaceAll(RegExp(r'/+$'), '')}/',
    );
    final uri = base.resolve(source);
    if (source.isEmpty ||
        checksum.isEmpty ||
        bytes <= 0 ||
        uri.scheme != 'https') {
      throw const FormatException('Update integrity metadata missing');
    }
    _busy = true;
    _downloaded = null;
    _version = SessionCodec.text(package[PackageFields.version]);
    final generation = ++_generation;
    publish(
      UpdateUi(phase: UpdatePhase.downloading, version: _version, progress: 0),
    );
    var received = 0;
    final cache = MediaCache(
      root: root,
      maxPending: 1,
      download: (uri, checksum) async* {
        await for (final chunk in gateway.media(uri, checksum)) {
          if (generation != _generation) throw StateError('Update cancelled');
          received += chunk.length;
          publish(
            UpdateUi(
              phase: UpdatePhase.downloading,
              version: _version,
              progress: (received / bytes).clamp(0, 1),
            ),
          );
          yield chunk;
        }
      },
    );
    try {
      final file = await cache.downloadUpdate(
        MediaResource(
          uri: uri,
          checksum: checksum,
          sizeBytes: bytes,
          extension: '.apk',
        ),
      );
      if (generation != _generation) return;
      if (!await inspect(file.path)) {
        throw StateError('Different application or signer');
      }
      if (generation != _generation) return;
      _downloaded = file;
      publish(
        UpdateUi(
          phase: UpdatePhase.downloaded,
          version: _version,
          progress: 1,
          canInstall: true,
          canDismiss: true,
        ),
      );
    } catch (_) {
      if (generation == _generation) {
        publish(
          UpdateUi(
            phase: UpdatePhase.error,
            version: _version,
            message: const UiMessage(UiText.packageUnavailable),
            canDismiss: true,
          ),
        );
      }
    } finally {
      if (generation == _generation) _busy = false;
    }
  }

  Future<void> confirmInstall() async {
    final file = _downloaded;
    if (file == null || _busy) return;
    _busy = true;
    final generation = _generation;
    try {
      if (!await inspect(file.path)) throw StateError('Package changed');
      if (generation != _generation) return;
      final result = await install(file.path);
      if (generation != _generation) return;
      publish(switch (result) {
        native.InstallStatus.launched => UpdateUi(
          phase: UpdatePhase.systemInstaller,
          version: _version,
          canDismiss: true,
        ),
        native.InstallStatus.permissionRequired => UpdateUi(
          phase: UpdatePhase.permissionRequired,
          version: _version,
          canOpenPermission: true,
          canInstall: true,
          canDismiss: true,
        ),
        native.InstallStatus.invalidPackage ||
        native.InstallStatus.unavailable => UpdateUi(
          phase: UpdatePhase.error,
          version: _version,
          message: const UiMessage(UiText.installerError),
          canDismiss: true,
        ),
      });
    } catch (_) {
      if (generation == _generation) {
        publish(
          UpdateUi(
            phase: UpdatePhase.error,
            version: _version,
            message: const UiMessage(UiText.installerError),
            canDismiss: true,
          ),
        );
      }
    } finally {
      if (generation == _generation) _busy = false;
    }
  }

  void cancel() {
    ++_generation;
    _busy = false;
    _downloaded = null;
  }
}
