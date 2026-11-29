import assert from "node:assert/strict";
import { after, afterEach, before, beforeEach, mock, test } from "node:test";
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { createServer } from "vite";

const root = fileURLToPath(new URL("../", import.meta.url));
const video = await readFile(new URL("./fixtures/downloadable.mp4", import.meta.url));
let vite, runtime, playback, cache, api, config;
let created, revoked;
const session = { access_token: "fixture-public-session", token_type: "Session" };

before(async () => {
  vite = await createServer({
    root, configFile: false, cacheDir: `${root}outputs/test-cache`, appType: "custom",
    optimizeDeps: { noDiscovery: true, include: [] },
    define: { "import.meta.env.VITE_API_BASE_PATH": JSON.stringify("/infini") },
    server: { middlewareMode: true, watch: null, ws: false }
  });
  runtime = await vite.ssrLoadModule("/src/runtime.ts");
  playback = await vite.ssrLoadModule("/src/playback.ts");
  cache = await vite.ssrLoadModule("/src/mediaCache.ts");
  api = await vite.ssrLoadModule("/src/api.ts");
  config = (await vite.ssrLoadModule("/vite.config.ts")).default({ command: "serve" });
});
after(async () => { await vite?.close(); });
beforeEach(() => {
  const values = new Map([["infini-course-web-session-v2", JSON.stringify(session)]]);
  globalThis.localStorage = {
    getItem: key => values.get(key) ?? null,
    setItem: (key, value) => values.set(key, value),
    removeItem: key => values.delete(key)
  };
  globalThis.location = new URL("https://preview.test/infini/course/simulator/?courseId=101");
  globalThis.window = Object.assign(new EventTarget(), { location, localStorage });
  created = []; revoked = [];
  mock.method(URL, "createObjectURL", blob => { created.push(blob); return `blob:fixture-${created.length}`; });
  mock.method(URL, "revokeObjectURL", url => revoked.push(url));
  for (const method of ["info", "error", "warn"]) mock.method(console, method, () => {});
});
afterEach(() => {
  mock.restoreAll();
  delete globalThis.window; delete globalThis.location; delete globalThis.localStorage;
});

function course(url = "/media/downloadable.mp4") {
  const item = { actionId: "1", actionName: "Local fixture", mediaUrl: url, seconds: 2 };
  return { id: 101, name: "Local fixture", script: {
    sections: { warmup: { items: [{ ...item }] }, cooldown: { items: [{ ...item }] } },
    training: { videoGroups: [{ id: "g", screens: [{ screenIndex: 1, videoCards: [{ ...item }] }] }] }
  } };
}
const media = () => new Response(video, { headers: { "Content-Type": "video/mp4", "Content-Length": String(video.length) } });

test("SIM-URL-01 root media paths use the production prefix exactly once", () => {
  assert.equal(runtime.resolvePublicUrl("/media/downloadable.mp4?version=1"), "/infini/media/downloadable.mp4?version=1");
  assert.equal(runtime.resolvePublicUrl("/infini/media/downloadable.mp4"), "/infini/media/downloadable.mp4");
  assert.equal(runtime.resolvePublicUrl("/api/media/downloadable.mp4"), "/infini/api/media/downloadable.mp4");
});

test("SIM-URL-02 scheme-relative legacy resources use the same migration mapping", () => {
  const resolved = playback.withResolvedMedia(course("//api.infintraining.work/media/downloadable.mp4"), []);
  assert.equal(resolved.script.sections.warmup.items[0].mediaUrl, "/infini/media/downloadable.mp4");
});

test("SIM-URL-03 external signed URLs and already cached blobs stay unchanged", () => {
  const signed = "https://cdn.example.test/a.mp4?Signature=fixture";
  assert.equal(runtime.resolvePublicUrl(signed), signed);
  assert.equal(playback.withResolvedMedia(course("blob:already-cached"), []).script.sections.warmup.items[0].mediaUrl, "blob:already-cached");
});

test("SIM-DOWNLOAD-01 full preparation resolves, deduplicates, downloads and replaces every media reference", async () => {
  const original = course();
  const seen = [];
  mock.method(globalThis, "fetch", async (url, options) => {
    seen.push({ url, options });
    if (url === "/infini/media/downloadable.mp4") return media();
    return new Response("<html>not a media route</html>".repeat(100), { headers: { "Content-Type": "text/html" } });
  });
  const statuses = [];
  const result = await cache.cacheCourseMedia(playback.withResolvedMedia(original, []), { onProgress: p => statuses.push(p.status) });
  assert.equal(seen.length, 1);
  assert.equal(seen[0].options.credentials, "omit");
  assert.equal(new Headers(seen[0].options.headers).has("X-Infini-Session"), false);
  assert.deepEqual(Buffer.from(await created[0].arrayBuffer()), video);
  assert.deepEqual(cache.collectCourseMediaResources(result.course), []);
  assert.equal(result.course.script.sections.cooldown.items[0].mediaUrl, "blob:fixture-1");
  assert.equal(result.course.script.training.videoGroups[0].screens[0].videoCards[0].mediaUrl, "blob:fixture-1");
  assert.equal(original.script.sections.warmup.items[0].mediaUrl, "/media/downloadable.mp4");
  assert.equal(statuses.at(-1), "ready");
  cache.revokeCachedObjectUrls(result.objectUrls);
  assert.deepEqual(revoked, ["blob:fixture-1"]);
});

test("SIM-AUTH-FLOW-01 API media renews an expired lease and retries with course identity", async () => {
  const requests = [];
  let first = true;
  mock.method(globalThis, "fetch", async (url, options) => {
    requests.push({ url, options });
    assert.equal(options.credentials, "same-origin");
    assert.equal(new Headers(options.headers).get("X-Infini-Client"), "course-web");
    assert.equal(new Headers(options.headers).get("X-Infini-Session"), session.access_token);
    if (url.endsWith("/refresh")) return Response.json({ data: session });
    if (first) { first = false; return Response.json({ code: "ACCESS_EXPIRED" }, { status: 401 }); }
    return media();
  });
  const result = await cache.cacheCourseMedia(playback.withResolvedMedia(course("/api/media/downloadable.mp4"), []));
  assert.equal(result.objectUrls.length, 1);
  assert.deepEqual(requests.map(r => r.url), ["/infini/api/media/downloadable.mp4", "/infini/api/browser-auth/course-web/refresh", "/infini/api/media/downloadable.mp4"]);
});

test("SIM-OSS-01 fixed-bucket proxy preserves the signed request but exposes no credentials in diagnostics", async () => {
  const source = "https://console-background.oss-cn-shanghai.aliyuncs.com/folder/a.mp4?Signature=fixture-signature";
  let requested;
  mock.method(globalThis, "fetch", async (url, options) => {
    requested = url;
    assert.equal(options.credentials, "omit");
    for (const header of ["Authorization", "X-Infini-Client", "X-Infini-Session"]) assert.equal(new Headers(options.headers).has(header), false);
    return media();
  });
  await cache.cacheCourseMedia(course(source));
  assert.equal(requested, "/infini/simulator-media/oss-shanghai/folder/a.mp4?Signature=fixture-signature");
  assert.equal(JSON.stringify(window.__infiniSimulatorMediaLog).includes("fixture-signature"), false);
});

test("SIM-DOWNLOAD-02 an unsolicited partial response cannot become a complete cached video", async () => {
  localStorage.removeItem("infini-course-web-session-v2");
  mock.method(globalThis, "fetch", async () => new Response(video, { status: 206,
    headers: { "Content-Type": "video/mp4", "Content-Range": `bytes 0-${video.length - 1}/${video.length * 2}` } }));
  await assert.rejects(() => api.requestBlobWithMeta("/api/media/downloadable.mp4"), /完整|partial/i);
});

test("SIM-DOWNLOAD-03 HTML fallback and HTTP errors never produce playable blob URLs", async () => {
  localStorage.removeItem("infini-course-web-session-v2");
  for (const status of [200, 404]) {
    mock.method(globalThis, "fetch", async () => new Response("<html>fallback</html>".repeat(100), { status, headers: { "Content-Type": "text/html" } }));
    await assert.rejects(() => cache.cacheCourseMedia(course("/api/media/missing.mp4")));
  }
  assert.equal(created.length, 0);
});

test("SIM-CACHE-01 failure revokes downloads that completed in the same batch", async () => {
  localStorage.removeItem("infini-course-web-session-v2");
  const original = course("/api/media/ok.mp4");
  original.script.sections.cooldown.items[0].mediaUrl = "/api/media/missing.mp4";
  mock.method(globalThis, "fetch", async url => {
    if (url.endsWith("ok.mp4")) return media();
    await new Promise(resolve => setTimeout(resolve, 20));
    return new Response("missing", { status: 404 });
  });
  await assert.rejects(() => cache.cacheCourseMedia(original));
  assert.equal(created.length, 1);
  assert.deepEqual(revoked, ["blob:fixture-1"]);
});

test("SIM-DEV-01 dev media routes reach media handlers instead of Vite HTML fallback", () => {
  const oss = config.server.proxy["/simulator-media/oss-shanghai/"];
  assert.ok(oss, "missing fixed OSS development proxy");
  assert.equal(oss.target, "https://console-background.oss-cn-shanghai.aliyuncs.com");
  assert.equal(oss.rewrite("/simulator-media/oss-shanghai/a.mp4?Signature=fixture"), "/a.mp4?Signature=fixture");
  const local = config.server.proxy["/media/"];
  assert.ok(local, "missing local media development proxy");
  assert.equal(local.rewrite("/media/a.mp4"), "/api/media/a.mp4");
});

test("SIM-CACHE-02 the first HTTP failure aborts stalled sibling downloads without losing its cause", async () => {
  localStorage.removeItem("infini-course-web-session-v2");
  const original = course("/api/media/missing.mp4");
  original.script.sections.cooldown.items[0].mediaUrl = "/api/media/stalled.mp4";
  const caller = new AbortController();
  let siblingAborted = false, timer;
  mock.method(globalThis, "fetch", async (url, options) => {
    if (url.endsWith("missing.mp4")) return new Response("fixture missing", { status: 404 });
    return new Promise((resolve, reject) => options.signal.addEventListener("abort", () => {
      siblingAborted = true;
      reject(new DOMException("cancel", "AbortError"));
    }, { once: true }));
  });
  const downloading = cache.cacheCourseMedia(original, { signal: caller.signal });
  try {
    const outcome = await Promise.race([
      downloading.then(() => "unexpected success", error => error),
      new Promise(resolve => { timer = setTimeout(() => resolve("still waiting"), 100); })
    ]);
    assert.notEqual(outcome, "still waiting", "a failed batch is still waiting for an unrelated stalled response");
    assert.match(outcome.message, /fixture missing/);
    assert.equal(siblingAborted, true);
    assert.equal(caller.signal.aborted, false, "do not abort a caller-owned controller");
  } finally {
    clearTimeout(timer);
    caller.abort();
    await downloading.catch(() => {});
  }
});
