import 'package:tv_contracts/tv_contracts.dart';

/// Endpoints are explicitly provisioned; a fresh installation never joins a venue.
final class AppConfiguration {
  AppConfiguration({
    required this.apiBase,
    required this.broker,
    this.username = '',
    this.password = '',
    this.authorization = '',
    this.apiFallback,
    this.mqttFallback,
  }) {
    _validate(apiBase, 'https');
    _validate(broker, 'wss');
    if (apiFallback != null) _validate(apiFallback!, 'https');
    if (mqttFallback != null) _validate(mqttFallback!, 'wss');
  }
  final Uri apiBase, broker;
  final Uri? apiFallback, mqttFallback;
  final String username, password, authorization;

  /// Credentials are explicit, including empty values. Inherited routing and
  /// HTTP authorization remain valid only for their unchanged endpoint.
  AppConfiguration updatedConnection({
    required Uri apiBase,
    required Uri broker,
    required String username,
    required String password,
  }) => AppConfiguration(
    apiBase: apiBase,
    broker: broker,
    username: username,
    password: password,
    apiFallback: apiBase == this.apiBase ? apiFallback : null,
    mqttFallback: broker == this.broker ? mqttFallback : null,
    authorization: apiBase == this.apiBase ? authorization : '',
  );

  /// Only matching API authorization is restored from the environment. Saved
  /// MQTT credentials and fallbacks are not replaced by environment values.
  factory AppConfiguration.restore(
    Map<String, Object?> saved, {
    AppConfiguration? environment,
  }) {
    final restored = AppConfiguration.fromJson(saved);
    return AppConfiguration(
      apiBase: restored.apiBase,
      broker: restored.broker,
      username: restored.username,
      password: restored.password,
      apiFallback: restored.apiFallback,
      mqttFallback: restored.mqttFallback,
      authorization:
          environment != null && environment.apiBase == restored.apiBase
              ? environment.authorization
              : '',
    );
  }

  static void _validate(Uri uri, String scheme) {
    if (uri.scheme != scheme ||
        uri.host.isEmpty ||
        uri.userInfo.isNotEmpty ||
        uri.hasFragment ||
        uri.hasQuery ||
        (uri.hasPort && uri.port != 443)) {
      throw const FormatException('Secure endpoint required');
    }
  }

  static AppConfiguration? fromEnvironment() {
    const api = String.fromEnvironment(Environment.apiPrimaryEnvKey);
    const mqtt = String.fromEnvironment(Environment.mqttPrimaryEnvKey);
    const backupApi = String.fromEnvironment(Environment.apiFallbackEnvKey);
    const backupMqtt = String.fromEnvironment(Environment.mqttFallbackEnvKey);
    if (api.isEmpty || mqtt.isEmpty) return null;
    return AppConfiguration(
      apiBase: Uri.parse(api),
      broker: Uri.parse(mqtt),
      apiFallback: backupApi.isEmpty ? null : Uri.parse(backupApi),
      mqttFallback: backupMqtt.isEmpty ? null : Uri.parse(backupMqtt),
      username: const String.fromEnvironment(Environment.mqttUsernameEnvKey),
      password: const String.fromEnvironment(Environment.mqttPasswordEnvKey),
      authorization: const String.fromEnvironment(
        Environment.httpCredentialEnvKey,
      ),
    );
  }

  Map<String, Object?> toJson() => {
    ApplicationFields.apiBase: apiBase.toString(),
    ApplicationFields.mqttBroker: broker.toString(),
    ApplicationFields.mqttUsername: username,
    ApplicationFields.mqttPassword: password,
    if (apiFallback != null)
      ApplicationFields.apiFallback: apiFallback.toString(),
    if (mqttFallback != null)
      ApplicationFields.mqttFallback: mqttFallback.toString(),
  };

  factory AppConfiguration.fromJson(Map<String, Object?> data) =>
      AppConfiguration(
        apiBase: Uri.parse(data[ApplicationFields.apiBase] as String),
        broker: Uri.parse(data[ApplicationFields.mqttBroker] as String),
        username: data[ApplicationFields.mqttUsername] as String? ?? '',
        password: data[ApplicationFields.mqttPassword] as String? ?? '',
        apiFallback:
            data[ApplicationFields.apiFallback] is String
                ? Uri.parse(data[ApplicationFields.apiFallback] as String)
                : null,
        mqttFallback:
            data[ApplicationFields.mqttFallback] is String
                ? Uri.parse(data[ApplicationFields.mqttFallback] as String)
                : null,
      );
}
