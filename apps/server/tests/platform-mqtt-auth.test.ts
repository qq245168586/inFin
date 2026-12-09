import { describe, it, expect } from 'vitest';
import { createMqttPasswordGuard } from '../src/services/platform-auth/mqtt-auth.js';

describe('reserved MQTT service identities', () => {
  const legacy = 'synthetic-device-password';
  const secret = 'synthetic-publisher-password-123456789';
  const env = { MQTT_AUTH_PASSWORD: legacy, INFINI_MQTT_SERVICE_CREDENTIALS: JSON.stringify([{ username: 'publisher', password: secret }]) };
  it('rejects device credentials impersonating the publisher', () => {
    const guard = createMqttPasswordGuard(env);
    expect(guard('publisher', legacy)).toBe(false);
    expect(guard('publisher', secret)).toBe(true);
    expect(guard('device', legacy)).toBe(true);
    expect(guard('device', secret)).toBe(false);
    expect(guard('publisher', '')).toBe(false);
  });
  it('preserves explicitly configured legacy authentication', () => {
    expect(createMqttPasswordGuard({ MQTT_AUTH_PASSWORD: legacy })('device', legacy)).toBe(true);
    expect(createMqttPasswordGuard({})('device', legacy)).toBe(false);
  });
  it.each(['', '{', '{}', '[]', JSON.stringify([{ username: 'publisher', password: legacy }]),
    JSON.stringify([{ username: 'publisher', password: secret }, { username: 'publisher', password: secret }])])('rejects invalid configuration without leaking it', value => {
    expect(() => createMqttPasswordGuard({ ...env, INFINI_MQTT_SERVICE_CREDENTIALS: value })).toThrow('Invalid MQTT service credentials');
  });
});
