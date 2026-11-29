import 'dart:io';
import 'dart:convert';
import 'package:crypto/crypto.dart';
import 'atomic_io.dart';

class StoreFailure implements Exception {
  const StoreFailure();
  @override
  String toString() => 'StoreFailure';
}

class JsonStore {
  JsonStore(this.root);
  final Directory root;
  final _serial = SerialExecutor();
  File _file(String key) {
    if (key.isEmpty) {
      throw ArgumentError('Empty store key');
    }
    return File('${root.path}/${sha256.convert(utf8.encode(key))}.json');
  }

  Future<void> write(String key, Map<String, Object?> value) {
    final bytes = utf8.encode(jsonEncode(value));
    final target = _file(key);
    return _serial.run(() async {
      try {
        await atomicWrite(target, bytes);
      } on FileSystemException {
        throw const StoreFailure();
      }
    });
  }

  Future<Map<String, Object?>?> read(String key) => _serial.run(() async {
    try {
      final file = _file(key);
      if (!await file.exists()) {
        return null;
      }
      final data = jsonDecode(await file.readAsString());
      if (data is! Map<String, dynamic>) {
        throw const StoreFailure();
      }
      return Map<String, Object?>.from(data);
    } on FormatException {
      throw const StoreFailure();
    } on FileSystemException {
      throw const StoreFailure();
    }
  });
  Future<void> delete(String key) => _serial.run(() async {
    try {
      final file = _file(key);
      if (await file.exists()) {
        await file.delete();
      }
    } on FileSystemException {
      throw const StoreFailure();
    }
  });
}
