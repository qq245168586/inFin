import fs from "node:fs";
import { publicResourceReplacer } from "./public-resource-url.js";

/**
 * 读取 request buffer，把底层数据转成调用方可直接使用的结构。
 */
export async function readRequestBuffer(request) {
  const chunks = [];

  for await (const chunk of request) {
    chunks.push(chunk);
  }

  return chunks.length ? Buffer.concat(chunks) : Buffer.alloc(0);
}

/**
 * 读取 json body，把底层数据转成调用方可直接使用的结构。
 */
export async function readJsonBody(request) {
  const buffer = await readRequestBuffer(request);

  if (!buffer.length) {
    return null;
  }

  return JSON.parse(buffer.toString("utf8"));
}

/**
 * 封装 cors headers 的业务步骤，避免调用方依赖内部实现细节。
 */
function corsHeaders(extra = {}) {
  return {
    "Access-Control-Allow-Origin": "*",
    "Access-Control-Allow-Headers": "Content-Type, Authorization",
    "Access-Control-Allow-Methods": "GET,HEAD,POST,PUT,DELETE,OPTIONS",
    ...extra
  };
}

/**
 * 写入无响应体的状态和响应头，供缓存协商、重定向等场景复用。
 */
export function sendEmpty(response, statusCode, headers = {}) {
  response.writeHead(statusCode, corsHeaders(headers));
  response.end();
}

/**
 * 写入 json 响应，统一 HTTP 状态和响应头。
 */
export function sendJson(response, statusCode, payload) {
  response.writeHead(
    statusCode,
    corsHeaders({
      "Content-Type": "application/json; charset=utf-8"
    })
  );
  response.end(JSON.stringify(payload, publicResourceReplacer, 2));
}

/**
 * 写入 no content 响应，统一 HTTP 状态和响应头。
 */
export function sendNoContent(response) {
  response.writeHead(204, corsHeaders());
  response.end();
}

/**
 * 写入 buffer 响应，统一 HTTP 状态和响应头。
 */
export function sendBuffer(response, statusCode, buffer, contentType = "application/octet-stream") {
  response.writeHead(
    statusCode,
    corsHeaders({
      "Content-Type": contentType,
      "Content-Length": buffer.length
    })
  );
  response.end(buffer);
}

/**
 * 写入 file 响应，统一 HTTP 状态和响应头。
 */
export function sendFile(
  request,
  response,
  filePath,
  contentType = "application/octet-stream",
  options: { headers?: Record<string, string | number> } = {}
) {
  const stats = fs.statSync(filePath);
  const totalSize = stats.size;
  const rangeHeader = request.headers.range;
  const extraHeaders = options.headers || {};

  if (rangeHeader) {
    const match = typeof rangeHeader === "string" ? /^bytes=(\d*)-(\d*)$/.exec(rangeHeader) : null;
    const suffix = match && !match[1] && match[2] ? Number(match[2]) : null;
    const requestedEnd = match?.[2] ? Number(match[2]) : totalSize - 1;
    const start = suffix !== null ? Math.max(0, totalSize - suffix) : match?.[1] ? Number(match[1]) : NaN;
    // Bound the advertised length to bytes the stream can actually deliver.
    const end = suffix !== null ? totalSize - 1 : Math.min(requestedEnd, totalSize - 1);

    if (!match || !Number.isSafeInteger(start) || !Number.isSafeInteger(requestedEnd)
      || (suffix !== null && (!Number.isSafeInteger(suffix) || suffix <= 0))
      || start > end || start >= totalSize) {
      response.writeHead(
        416,
        corsHeaders({
          ...extraHeaders,
          "Content-Range": `bytes */${totalSize}`
        })
      );
      response.end();
      return;
    }

    response.writeHead(
      206,
      corsHeaders({
        ...extraHeaders,
        "Content-Type": contentType,
        "Accept-Ranges": "bytes",
        "Content-Length": end - start + 1,
        "Content-Range": `bytes ${start}-${end}/${totalSize}`
      })
    );

    if (request.method === "HEAD") {
      response.end();
      return;
    }

    fs.createReadStream(filePath, { start, end }).pipe(response);
    return;
  }

  response.writeHead(
    200,
    corsHeaders({
      ...extraHeaders,
      "Content-Type": contentType,
      "Accept-Ranges": "bytes",
      "Content-Length": totalSize
    })
  );

  if (request.method === "HEAD") {
    response.end();
    return;
  }

  fs.createReadStream(filePath).pipe(response);
}
