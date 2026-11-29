import 'dart:io';

/// Serializes one application-owned service without poisoning later work on error.
class SerialExecutor {
  Future<void> _tail = Future.value();
  Future<T> run<T>(Future<T> Function() operation) {
    final next = _tail.then((_) => operation());
    _tail = next.then<void>((_) {}, onError: (Object _, StackTrace __) {});
    return next;
  }
}

/// Same-directory rename publishes a complete, flushed file. Never unlink the
/// previous file first: on a failed rename the previous snapshot remains intact.
Future<void> atomicWrite(File destination, List<int> bytes) async {
  await destination.parent.create(recursive: true);
  final staging = await destination.parent.createTemp('.atomic-');
  try {
    final temporary = File('${staging.path}/payload');
    await temporary.writeAsBytes(bytes, flush: true);
    await temporary.rename(destination.path);
  } finally {
    await staging.delete(recursive: true);
  }
}
