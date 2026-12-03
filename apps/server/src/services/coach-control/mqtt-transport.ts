import type { OutboxMessage } from "../outbox/index.js";
import type { SolePublisherTransport } from "./publisher.js";

export interface ConnectedMqttClient {
  connected: boolean;
  options: { reconnectPeriod?: number; queueQoSZero?: boolean; clean?: boolean };
  publish(topic: string, payload: string, options: { qos: 0 | 1; retain: false }, callback: (error?: Error | null) => void): unknown;
  end(force: boolean): unknown;
}
const ownedClients = new WeakSet<ConnectedMqttClient>();

/** Ownership of this already-connected client transfers to this adapter. */
export function connectedMqttTransport(client: ConnectedMqttClient): SolePublisherTransport {
  if (ownedClients.has(client) || !client.connected || client.options.reconnectPeriod !== 0 || client.options.queueQoSZero !== false || client.options.clean !== true) {
    throw new Error("Sole publisher requires connected clean MQTT client, reconnectPeriod=0 and queueQoSZero=false");
  }
  ownedClients.add(client);
  let stopped = false;
  const stop = () => { if (!stopped) { stopped = true; client.end(true); } };
  return {
    stop,
    publishNow(message: Readonly<OutboxMessage>): Promise<void> {
      return new Promise((resolve,reject)=>{
        if (stopped || !client.connected) { stop(); reject(new Error("MQTT publisher is disconnected or revoked")); return; }
        if ((message.qos!==0 && message.qos!==1) || message.retain!==false) { reject(new Error("Invalid legacy MQTT options")); return; }
        // No await between connected/ownership check and MQTT.js transport call.
        // With reconnect disabled, an uncertain frame cannot replay on reconnect.
        client.publish(message.topic,message.payload,{qos:message.qos,retain:false},error=>error?reject(error):resolve());
      });
    }
  };
}
