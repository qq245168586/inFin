import 'package:flutter_test/flutter_test.dart';
import 'package:infini_tv_flutter/application/app_configuration.dart';

void main() {
  AppConfiguration provisioned() => AppConfiguration(
    apiBase: Uri.parse('https://primary.invalid/api'),
    broker: Uri.parse('wss://primary.invalid/mqtt'),
    apiFallback: Uri.parse('https://backup.invalid/api'),
    mqttFallback: Uri.parse('wss://backup.invalid/mqtt'),
    username: 'old-user',
    password: 'old-host-secret',
    authorization: 'environment-only-authorization',
  );

  test(
    'APP-CONFIG-01 API base prefix and WSS broker path survive persistence',
    () {
      final value = AppConfiguration(
        apiBase: Uri.parse('https://test.invalid/infini/api/'),
        broker: Uri.parse('wss://test.invalid/mqtt'),
        username: 'test',
        password: 'private',
      );
      final restored = AppConfiguration.fromJson(value.toJson());
      expect(restored.apiBase.path, '/infini/api/');
      expect(restored.broker.path, '/mqtt');
      expect(restored.password, 'private');
    },
  );
  test('APP-CONFIG-02 no plaintext or embedded credentials', () {
    for (final url in [
      'http://test.invalid',
      'https://a:b@test.invalid',
      'https://test.invalid:80',
      'https://test.invalid/?token=x',
      'https://test.invalid/#fragment',
      'file:///tmp/data',
    ]) {
      expect(
        () => AppConfiguration(
          apiBase: Uri.parse(url),
          broker: Uri.parse('wss://test.invalid/mqtt'),
        ),
        throwsFormatException,
      );
    }
    expect(
      () => AppConfiguration(
        apiBase: Uri.parse('https://test.invalid'),
        broker: Uri.parse('ws://test.invalid'),
      ),
      throwsFormatException,
    );
  });
  test(
    'APP-CONFIG-03 backups are explicitly configured, secure and preserved',
    () {
      final config = AppConfiguration(
        apiBase: Uri.parse('https://primary.invalid/api'),
        broker: Uri.parse('wss://primary.invalid/mqtt'),
        apiFallback: Uri.parse('https://backup.invalid/edge/api'),
        mqttFallback: Uri.parse('wss://backup.invalid/mqtt'),
      );
      final restored = AppConfiguration.fromJson(config.toJson());
      expect(restored.apiFallback?.path, '/edge/api');
      expect(restored.mqttFallback?.host, 'backup.invalid');
      expect(
        () => AppConfiguration(
          apiBase: config.apiBase,
          broker: config.broker,
          apiFallback: Uri.parse('http://backup.invalid'),
        ),
        throwsFormatException,
      );
      expect(
        () => AppConfiguration(
          apiBase: config.apiBase,
          broker: config.broker,
          mqttFallback: Uri.parse('ws://backup.invalid'),
        ),
        throwsFormatException,
      );
    },
  );

  test(
    'APP-CONFIG-04 identical endpoints preserve backups and authorization',
    () {
      final original = provisioned();
      final updated = original.updatedConnection(
        apiBase: Uri.parse(original.apiBase.toString()),
        broker: Uri.parse(original.broker.toString()),
        username: 'new-user',
        password: 'new-secret',
      );
      expect(updated.apiFallback, original.apiFallback);
      expect(updated.mqttFallback, original.mqttFallback);
      expect(updated.authorization, original.authorization);
      expect(updated.username, 'new-user');
      expect(updated.password, 'new-secret');
      expect(original.username, 'old-user');
      expect(original.password, 'old-host-secret');
    },
  );

  test('APP-CONFIG-05 changing API host clears only API-bound values', () {
    final original = provisioned();
    final updated = original.updatedConnection(
      apiBase: Uri.parse('https://new.invalid/api'),
      broker: original.broker,
      username: 'new-user',
      password: '',
    );
    expect(updated.apiFallback, isNull);
    expect(updated.authorization, isEmpty);
    expect(updated.mqttFallback, original.mqttFallback);
    expect(updated.password, isEmpty);
  });

  test(
    'APP-CONFIG-06 changing MQTT host clears only its fallback and never copies secret',
    () {
      final original = provisioned();
      final updated = original.updatedConnection(
        apiBase: original.apiBase,
        broker: Uri.parse('wss://new.invalid/mqtt'),
        username: '',
        password: '',
      );
      expect(updated.apiFallback, original.apiFallback);
      expect(updated.authorization, original.authorization);
      expect(updated.mqttFallback, isNull);
      expect(updated.username, isEmpty);
      expect(updated.password, isEmpty);
    },
  );

  test(
    'APP-CONFIG-07 both endpoint paths changing clears all inherited routing and auth',
    () {
      final original = provisioned();
      final updated = original.updatedConnection(
        apiBase: Uri.parse('https://primary.invalid/other-api'),
        broker: Uri.parse('wss://primary.invalid/other-mqtt'),
        username: 'explicit-user',
        password: 'explicit-secret',
      );
      expect(updated.apiFallback, isNull);
      expect(updated.mqttFallback, isNull);
      expect(updated.authorization, isEmpty);
      expect(updated.password, 'explicit-secret');
    },
  );

  test(
    'APP-CONFIG-08 empty password on same endpoint is explicit, not reuse-old',
    () {
      final original = provisioned();
      final updated = original.updatedConnection(
        apiBase: original.apiBase,
        broker: original.broker,
        username: '',
        password: '',
      );
      expect(updated.username, isEmpty);
      expect(updated.password, isEmpty);
      expect(updated.authorization, original.authorization);
    },
  );

  test(
    'APP-CONFIG-09 updates reject insecure endpoints without mutating original',
    () {
      final original = provisioned();
      for (final api in [
        'http://primary.invalid/api',
        'https://user:secret@primary.invalid/api',
        'https://primary.invalid:80/api',
        'https://primary.invalid/api?key=value',
        'https://primary.invalid/api#fragment',
        'file:///tmp/api',
      ]) {
        expect(
          () => original.updatedConnection(
            apiBase: Uri.parse(api),
            broker: original.broker,
            username: 'new',
            password: 'new',
          ),
          throwsFormatException,
        );
      }
      for (final broker in [
        'ws://primary.invalid/mqtt',
        'wss://user:secret@primary.invalid/mqtt',
        'wss://primary.invalid:1883/mqtt',
        'wss://primary.invalid/mqtt?key=value',
        'wss://primary.invalid/mqtt#fragment',
      ]) {
        expect(
          () => original.updatedConnection(
            apiBase: original.apiBase,
            broker: Uri.parse(broker),
            username: 'new',
            password: 'new',
          ),
          throwsFormatException,
        );
      }
      expect(original.password, 'old-host-secret');
      expect(original.authorization, 'environment-only-authorization');
    },
  );

  test(
    'APP-CONFIG-10 restore merges only matching API authorization without persisting it',
    () {
      final environment = provisioned();
      final saved =
          AppConfiguration(
            apiBase: environment.apiBase,
            broker: Uri.parse('wss://saved-broker.invalid/mqtt'),
            apiFallback: Uri.parse('https://saved-backup.invalid/api'),
            mqttFallback: Uri.parse('wss://saved-backup.invalid/mqtt'),
            username: 'saved-user',
            password: 'saved-secret',
          ).toJson();
      final restored = AppConfiguration.restore(
        saved,
        environment: environment,
      );
      expect(restored.authorization, environment.authorization);
      expect(restored.broker.host, 'saved-broker.invalid');
      expect(restored.username, 'saved-user');
      expect(restored.password, 'saved-secret');
      expect(restored.apiFallback?.host, 'saved-backup.invalid');
      expect(restored.mqttFallback?.host, 'saved-backup.invalid');
      expect(restored.toJson(), saved);
      expect(restored.toJson().containsKey('authorization'), isFalse);
      expect(
        restored.toJson().values,
        isNot(contains(environment.authorization)),
      );
      expect(
        AppConfiguration.fromJson(restored.toJson()).authorization,
        isEmpty,
      );
    },
  );

  test(
    'APP-CONFIG-11 restore ignores authorization from another host or API path',
    () {
      final environment = provisioned();
      for (final endpoint in [
        'https://other.invalid/api',
        'https://primary.invalid/other-api',
      ]) {
        final saved =
            AppConfiguration(
              apiBase: Uri.parse(endpoint),
              broker: environment.broker,
            ).toJson();
        saved['authorization'] = 'untrusted-persisted-authorization';
        final restored = AppConfiguration.restore(
          saved,
          environment: environment,
        );
        expect(restored.authorization, isEmpty);
        expect(restored.apiFallback, isNull);
        expect(restored.mqttFallback, isNull);
        expect(restored.password, isEmpty);
      }
      final restored = AppConfiguration.restore(environment.toJson());
      expect(restored.authorization, isEmpty);
    },
  );

  test('APP-CONFIG-12 restore still validates saved endpoints', () {
    final environment = provisioned();
    final saved = environment.toJson();
    final apiKey = saved.keys.singleWhere(
      (key) => saved[key] == environment.apiBase.toString(),
    );
    saved[apiKey] = 'http://primary.invalid/api';
    expect(
      () => AppConfiguration.restore(saved, environment: environment),
      throwsFormatException,
    );
  });
}
