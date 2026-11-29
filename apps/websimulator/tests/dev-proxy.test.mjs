import assert from "node:assert/strict";
import { createServer as createHttpServer } from "node:http";
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { test } from "node:test";
import { createServer, loadConfigFromFile } from "vite";

test("SIM-DEV-HTTP-01 actual dev proxy streams media and strips application identity from OSS requests", async () => {
  const root = fileURLToPath(new URL("../", import.meta.url));
  const bytes = await readFile(new URL("./fixtures/downloadable.mp4", import.meta.url));
  const requests = [];
  const upstream = createHttpServer((req, res) => {
    requests.push({ path: req.url, headers: req.headers });
    res.writeHead(200, { "Content-Type": "video/mp4", "Content-Length": bytes.length });
    res.end(bytes);
  });
  let vite;
  try {
    await new Promise(resolve => upstream.listen(0, "127.0.0.1", resolve));
    const target = `http://127.0.0.1:${upstream.address().port}`;
    const loaded = await loadConfigFromFile({ command: "serve", mode: "test" }, `${root}vite.config.ts`);
    // Exercise the real rewrite/header hooks, replacing all upstreams with loopback only.
    const proxy = Object.fromEntries(Object.entries(loaded.config.server.proxy).map(([key, value]) => [key, { ...value, target }]));
    vite = await createServer({ ...loaded.config, root, configFile: false, cacheDir: `${root}outputs/proxy-cache`,
      optimizeDeps: { noDiscovery: true, include: [] },
      server: { ...loaded.config.server, proxy, host: "127.0.0.1", port: 0, watch: null, ws: false } });
    await vite.listen();
    const origin = `http://127.0.0.1:${vite.httpServer.address().port}`;
    for (const path of ["/media/downloadable.mp4", "/simulator-media/oss-shanghai/downloadable.mp4?Signature=fixture"]) {
      const response = await fetch(origin + path, { headers: {
        Authorization: "Session fixture", Cookie: "fixture=private", "X-Infini-Client": "course-web", "X-Infini-Session": "fixture"
      } });
      assert.equal(response.status, 200);
      assert.equal(response.headers.get("content-type"), "video/mp4");
      assert.deepEqual(Buffer.from(await response.arrayBuffer()), bytes);
    }
    assert.equal(requests[0].path, "/api/media/downloadable.mp4");
    assert.equal(requests[1].path, "/downloadable.mp4?Signature=fixture");
    for (const key of ["authorization", "cookie", "x-infini-client", "x-infini-session"]) assert.equal(requests[1].headers[key], undefined);
  } finally {
    await vite?.close();
    upstream.closeAllConnections();
    await new Promise(resolve => upstream.close(resolve));
  }
});
