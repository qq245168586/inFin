import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { createServer as createHttpServer } from "node:http";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { createServer } from "vite";

// Resolve an installed Playwright runtime; never download a browser from a test.
const { chromium } = await import(process.env.PLAYWRIGHT_MODULE_PATH || "playwright");
const root = fileURLToPath(new URL("../", import.meta.url));
const startedAt = new Date().toISOString();
const output = new URL(`../outputs/browser-download/${startedAt.replaceAll(":", "-")}/`, import.meta.url);
await mkdir(output, { recursive: true });
const bytes = await readFile(new URL("./fixtures/downloadable.mp4", import.meta.url));
const session = { access_token: "fixture-public-session", token_type: "Session" };
const requests = [];
const results = [];
const manifest = {
  startedAt, passed: false, scope: "loopback HTTP fixtures and actual simulator page; not production",
  fixtureBytes: bytes.length, fixtureSha256: createHash("sha256").update(bytes).digest("hex"),
  sourceSha256: Object.fromEntries(await Promise.all([
    "src/api.ts", "src/browserSession.ts", "src/diagnostics.ts", "src/mediaCache.ts",
    "src/playback.ts", "src/runtime.ts", "src/WebSimulatorApp.tsx", "src/simulator-main.tsx",
    "src/websimulator.css", "tests/browser-download.mjs"
  ].map(async file => [file, createHash("sha256").update(await readFile(new URL(`../${file}`, import.meta.url))).digest("hex")])))
};
await writeFile(new URL("manifest.json", output), JSON.stringify(manifest, null, 2));
let activeUrl = "/media/downloadable.mp4", expired = true, returnHtml = false;

function payload() {
  const screens = [1, 2, 3].map(screenIndex => ({ screenIndex, layout: "STATIONS", rowLayouts: [1],
    videoCards: [{ actionId: "1", actionName: "Local fixture", stationNumber: "1" }] }));
  return { courses: [{ id: 101, name: "Local media acceptance", version: 1, script: {
    sections: { warmup: { items: [] }, cooldown: { items: [] } },
    training: { videoGroups: [{ id: "g", screenCount: 3, screens }],
      pods: [{ id: "p", videoGroupId: "g", stationFlow: "NORMAL", ending: "FINISH", endingSeconds: 0,
        screens: [1, 2, 3].map(screenIndex => ({ screenIndex, loopCount: 1, stationRestSeconds: 0,
          setConfigs: [{ workSeconds: 10, restSeconds: 0 }] })) }] }
  } }], actions: [{ id: 1, name: "Local fixture", media: { url: activeUrl } }] };
}

function fixture(req, res, next) {
  const url = new URL(req.url, "http://fixture.test");
  if (!url.pathname.startsWith("/infini/api/") && !url.pathname.startsWith("/infini/media/") &&
      !url.pathname.startsWith("/infini/simulator-media/")) return next();
  requests.push({ path: url.pathname, cookie: Boolean(req.headers.cookie),
    client: req.headers["x-infini-client"] || "", session: req.headers["x-infini-session"] || "" });
  const json = (status, value) => { res.writeHead(status, { "Content-Type": "application/json" }); res.end(JSON.stringify(value)); };
  if (url.pathname.startsWith("/infini/api/")) {
    if (!req.headers.cookie?.includes("fixture_session=ok") || req.headers["x-infini-client"] !== "course-web" ||
        req.headers["x-infini-session"] !== session.access_token) return json(401, { code: "SESSION_EXPIRED" });
    if (url.pathname.endsWith("/refresh")) { expired = false; return json(200, { data: session }); }
    if (url.pathname.endsWith("/meta")) return expired ? json(401, { code: "ACCESS_EXPIRED" }) : json(200, payload());
    if (url.pathname.endsWith("/diagnostics")) return json(201, { data: { accepted: true } });
  }
  if (returnHtml) { res.writeHead(200, { "Content-Type": "text/html" }); return res.end("<html>fallback</html>".repeat(100)); }
  res.writeHead(200, { "Content-Type": "video/mp4", "Content-Length": bytes.length });
  res.end(bytes);
}

const vite = await createServer({
  root, configFile: false, base: "/infini/course/simulator/", cacheDir: `${root}outputs/browser-cache`,
  define: { "import.meta.env.VITE_API_BASE_PATH": JSON.stringify("/infini") },
  server: { middlewareMode: true, watch: null, ws: false },
  plugins: [{ name: "local-media-acceptance", configureServer(server) { server.middlewares.use(fixture); } }]
});
const server = createHttpServer(vite.middlewares);
let browser;
try {
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  const origin = `http://127.0.0.1:${server.address().port}`;
  browser = await chromium.launch({ headless: true,
    ...(process.env.CHROME_EXECUTABLE ? { executablePath: process.env.CHROME_EXECUTABLE } : {}) });
  manifest.browserVersion = browser.version();
  for (const [name, url] of [
    ["root-media", "/media/downloadable.mp4"],
    ["authenticated-media", "/api/media/downloadable.mp4"],
    ["signed-oss", "https://console-background.oss-cn-shanghai.aliyuncs.com/downloadable.mp4?Signature=fixture-signature"]
  ]) {
    activeUrl = url; expired = true; requests.length = 0;
    const context = await browser.newContext({ viewport: { width: 1440, height: 1000 } });
    try {
      await context.route("**/*", route => new URL(route.request().url()).origin === origin ? route.continue() : route.abort());
      await context.addCookies([{ name: "fixture_session", value: "ok", url: origin, httpOnly: true }]);
      await context.addInitScript(value => localStorage.setItem("infini-course-web-session-v2", JSON.stringify(value)), session);
      const page = await context.newPage();
      await page.goto(`${origin}/infini/course/simulator/?courseId=101`);
      const preview = page.getByRole("button", { name: "预览", exact: true });
      await preview.waitFor();
      await page.waitForFunction(() => !document.querySelector(".sim-controls button")?.disabled, null, { timeout: 15000 }).catch(async error => {
        const detail = await page.locator(".sim-message-panel").textContent();
        await writeFile(new URL(`${name}-failure.json`, output), JSON.stringify({ detail, requests }, null, 2));
        await page.screenshot({ path: fileURLToPath(new URL(`${name}-failure.png`, output)), fullPage: true });
        console.error(detail);
        throw error;
      });
      await preview.click();
      await page.waitForFunction(() => document.querySelectorAll("video").length === 3 &&
        [...document.querySelectorAll("video")].every(v => v.readyState >= 2 && v.videoWidth > 0 && v.currentTime > 0), null, { timeout: 15000 });
      const decoded = await page.evaluate(async () => Promise.all([...document.querySelectorAll("video")].map(async v => {
        const canvas = document.createElement("canvas"); canvas.width = 64; canvas.height = 64;
        const ctx = canvas.getContext("2d"); ctx.drawImage(v, 0, 0, 64, 64);
        const pixels = ctx.getImageData(0, 0, 64, 64).data;
        const data = await (await fetch(v.currentSrc)).arrayBuffer();
        const sha256 = [...new Uint8Array(await crypto.subtle.digest("SHA-256", data))]
          .map(value => value.toString(16).padStart(2, "0")).join("");
        return { blob: v.currentSrc.startsWith("blob:"), source: v.currentSrc,
          bytes: data.byteLength, sha256, readyState: v.readyState, currentTime: v.currentTime,
          duration: v.duration, decodedFrames: v.getVideoPlaybackQuality().totalVideoFrames,
          width: v.videoWidth, height: v.videoHeight,
          colored: pixels.some((value, i) => i % 4 !== 3 && value > 30) };
      })));
      assert.ok(decoded.every(v => v.blob && v.width === 64 && v.height === 64 && v.colored &&
        v.bytes === manifest.fixtureBytes && v.sha256 === manifest.fixtureSha256 &&
        v.readyState >= 2 && v.currentTime > 0 && v.decodedFrames > 0));
      const downloads = requests.filter(r => r.path.endsWith("downloadable.mp4"));
      assert.equal(downloads.length, 1, "duplicate media references must download once");
      assert.equal(downloads[0].cookie, name === "authenticated-media");
      assert.equal(downloads[0].client, name === "authenticated-media" ? "course-web" : "");
      assert.equal(requests.filter(r => r.path.endsWith("/refresh")).length, 1);
      const log = await page.evaluate(() => JSON.stringify(window.__infiniSimulatorMediaLog));
      assert.equal(log.includes("fixture-signature"), false);
      await page.screenshot({ path: fileURLToPath(new URL(`${name}-desktop.png`, output)), fullPage: true });
      await page.setViewportSize({ width: 390, height: 844 });
      await page.screenshot({ path: fileURLToPath(new URL(`${name}-mobile.png`, output)), fullPage: true });
      results.push({ case: name, passed: true, decoded, downloadCount: downloads.length,
        screenshots: [`${name}-desktop.png`, `${name}-mobile.png`] });
    } finally { await context.close(); }
  }
  activeUrl = "/media/downloadable.mp4"; expired = false; returnHtml = true;
  const context = await browser.newContext();
  try {
    await context.route("**/*", route => new URL(route.request().url()).origin === origin ? route.continue() : route.abort());
    await context.addCookies([{ name: "fixture_session", value: "ok", url: origin, httpOnly: true }]);
    await context.addInitScript(value => localStorage.setItem("infini-course-web-session-v2", JSON.stringify(value)), session);
    const page = await context.newPage();
    await page.goto(`${origin}/infini/course/simulator/?courseId=101`);
    await page.waitForFunction(() => document.querySelector(".media-cache-status.is-failed"));
    assert.equal(await page.getByRole("button", { name: "开始课程", exact: true }).isDisabled(), true);
    assert.equal(await page.locator("video").count(), 0);
    results.push({ case: "html-fallback-blocks-playback", passed: true });
  } finally { await context.close(); }
  await writeFile(new URL("results.json", output), JSON.stringify(results, null, 2));
  await writeFile(new URL("manifest.json", output), JSON.stringify({ ...manifest, passed: true,
    finishedAt: new Date().toISOString(), passedCases: results.length, resultsFile: "results.json" }, null, 2));
  console.log(`Browser acceptance: ${results.length}/4 passed; ${fileURLToPath(output)}`);
} catch (error) {
  await writeFile(new URL("manifest.json", output), JSON.stringify({ ...manifest,
    finishedAt: new Date().toISOString(), error: error.message, completedCases: results }, null, 2));
  throw error;
} finally {
  await browser?.close();
  await vite.close();
  server.closeAllConnections();
  await new Promise(resolve => server.close(resolve));
}
