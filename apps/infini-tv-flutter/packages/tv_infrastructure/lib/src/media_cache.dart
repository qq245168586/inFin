import 'dart:io';
import 'dart:convert';
import 'package:crypto/crypto.dart';
import 'package:tv_contracts/tv_contracts.dart';
import 'api_gateway.dart';
import 'atomic_io.dart';
import 'json_store.dart';

typedef MediaDownload = Stream<List<int>> Function(Uri uri, String? checksum);

class MediaResource {
  MediaResource({
    required this.uri,
    this.checksum,
    this.sizeBytes,
    this.extension = '.mp4',
  }) {
    if (checksum != null && !RegExp(r'^[a-fA-F0-9]{64}$').hasMatch(checksum!)) {
      throw ArgumentError('Invalid SHA-256');
    }
    if (sizeBytes != null && sizeBytes! <= 0) {
      throw ArgumentError('Invalid byte size');
    }
    if (!RegExp(r'^\.[a-zA-Z0-9]+$').hasMatch(extension)) {
      throw ArgumentError('Invalid extension');
    }
  }
  final Uri uri;
  final String? checksum;
  final int? sizeBytes;
  final String extension;
  String get cacheKey =>
      sha256
          .convert(
            utf8.encode(
              jsonEncode([
                uri.toString(),
                checksum?.toLowerCase(),
                sizeBytes,
                extension,
              ]),
            ),
          )
          .toString();
}

class CacheFailure implements Exception {
  const CacheFailure(this.reason);
  final String reason;
  @override
  String toString() => 'CacheFailure($reason)';
}

class MediaCache {
  MediaCache({
    required this.root,
    required this.download,
    required this.maxPending,
    Future<void> Function(Duration)? delay,
  }) : _delay = delay ?? Future<void>.delayed,
       _metadata = JsonStore(Directory('${root.path}/.metadata')) {
    if (maxPending < 1) {
      throw ArgumentError('Invalid queue capacity');
    }
  }
  final Directory root;
  final MediaDownload download;
  final int maxPending;
  final Future<void> Function(Duration) _delay;
  final JsonStore _metadata;
  final _serial = SerialExecutor();
  final _pending = <String, Future<File>>{};
  File _file(MediaResource resource) =>
      File('${root.path}/${resource.cacheKey}${resource.extension}');

  Future<File> ensure(MediaResource resource) {
    final key = resource.cacheKey;
    final pending = _pending[key];
    if (pending != null) {
      return pending;
    }
    if (_pending.length >= maxPending) {
      return Future.error(const CacheFailure('queue-full'));
    }
    final operation = _serial.run(() => _ensure(resource));
    _pending[key] = operation;
    operation.then<void>(
      (_) => _pending.remove(key),
      onError: (Object _, StackTrace __) {
        _pending.remove(key);
      },
    );
    return operation;
  }

  Future<File?> find(MediaResource resource) async {
    try {
      final file = _file(resource);
      if (!await file.exists()) {
        return null;
      }
      final metadata = await _metadata.read(resource.cacheKey);
      if (metadata == null) {
        return null;
      }
      final size = await file.length();
      if (size == 0 ||
          size != metadata[MediaFields.sizeBytes] ||
          (resource.sizeBytes != null && size != resource.sizeBytes)) {
        return null;
      }
      final digest = (await sha256.bind(file.openRead()).first).toString();
      if (digest != metadata[MediaFields.checksum] ||
          (resource.checksum != null &&
              digest != resource.checksum!.toLowerCase())) {
        return null;
      }
      return file;
    } on FileSystemException {
      return null;
    } on StoreFailure {
      return null;
    }
  }

  Future<File> _ensure(MediaResource resource) async {
    final existing = await find(resource);
    if (existing != null) {
      return existing;
    }
    for (var attempt = 1; ; attempt++) {
      try {
        return await _download(resource);
      } catch (error) {
        final retry =
            error is ApiFailure &&
            (error.kind == ApiFailureKind.network ||
                error.kind == ApiFailureKind.timeout ||
                (error.kind == ApiFailureKind.http &&
                    MediaRetryPolicy.retryableStatuses.contains(error.status)));
        if (!retry || attempt >= MediaRetryPolicy.maxAttemptsPerUrl) {
          if (error is ApiFailure || error is CacheFailure) {
            rethrow;
          }
          throw const CacheFailure('storage-or-download');
        }
        await _delay(
          Duration(
            milliseconds: MediaRetryPolicy.baseDelayMs * (1 << (attempt - 1)),
          ),
        );
      }
    }
  }

  Future<File> _download(MediaResource resource) async {
    await root.create(recursive: true);
    final staging = await root.createTemp('.download-');
    try {
      final temporary = File('${staging.path}/payload.download');
      final output = await temporary.open(mode: FileMode.write);
      var size = 0;
      try {
        await for (final chunk in download(resource.uri, resource.checksum)) {
          size += chunk.length;
          if (resource.sizeBytes != null && size > resource.sizeBytes!) {
            throw const CacheFailure('size-mismatch');
          }
          await output.writeFrom(chunk);
        }
        await output.flush();
      } finally {
        await output.close();
      }
      if (size == 0 ||
          (resource.sizeBytes != null && size != resource.sizeBytes)) {
        throw const CacheFailure('size-mismatch');
      }
      final digest = (await sha256.bind(temporary.openRead()).first).toString();
      if (resource.checksum != null &&
          digest != resource.checksum!.toLowerCase()) {
        throw const CacheFailure('checksum-mismatch');
      }
      final target = await temporary.rename(_file(resource).path);
      await _metadata.write(resource.cacheKey, {
        MediaFields.checksum: digest,
        MediaFields.sizeBytes: size,
      });
      return target;
    } finally {
      await staging.delete(recursive: true);
    }
  }

  Future<File> downloadUpdate(MediaResource resource) {
    if (resource.checksum == null || resource.sizeBytes == null) {
      return Future.error(const CacheFailure('update-integrity-required'));
    }
    return ensure(resource);
  }
}
