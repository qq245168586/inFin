import fs from "node:fs";
import path from "node:path";
import type { IncomingMessage, ServerResponse } from "node:http";
import { sendEmpty } from "../utils/http.js";

/** Decode once and open a regular, non-symlink child of the configured package directory. */
export function openAppPackageFile(root: string, encodedName: string): {fd: number; stats: fs.Stats} | null {
  let fd: number | undefined;
  try {
    const name = decodeURIComponent(encodedName);
    if (!name || name === "." || name === ".." || /[\x00-\x1f\x7f/\\]/.test(name)
        || path.basename(name) !== name) return null;
    const resolvedRoot = path.resolve(root);
    if (resolvedRoot === path.parse(resolvedRoot).root) return null;
    const rootStats = fs.lstatSync(resolvedRoot);
    if (!rootStats.isDirectory()) return null;
    const realRoot = fs.realpathSync(resolvedRoot);
    const target = path.resolve(realRoot, name);
    if (path.dirname(target) !== realRoot) return null;
    const before = fs.lstatSync(target);
    if (!before.isFile() || fs.realpathSync(target) !== target) return null;
    fd = fs.openSync(target, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW | fs.constants.O_NONBLOCK);
    const stats = fs.fstatSync(fd);
    const currentRoot = fs.lstatSync(resolvedRoot);
    if (!stats.isFile() || stats.dev !== before.dev || stats.ino !== before.ino
        || !currentRoot.isDirectory() || currentRoot.dev !== rootStats.dev || currentRoot.ino !== rootStats.ino
        || fs.realpathSync(resolvedRoot) !== realRoot) {
      fs.closeSync(fd);
      return null;
    }
    return {fd, stats};
  } catch {
    if (fd !== undefined) fs.closeSync(fd);
    return null;
  }
}

/** Stream the checked descriptor, never reopen the pathname after checking its boundary. */
export function sendAppPackageFile(request: IncomingMessage, response: ServerResponse, root: string, encodedName: string) {
  const file = openAppPackageFile(root, encodedName);
  if (!file) return false;
  let streamOwnsDescriptor = false;
  try {
    const total = file.stats.size;
    let start = 0, end = total - 1;
    const range = request.headers.range;
    if (range) {
      const match = /^bytes=(\d*)-(\d*)$/.exec(range);
      if (match && (match[1] || match[2])) {
        if (match[1]) {
          start = Number(match[1]);
          end = match[2] ? Math.min(Number(match[2]), total - 1) : total - 1;
        } else {
          const suffix = Number(match[2]);
          start = Number.isSafeInteger(suffix) && suffix > 0 ? Math.max(0, total - suffix) : total;
        }
      } else start = total;
      if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start >= total || start > end) {
        sendEmpty(response, 416, {"Content-Range":"bytes */" + total});
        return true;
      }
    }
    const headers = {
      "Content-Type":"application/vnd.android.package-archive",
      "Content-Length":range ? end - start + 1 : total,
      "Accept-Ranges":"bytes",
      ...(range ? {"Content-Range":`bytes ${start}-${end}/${total}`} : {})
    };
    const status = range ? 206 : 200;
    if (request.method === "HEAD" || !total) {
      sendEmpty(response, status, headers);
      return true;
    }
    response.writeHead(status, {
      "Access-Control-Allow-Origin":"*",
      "Access-Control-Allow-Headers":"Content-Type, Authorization",
      "Access-Control-Allow-Methods":"GET,HEAD,POST,PUT,DELETE,OPTIONS",
      ...headers
    });
    const stream = fs.createReadStream("", {fd:file.fd, autoClose:true, start, end});
    streamOwnsDescriptor = true;
    const disconnected = () => stream.destroy();
    response.once("close", disconnected);
    stream.once("close", () => response.off("close", disconnected));
    stream.once("error", () => response.destroy());
    stream.pipe(response);
    return true;
  } finally {
    if (!streamOwnsDescriptor) fs.closeSync(file.fd);
  }
}
