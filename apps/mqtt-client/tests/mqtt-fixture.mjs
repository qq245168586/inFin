import { spawn } from "node:child_process";
import { EventEmitter, once } from "node:events";
import { mkdtemp, rm } from "node:fs/promises";
import net from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import mqttPacket from "mqtt-packet";

const serverPath = fileURLToPath(new URL("../src/server.js", import.meta.url));
export const token = "test-publisher";

export async function startFixture(t, { refuseConnection = false } = {}) {
  const root = await mkdtemp(path.join(tmpdir(), "infini-mqtt-contract-"));
  const events = new EventEmitter();
  const sockets = new Set();
  const fixture = { autoAck: true, count: 0, root };
  let child;

  const broker = net.createServer((socket) => {
    sockets.add(socket);
    socket.on("error", () => {});
    socket.on("close", () => sockets.delete(socket));
    const parser = mqttPacket.parser({ protocolVersion: 4 });
    const send = (packet) => socket.write(mqttPacket.generate(packet, { protocolVersion: 4 }));
    parser.on("error", (error) => socket.destroy(error));
    parser.on("packet", (packet) => {
      if (packet.cmd === "connect") {
        send({ cmd: "connack", returnCode: refuseConnection ? 5 : 0, sessionPresent: false });
        if (refuseConnection) socket.end();
      } else if (packet.cmd === "publish") {
        fixture.count++;
        const acknowledge = () => send({ cmd: "puback", messageId: packet.messageId });
        events.emit("publish", { packet, acknowledge });
        if (packet.qos === 1 && fixture.autoAck) acknowledge();
      } else if (packet.cmd === "pingreq") {
        send({ cmd: "pingresp" });
      }
    });
    socket.on("data", (chunk) => parser.parse(chunk));
  });

  t.after(async () => {
    if (child && child.exitCode === null && !child.signalCode) {
      const exited = once(child, "exit");
      child.kill();
      await exited;
    }
    for (const socket of sockets) socket.destroy();
    if (broker.listening) await new Promise((done) => broker.close(done));
    await rm(root, { recursive: true, force: true });
  });

  broker.listen(0, "127.0.0.1");
  await once(broker, "listening");
  child = spawn(process.execPath, [serverPath], {
    env: {
      HOST: "127.0.0.1", PORT: "0", MQTT_CLIENT_HTTP_TOKEN: token,
      MQTT_URL: "mqtt://127.0.0.1:" + broker.address().port,
      MQTT_USERNAME: "fixture", MQTT_PASSWORD: "fixture", INFINI_DATA_ROOT: root
    },
    stdio: ["ignore", "pipe", "pipe"]
  });
  let output = "";
  child.stderr.on("data", (chunk) => { output += chunk; });
  const origin = await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error("HTTP gateway failed to start: " + output)), 8000);
    const onExit = (code) => {
      clearTimeout(timer);
      reject(new Error("HTTP gateway exited (" + code + "): " + output));
    };
    child.once("error", onExit);
    child.once("exit", onExit);
    child.stdout.on("data", (chunk) => {
      output += chunk;
      const match = output.match(/service listening on (http:\/\/127\.0\.0\.1:\d+)/);
      if (match) {
        clearTimeout(timer);
        child.off("exit", onExit);
        child.off("error", onExit);
        resolve(match[1]);
      }
    });
  });

  fixture.request = async (pathname, init) => {
    const response = await fetch(origin + pathname, { ...init, signal: AbortSignal.timeout(14000) });
    return { status: response.status, json: response.status === 204 ? null : await response.json() };
  };
  fixture.post = (pathname, body, bearer = token) => fixture.request(pathname, {
    method: "POST",
    headers: { "content-type": "application/json", ...(bearer ? { authorization: "Bearer " + bearer } : {}) },
    body: JSON.stringify(body)
  });
  fixture.nextPublish = async () => {
    const [message] = await once(events, "publish", { signal: AbortSignal.timeout(8000) });
    return message;
  };
  return fixture;
}
