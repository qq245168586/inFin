import { isDeepStrictEqual } from "node:util";
import { publicResourceReplacer } from "../../utils/public-resource-url.js";

export async function probeAssetCatalog(origin: string, platform: string, storageDirectory: string,
  packages: unknown[], timeout = 1500): Promise<"match" | "mismatch" | "unavailable"> {
  try {
    const url = new URL("/api/app-packages", origin);
    url.searchParams.set("platform", platform);
    const response = await fetch(url, {signal:AbortSignal.timeout(timeout), redirect:"error"});
    if (!response.ok) {
      await response.body?.cancel();
      return "unavailable";
    }
    const {data} = await response.json() as {data?: {storageDirectory?: string; packages?: unknown[]}};
    const expected = JSON.parse(JSON.stringify(packages, publicResourceReplacer));
    return data?.storageDirectory === storageDirectory && isDeepStrictEqual(data.packages, expected) ? "match" : "mismatch";
  } catch {
    return "unavailable";
  }
}

let pending = false;

/** One outstanding sample per gateway avoids a secondary load spike during a dependency outage. */
export function observeAssetCatalog(platform: string, directory: string, packages: unknown[]) {
  const origin = process.env.INFINI_ASSET_CATALOG_SHADOW_URL;
  if (!origin || pending) return;
  pending = true;
  void probeAssetCatalog(origin, platform, directory, packages)
    .then(outcome => console.info("[asset-catalog] " + outcome))
    .finally(() => { pending = false; });
}
