import fs from "node:fs";
import { randomUUID } from "node:crypto";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { recordReplay } from "../../scripts/contracts/replay-coverage.mjs";
import { vi } from "vitest";
import { createMockDatabaseState } from "../fixtures/mock-db.ts";
import { createIsolatedDataRoot } from "./store.ts";

async function listen(server: Server) {
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      server.off("error", reject);
      resolve();
    });
  });
  return "http://127.0.0.1:" + (server.address() as AddressInfo).port;
}

async function stop(server?: Server) {
  if (!server?.listening) return;
  await new Promise<void>((resolve, reject) => {
    server.close(error => error ? reject(error) : resolve());
    server.closeAllConnections();
  });
}

export async function startContractServer(state = createMockDatabaseState()) {
  const root = createIsolatedDataRoot("contract-http", state);
  // Prevent the legacy first-run importer from copying assets/backups from a developer checkout.
  for (const directory of ["media", "backups"]) fs.writeFileSync(root + "/" + directory + "/.fixture", "");
  const published: {path: string; body: unknown}[] = [];
  const gatewayToken = randomUUID();
  const gateway = createServer(async (req, res) => {
    if (req.headers.authorization !== `Bearer ${gatewayToken}`) {
      res.writeHead(401).end();
      return;
    }
    const parts = [];
    for await (const chunk of req) parts.push(chunk);
    const path = req.url || "";
    if (req.method !== "POST" || !["/tv/control", "/tv/session", "/publish"].includes(path)) {
      res.writeHead(404).end();
      return;
    }
    const body = JSON.parse(Buffer.concat(parts).toString() || "{}");
    published.push({ path, body });
    res.writeHead(200, {"content-type": "application/json"}).end(JSON.stringify({ok:true, topic:body.topic, payload:body.payload}));
  });
  const previous = new Map<string, string | undefined>();
  let api: Server | undefined;
  async function close() {
    await Promise.all([stop(api), stop(gateway)]);
    for (const [name, value] of previous) {
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    }
    fs.rmSync(root, {recursive: true, force: true});
  }
  try {
    const settings = {
      INFINI_DATA_ROOT: root, MQTT_CLIENT_HTTP_URL: await listen(gateway), MQTT_CLIENT_FALLBACK_DIRECT: "0",
      MQTT_CLIENT_HTTP_TOKEN: gatewayToken, MQTT_USERNAME: "contract-fixture", MQTT_PASSWORD: randomUUID(),
      MQTT_URL: "mqtt://127.0.0.1:1", MQTT_WSS_URL: "ws://127.0.0.1:1", OSS_BUCKET: "", OSS_ENDPOINT: "",
      OSS_ACCESS_KEY_ID: "", OSS_ACCESS_KEY_SECRET: ""
    };
    for (const [name,value] of Object.entries(settings)) {
      previous.set(name, process.env[name]);
      process.env[name] = value;
    }
    vi.resetModules();
    const { handleCompatRequest } = await import("../../src/interfaces/http/compat-request-handler.ts");
    api = createServer((req, res) => {
      if (process.env.INFINI_CONTRACT_TRACE_DIR) {
        res.on("finish", () => recordReplay(req.method, new URL(req.url || "/", "http://fixture").pathname, res.statusCode));
      }
      void handleCompatRequest(req, res);
    });
    const baseURL = await listen(api);
    function request(path: string, init?: RequestInit) {
      const url = new URL(path, baseURL);
      if (url.origin !== baseURL) throw new Error("Contract requests must stay on the fixture server");
      return fetch(url, {...init, redirect: "manual"});
    }
    return {baseURL, root, published, request, close};
  } catch (error) {
    await close();
    throw error;
  }
}
