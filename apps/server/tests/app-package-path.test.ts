import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { openAppPackageFile } from "../src/services/app-package-path.ts";

let directory: string;
let root: string;
beforeEach(() => {
  directory = fs.mkdtempSync(path.join(os.tmpdir(), "infini-apk-path-"));
  root = path.join(directory, "packages");
  fs.mkdirSync(root);
});
afterEach(() => {
  vi.restoreAllMocks();
  fs.rmSync(directory, {recursive:true, force:true});
});

test("rejects empty names, root paths, dot entries, separators and malformed encoding", () => {
  for (const name of ["", ".", "..", "%2e%2e", "a/b.apk", "a%5Cb.apk", "%00", "%", "%FF"]) {
    expect(openAppPackageFile(root, name), name).toBeNull();
  }
  expect(openAppPackageFile(path.parse(root).root, "anything.apk")).toBeNull();
  expect(openAppPackageFile(path.join(directory, "missing"), "anything.apk")).toBeNull();
});

test("pins the verified file descriptor even when its path is replaced with a symlink", () => {
  const target = path.join(root, "package.apk");
  fs.writeFileSync(target, "original");
  const file = openAppPackageFile(root, "package.apk");
  expect(file).not.toBeNull();
  try {
    fs.renameSync(target, target + ".old");
    const outside = path.join(directory, "outside.apk");
    fs.writeFileSync(outside, "outside");
    fs.symlinkSync(outside, target);
    expect(fs.readFileSync(file!.fd, "utf8")).toBe("original");
  } finally { if (file) fs.closeSync(file.fd); }
});

test("refuses a symlink substituted immediately before open", () => {
  const target = path.join(root, "package.apk");
  const outside = path.join(directory, "outside.apk");
  fs.writeFileSync(target, "original");
  fs.writeFileSync(outside, "outside");
  const open = fs.openSync;
  vi.spyOn(fs, "openSync").mockImplementationOnce((...args) => {
    fs.unlinkSync(target);
    fs.symlinkSync(outside, target);
    return open(...args);
  });
  expect(openAppPackageFile(root, "package.apk")).toBeNull();
});
