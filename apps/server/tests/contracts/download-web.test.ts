import { createHash } from "node:crypto";
import { mkdir, rename, symlink, unlink, utimes, writeFile } from "node:fs/promises";
import path from "node:path";
import { afterEach, beforeEach, expect, test } from "vitest";
import { startContractServer } from "../helpers/contract-server.ts";

let server: Awaited<ReturnType<typeof startContractServer>>;
beforeEach(async () => { server = await startContractServer(); });
afterEach(async () => { await server?.close(); });

async function list(stamp: number) {
  const response = await server.request(`/api/app-packages?platform=tv&_=${stamp}`, { cache: "no-store" });
  expect(response.status).toBe(200);
  expect(response.headers.get("content-type")).toContain("application/json");
  const { data } = await response.json();
  expect(Array.isArray(data.packages)).toBe(true);
  return data.packages;
}

const oldFile = "tv-v1.8.1.apk";
const latestFile = "TV 新版 #v1.8.2.apk";
const sha256 = (bytes: Buffer) => createHash("sha256").update(bytes).digest("hex");

async function addFile(filename: string, bytes: Buffer, time: string) {
  const target = path.join(server.root, "app-packages", filename);
  const date = new Date(time);
  await writeFile(target, bytes);
  await utimes(target, date, date);
  return target;
}

test("DW-01 anonymous first load can parse an empty TV package list", async () => {
  expect(await list(1)).toEqual([]);
});

test("DW-02 refresh discovers files and lists the latest TV version first with the card metadata", async () => {
  const old = Buffer.from([0x50, 0x4b, 0, 1]);
  const latest = Buffer.from([0x50, 0x4b, 0, 2, 255]);
  const oldTime = "2026-02-02T10:00:00.000Z";
  const newTime = "2026-02-04T10:00:00.000Z";
  await addFile(oldFile, old, oldTime);
  expect(await list(2)).toHaveLength(1);
  await addFile(latestFile, latest, newTime);
  await addFile("coach-2.0.0.apk", Buffer.from("coach-only"), "2026-02-05T10:00:00.000Z");
  const expected = [
    [latestFile, "1.8.2", latest, newTime],
    [oldFile, "1.8.1", old, oldTime]
  ] as const;
  const packages = await list(3);
  expect(packages).toHaveLength(expected.length);
  for (const [i, [filename, version, bytes, updateTime]] of expected.entries()) {
    expect(packages[i]).toMatchObject({
      platform: "tv", version, filename, label: "TV " + version, updateTime,
      checksum: sha256(bytes), sizeBytes: bytes.length, downloadPath: "/api/app-packages/files/" + encodeURIComponent(filename)
    });
  }
});

test("DW-03 anonymous download follows the encoded card URL and serves exactly the advertised bytes", async () => {
  const bytes = Buffer.from([80, 75, 0, 10, 127, 128, 255]);
  await addFile(latestFile, bytes, "2026-02-04T10:00:00.000Z");
  const [item] = await list(4);
  const fallback = "/api/app-packages/files/" + encodeURIComponent(item.filename);
  expect(item.downloadPath).toBe(fallback);
  const head = await server.request(item.downloadPath, {method: "HEAD"});
  expect(head.status).toBe(200);
  expect(head.headers.get("content-length")).toBe(String(bytes.length));
  expect(await head.text()).toBe("");
  const response = await server.request(item.downloadPath);
  expect(response.status).toBe(200);
  expect(response.headers.get("content-type")).toBe("application/vnd.android.package-archive");
  expect(response.headers.get("content-length")).toBe(String(item.sizeBytes));
  const received = Buffer.from(await response.arrayBuffer());
  expect(received).toEqual(bytes);
  expect(sha256(received)).toBe(item.checksum);
});

test("DW-04 withdrawn APK returns 404 and disappears on the next anonymous refresh", async () => {
  const file = await addFile(oldFile, Buffer.from([80, 75]), "2026-02-02T10:00:00.000Z");
  const [item] = await list(5);
  await unlink(file);
  const response = await server.request(item.downloadPath);
  expect(response.status).toBe(404);
  expect(await response.json()).toEqual({ message: "安装包不存在。" });
  expect(await list(6)).toEqual([]);
});

test.each(["GET", "HEAD"])("DW-SECURITY %s rejects encoded traversal and malformed filenames", async method => {
  await writeFile(path.join(server.root, "outside.apk"), "outside-sentinel");
  for (const filename of ["..%2Foutside.apk", "..%5Coutside.apk", "%2Foutside.apk", "%00.apk", "%", "%C0%AF", "nested%2Ffile.apk"]) {
    const response = await server.request("/api/app-packages/files/" + filename, {method});
    expect(response.status, filename).toBe(404);
    expect(await response.text()).not.toContain("outside-sentinel");
  }
});

test.each(["GET", "HEAD"])("DW-SECURITY %s rejects symlinks, directories and a symlinked package root", async method => {
  const root = path.join(server.root, "app-packages");
  const outside = path.join(server.root, "app-packages-sibling");
  await mkdir(outside);
  await writeFile(path.join(outside, "outside.apk"), "outside-sentinel");
  await writeFile(path.join(root, "inside.apk"), "inside");
  await symlink(path.join(outside, "outside.apk"), path.join(root, "external.apk"));
  await symlink(path.join(root, "inside.apk"), path.join(root, "internal.apk"));
  await symlink(path.join(outside, "missing.apk"), path.join(root, "dangling.apk"));
  await mkdir(path.join(root, "directory.apk"));
  for (const name of ["external.apk", "internal.apk", "dangling.apk", "directory.apk"]) {
    const response = await server.request("/api/app-packages/files/" + name, {method});
    expect(response.status, name).toBe(404);
    expect(await response.text()).not.toContain("outside-sentinel");
  }
  await rename(root, root + "-original");
  await symlink(outside, root);
  const response = await server.request("/api/app-packages/files/outside.apk", {method});
  expect(response.status).toBe(404);
  expect(await response.text()).not.toContain("outside-sentinel");
});

test.each(["GET", "HEAD"])("DW-SECURITY %s preserves single decoding, Unicode and byte ranges", async method => {
  const filename = "TV # 100% %2F.apk";
  const bytes = Buffer.from("package-range-fixture");
  await addFile(filename, bytes, "2026-02-04T10:00:00.000Z");
  const url = "/api/app-packages/files/" + encodeURIComponent(filename);
  for (const range of [undefined, "bytes=2-5", "bytes=2-", "bytes=-4"]) {
    const response = await server.request(url, {method, headers: range ? {Range:range} : {}});
    const expected = range === "bytes=2-5" ? bytes.subarray(2,6) : range === "bytes=2-" ? bytes.subarray(2)
      : range === "bytes=-4" ? bytes.subarray(-4) : bytes;
    expect(response.status).toBe(range ? 206 : 200);
    expect(response.headers.get("content-length")).toBe(String(expected.length));
    expect(Buffer.from(await response.arrayBuffer())).toEqual(method === "HEAD" ? Buffer.alloc(0) : expected);
  }
  const invalid = await server.request(url, {method, headers:{Range:"bytes=999-"}});
  expect(invalid.status).toBe(416);
  expect(invalid.headers.get("content-range")).toBe("bytes */" + bytes.length);
  expect(await invalid.text()).toBe("");
});
