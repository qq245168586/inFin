import mqtt, { type MqttClient } from 'mqtt';
import { mqttConnectionCredentials } from '../../config/runtime-secrets.js';
import type { OpsEventPort, OpsFilter, OpsRecord } from './ports.js';
import { OpsLogFiles } from './log-files.js';

export const OPS_MQTT_TOPICS = ['infini/tv/control/#', 'infini/tv/session/#', 'infini/tv/pairing'];

/** Owned MQTT lifecycle; the legacy singleton subscriber cannot safely close or validate paths. */
export class OpsMqttEvents implements OpsEventPort {
  private client?: MqttClient;
  private listeners = new Set<(event: OpsRecord) => void>();
  private subscribed = false;
  private closed = false;
  constructor(private readonly files: OpsLogFiles, private readonly env: NodeJS.ProcessEnv) {}
  async start() {
    const url = this.env.MQTT_URL || this.env.MQTT_WSS_URL;
    if (!url) throw new Error('Explicit MQTT broker required');
    const credentials = mqttConnectionCredentials(url, this.env);
    const endpoint = new URL(url);
    if (!['mqtts:', 'wss:'].includes(endpoint.protocol) && !['127.0.0.1', 'localhost', '[::1]'].includes(endpoint.hostname)) throw new Error('Remote ops MQTT requires TLS');
    await this.files.initialize();
    await this.files.cleanup();
    if (this.client || this.closed) throw new Error('Ops MQTT already started or closed');
    const client = mqtt.connect(url, { ...credentials, clean: true, reconnectPeriod: 1000, connectTimeout: 8000, keepalive: 60,
      rejectUnauthorized: true, resubscribe: false });
    this.client = client;
    client.on('message', (topic, buffer) => {
      if (!this.subscribed || this.closed) return;
      this.files.append(topic, buffer, event => {
        for (const listener of [...this.listeners]) { try { listener(event); } catch { /* Isolate client writers. */ } }
      });
    });
    client.on('close', () => { this.subscribed = false; });
    client.on('offline', () => { this.subscribed = false; });
    await new Promise<void>((resolve, reject) => {
      let settled = false;
      const finish = (error?: Error) => {
        if (settled) return; settled = true; clearTimeout(timer); error ? reject(error) : resolve();
      };
      const timer = setTimeout(() => finish(new Error('Ops MQTT connect timeout')), 10_000);
      client.on('error', () => { this.subscribed = false; finish(new Error('Ops MQTT unavailable')); });
      client.on('connect', () => {
        client.subscribe(OPS_MQTT_TOPICS, { qos: 0 }, (error, grants) => {
          this.subscribed = !error && !this.closed && grants?.length === OPS_MQTT_TOPICS.length && grants.every(grant => grant.qos < 128);
          finish(this.subscribed ? undefined : new Error('Ops MQTT subscription refused'));
        });
      });
    }).catch(async error => { await this.close(); throw error; });
  }
  read(filter: OpsFilter) { return this.files.read(filter); }
  subscribe(listener: (event: OpsRecord) => void) {
    if (this.closed || !this.subscribed) throw new Error('Ops MQTT unavailable');
    this.listeners.add(listener); return () => { this.listeners.delete(listener); };
  }
  async readiness() {
    if (this.closed || !this.subscribed) throw new Error('Ops MQTT unavailable');
    await this.files.readiness();
  }
  async cleanup() { await this.files.cleanup(); }
  async close() {
    if (this.closed) return;
    this.closed = true; this.subscribed = false; this.listeners.clear();
    if (this.client) await new Promise<void>(resolve => this.client!.end(true, {}, () => resolve()));
    await this.files.close();
  }
}
