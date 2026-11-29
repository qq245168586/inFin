import { timingSafeEqual } from "node:crypto";

type Environment = Record<string, string | undefined>;

export function configuredSecret(name: string, env: Environment = process.env): string | undefined {
  const value = env[name]?.trim();
  if (!value || value.includes("REDACTED_CONFIGURE_LOCALLY")) return undefined;
  return value;
}

export function hasConfiguredCompatBasicAuth(value: unknown, env: Environment = process.env): boolean {
  const expected = configuredSecret("INFINI_COMPAT_BASIC_AUTH", env);
  if (!expected || !/^Basic [A-Za-z0-9+/]+={0,2}$/.test(expected) || typeof value !== "string") return false;
  const actualBuffer = Buffer.from(value);
  const expectedBuffer = Buffer.from(expected);
  return actualBuffer.length === expectedBuffer.length && timingSafeEqual(actualBuffer, expectedBuffer);
}

export function mqttConnectionCredentials(url: string, env: Environment = process.env): { username?: string; password?: string } {
  let endpoint: URL;
  try {
    endpoint = new URL(url);
  } catch {
    throw new Error("MQTT_URL must be a valid broker URL.");
  }
  if (!["mqtt:", "mqtts:", "ws:", "wss:"].includes(endpoint.protocol) || endpoint.username || endpoint.password) {
    throw new Error("MQTT_URL must use an MQTT transport and must not contain credentials.");
  }
  if (env.MQTT_ALLOW_ANONYMOUS === "1") {
    if (!["127.0.0.1", "localhost", "[::1]"].includes(endpoint.hostname)
      || env.MQTT_USERNAME?.trim() || env.MQTT_PASSWORD?.trim()) {
      throw new Error("MQTT_ALLOW_ANONYMOUS requires a loopback broker and no configured credentials.");
    }
    return {};
  }
  const username = configuredSecret("MQTT_USERNAME", env);
  const password = configuredSecret("MQTT_PASSWORD", env);
  if (!username || !password) throw new Error("MQTT_USERNAME and MQTT_PASSWORD must be explicitly configured.");
  return { username, password };
}
