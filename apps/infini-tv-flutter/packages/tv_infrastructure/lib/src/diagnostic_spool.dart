import 'dart:io';
import 'dart:convert';
import 'dart:math';
import 'dart:typed_data';
import 'package:crypto/crypto.dart';
import 'package:tv_contracts/tv_contracts.dart';
import 'api_gateway.dart';
import 'atomic_io.dart';

class DiagnosticRedactor {
  DiagnosticRedactor({
    required List<String> secrets,
    this.maxStringLength = DiagnosticPolicy.maxStringLength,
    this.maxDepth = DiagnosticPolicy.maxDepth,
    this.maxCollectionEntries = DiagnosticPolicy.maxCollectionEntries,
  }) : secrets = List.unmodifiable(secrets.where((s) => s.isNotEmpty)) {
    if (maxStringLength < 1 || maxDepth < 1 || maxCollectionEntries < 1) {
      throw ArgumentError('Invalid redaction limits');
    }
  }
  final List<String> secrets;
  final int maxStringLength, maxDepth, maxCollectionEntries;
  Object? redact(Object? value) => _redact(value, 0);
  static final _sensitive = RegExp(
    r'authorization|token|password|passwd|secret|credential|cookie|api.?key',
    caseSensitive: false,
  );
  String _text(String value) {
    var result = value;
    for (final secret in secrets) {
      result = result.replaceAll(secret, '[redacted]');
    }
    result = result.replaceAll(
      RegExp(r'(?:https?|wss?)://[^\s"<>]+', caseSensitive: false),
      '[url redacted]',
    );
    result = result.replaceAll(
      RegExp(r'\b(?:Bearer|Basic)\s+[^\s,;]+', caseSensitive: false),
      '[redacted]',
    );
    result = result.replaceAll(
      RegExp(
        r'(?:token|password|secret|credential|api.?key)\s*[:=]\s*[^\s,;]+',
        caseSensitive: false,
      ),
      '[redacted]',
    );
    return result.length > maxStringLength
        ? result.substring(0, maxStringLength)
        : result;
  }

  Object? _redact(Object? value, int depth) {
    if (depth >= maxDepth) {
      return '[depth limited]';
    }
    if (value is Map) {
      return <String, Object?>{
        for (final entry in value.entries.take(maxCollectionEntries))
          _text(entry.key.toString()):
              _sensitive.hasMatch(entry.key.toString())
                  ? '[redacted]'
                  : _redact(entry.value, depth + 1),
      };
    }
    if (value is List) {
      return value
          .take(maxCollectionEntries)
          .map((v) => _redact(v, depth + 1))
          .toList();
    }
    if (value == null || value is bool || value is int) {
      return value;
    }
    if (value is double && value.isFinite) {
      return value;
    }
    return _text(value.toString());
  }
}

typedef DiagnosticUpload =
    Future<String?> Function(File file, Map<String, Object?> event);

class DiagnosticSpool {
  DiagnosticSpool({
    required this.root,
    required this.redactor,
    DateTime Function()? now,
  }) : _now = now ?? DateTime.now;
  final Directory root;
  final DiagnosticRedactor redactor;
  final DateTime Function() _now;
  final _serial = SerialExecutor();
  final _random = Random.secure();
  bool _uploading = false;
  static final _filename = RegExp(r'^(\d+)-([a-f0-9]{64})\.ndjson$');
  Future<String?> append(Map<String, Object?> event) {
    // Upload failures may trigger arbitrary caller logging. Suppress reentrant
    // appends for the duration of the pump, never recursively spool its failures.
    if (_uploading) {
      return Future.value();
    }
    final sanitized = redactor.redact(event) as Map<String, Object?>;
    return _serial.run(() async {
      final now = _now().toUtc();
      final id =
          sha256
              .convert(
                List<int>.generate(
                  DiagnosticPolicy.idEntropyBytes,
                (_) => _random.nextInt(DiagnosticPolicy.byteValueCount),
                ),
              )
              .toString();
      final bytes = utf8.encode(
        '${jsonEncode({...sanitized, DiagnosticFields.id: id, DiagnosticFields.time: now.toIso8601String()})}\n',
      );
      if (bytes.length > DiagnosticPolicy.maxBytes) {
        return null;
      }
      await atomicWrite(
        File('${root.path}/${now.millisecondsSinceEpoch}-$id.ndjson'),
        bytes,
      );
      await _cleanup();
      return id;
    });
  }

  Future<List<File>> _files() async {
    if (!await root.exists()) {
      return [];
    }
    final files =
        await root
            .list(followLinks: false)
            .where(
              (e) => e is File && _filename.hasMatch(e.uri.pathSegments.last),
            )
            .cast<File>()
            .toList();
    files.sort((a, b) => _timestamp(a).compareTo(_timestamp(b)));
    return files;
  }

  int _timestamp(File file) =>
      int.parse(_filename.firstMatch(file.uri.pathSegments.last)!.group(1)!);
  Future<void> _cleanup() async {
    final files = await _files();
    final cutoff = _now().millisecondsSinceEpoch - DiagnosticPolicy.retentionMs;
    final retained = <File>[];
    var total = 0;
    for (final file in files) {
      if (_timestamp(file) <= cutoff) {
        await file.delete();
      } else {
        retained.add(file);
        total += await file.length();
      }
    }
    while (retained.length > DiagnosticPolicy.maxFiles ||
        total > DiagnosticPolicy.maxBytes) {
      final oldest = retained.removeAt(0);
      total -= await oldest.length();
      await oldest.delete();
    }
  }

  Future<void> cleanup() => _serial.run(_cleanup);
  Future<int> uploadPending(DiagnosticUpload upload) {
    if (_uploading) {
      return Future.value(0);
    }
    _uploading = true;
    return _serial.run(() async {
      var uploaded = 0;
      try {
        await _cleanup();
        for (final file in await _files()) {
          try {
            if (await file.length() > DiagnosticPolicy.maxBytes) {
              continue;
            }
            final event = jsonDecode(await file.readAsString());
            if (event is! Map<String, dynamic>) {
              continue;
            }
            final expectedId = _filename
                .firstMatch(file.uri.pathSegments.last)!
                .group(DiagnosticPolicy.filenameIdGroup);
            if (event[DiagnosticFields.id] != expectedId) {
              continue;
            }
            final ack = await upload(
              file,
              Map<String, Object?>.unmodifiable(event),
            );
            if (ack == expectedId) {
              await file.delete();
              uploaded++;
            }
          } catch (_) {
            // Retain malformed/unacknowledged files within the bounded outbox.
          }
        }
        return uploaded;
      } finally {
        _uploading = false;
      }
    });
  }
}

class DiagnosticUploader {
  DiagnosticUploader({required this.gateway, required this.identity});
  final ApiGateway gateway;
  final ApiIdentity Function() identity;
  Future<String?> upload(File file, Map<String, Object?> event) async {
    final id = event[DiagnosticFields.id];
    if (id is! String ||
        id.isEmpty ||
        await file.length() > DiagnosticPolicy.maxBytes) {
      return null;
    }
    final response = await gateway.postNdjson(
      DiagnosticsApi.path,
      Uint8List.fromList(await file.readAsBytes()),
      headers: {...identity().toHeaders(), ApiHeaders.logId: id},
    );
    final data = response[DiagnosticFields.data];
    return data is Map && data[DiagnosticFields.logId] == id ? id : null;
  }
}
