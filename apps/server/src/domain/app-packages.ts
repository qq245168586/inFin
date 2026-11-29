import { sortByNewest } from "../utils/record-order.js";

export function normalizeAppPlatform(value: unknown, fallback = "tv") {
  const text = typeof value === "string" ? value.trim().toLowerCase() : "";
  if (text === "tv" || text === "coach") return text;
  return fallback === "coach" ? "coach" : "tv";
}

export function buildAppPackageDownloadPath(filename = "") {
  return "/api/app-packages/files/" + encodeURIComponent(filename);
}

export function serializeAppPackage(record: Record<string, any>) {
  return JSON.parse(JSON.stringify({...record, downloadPath: buildAppPackageDownloadPath(record.filename)}));
}

export function listPackageRecords(records: Record<string, any>[], platform = "") {
  const filter = typeof platform === "string" && platform.trim() ? normalizeAppPlatform(platform) : "";
  return sortByNewest(records.filter(record => !filter || record.platform === filter)).map(serializeAppPackage);
}
