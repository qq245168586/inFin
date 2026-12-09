import { configuredSecret } from '../../config/runtime-secrets.js';
import { matches } from './shared.js';

/** Reserved service identities never fall back to the legacy device password. */
export function createMqttPasswordGuard(env: Record<string, string | undefined>) {
  const legacy = configuredSecret(env.MQTT_AUTH_PASSWORD !== undefined ? 'MQTT_AUTH_PASSWORD' : 'MQTT_PASSWORD', env);
  const services = new Map<string, string>();
  if (env.INFINI_MQTT_SERVICE_CREDENTIALS !== undefined) {
    let records: unknown;
    try { records = JSON.parse(env.INFINI_MQTT_SERVICE_CREDENTIALS); }
    catch { throw new Error('Invalid MQTT service credentials'); }
    if (!Array.isArray(records) || !records.length) throw new Error('Invalid MQTT service credentials');
    for (const entry of records) {
      if (!entry || typeof entry.username !== 'string' || !/^[a-zA-Z0-9_-]{1,80}$/.test(entry.username)
        || services.has(entry.username) || typeof entry.password !== 'string'
        || entry.password.length < 32 || entry.password.trim() !== entry.password
        || entry.password === legacy) throw new Error('Invalid MQTT service credentials');
      services.set(entry.username, entry.password);
    }
  }
  return (username: string, password: string) => {
    const expected = services.get(username) ?? legacy;
    return Boolean(expected && password && matches(expected, password));
  };
}
