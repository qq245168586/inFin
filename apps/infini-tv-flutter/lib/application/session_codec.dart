import 'package:tv_runtime/tv_runtime.dart';
import 'package:tv_contracts/tv_contracts.dart';

/// Compatibility envelopes are decoded here, never in views or native players.
abstract final class SessionCodec {
  static CurrentSessionResult current(Map<String, Object?> input) {
    final root =
        input.containsKey(CurrentFields.session)
            ? input
            : object(input[CurrentFields.data]);
    if (!root.containsKey(CurrentFields.session)) {
      throw const FormatException('Current session envelope missing');
    }
    final now = integer(
      root[CurrentFields.serverNowMs] ?? input[CurrentFields.serverNowMs],
    );
    if (now <= 0) throw const FormatException('Server clock missing');
    final raw = root[CurrentFields.session];
    if (raw == null) return CurrentSessionResult(serverNowMs: now);
    final data = object(raw);
    final id = text(data[CurrentFields.id] ?? data[CurrentFields.sessionId]);
    if (id.isEmpty) throw const FormatException('Session identity missing');
    return CurrentSessionResult(
      serverNowMs: now,
      session: RuntimeSession(
        id: id,
        version: integer(data[CurrentFields.version]),
        state: ServerSessionState.fromWire(text(data[CurrentFields.state])),
        scheduleId: text(data[CurrentFields.scheduleId]),
        courseId: text(data[CurrentFields.courseId]),
        bundleChecksum: text(data[CurrentFields.bundleChecksum]),
        serverStartAtMs: integer(data[CurrentFields.serverStartAtMs]),
        pausedAccumulatedMs: integer(data[CurrentFields.pausedAccumulatedMs]),
        pausedAtMs: integer(data[CurrentFields.pausedAtMs]),
        endedAtMs: integer(data[CurrentFields.endedAtMs]),
        terminatedAtMs: integer(data[CurrentFields.terminatedAtMs]),
      ),
    );
  }

  static HeartbeatResult heartbeat(
    Map<String, Object?> input,
    DeviceIdentity identity,
  ) {
    final data = object(input[RegistrationFields.data] ?? input);
    final device = text(data[RegistrationFields.deviceId]);
    if (device.isNotEmpty && device != identity.deviceId) {
      throw const FormatException('Mismatched device');
    }
    final hasBinding =
        data.containsKey(RegistrationFields.accountNamespace) &&
        data.containsKey(RegistrationFields.screenNumber);
    DeviceBinding? binding;
    if (hasBinding) {
      final namespace = text(data[RegistrationFields.accountNamespace]);
      final screen = integer(data[RegistrationFields.screenNumber]);
      if (namespace.isNotEmpty || screen != 0) {
        binding = DeviceBinding(namespace: namespace, screenNumber: screen);
      }
    }
    return HeartbeatResult(
      sessionOutdated: data[RegistrationFields.sessionOutdated] == true,
      bindingChanged: hasBinding && binding != identity.binding,
      binding: binding,
    );
  }

  static Map<String, Object?> object(Object? value) {
    if (value is Map<String, Object?>) return value;
    throw const FormatException('Expected JSON object');
  }

  static int integer(Object? value) {
    if (value == null) return 0;
    if (value is int) return value;
    if (value is String) {
      final parsed = int.tryParse(value);
      if (parsed != null) return parsed;
    }
    throw const FormatException('Expected integer');
  }

  static String text(Object? value) =>
      value is String || value is num ? value.toString().trim() : '';
}
