import type { RequestListener } from "node:http";
import type { Pool, RowDataPacket } from "mysql2/promise";
import { listPackageRecords } from "../../domain/app-packages.js";
import { sendJson } from "../../utils/http.js";

// No committed ledger row means import/verification has not completed. A committed empty catalog is valid.
const recordsQuery = `
  SELECT p.external_id, p.id_value, p.platform, p.extras, p.field_order
    FROM migration_ledger l
    LEFT JOIN app_packages p ON TRUE
   WHERE l.id = 1
   ORDER BY p.source_order
`;

export function assetCatalogHandler(pool: Pool, storageDirectory: string): RequestListener {
  return async (request, response) => {
    let url: URL;
    try {
      url = new URL(request.url || "/", "http://localhost");
    } catch {
      sendJson(response, 400, {code:"INVALID_URL", message:"Invalid request URL"});
      return;
    }
    if (url.pathname !== "/api/app-packages" || request.method !== "GET") {
      sendJson(response, 404, {message:"Not found"});
      return;
    }
    try {
      const [rows] = await pool.query<RowDataPacket[]>({sql:recordsQuery, timeout:1000});
      if (!rows.length) throw new Error("Import incomplete");
      const records = rows.filter(row => row.external_id !== null).map(row => {
        const values = JSON.parse(row.extras);
        values.id = JSON.parse(row.id_value);
        if (row.platform !== null) values.platform = row.platform;
        return Object.fromEntries(JSON.parse(row.field_order).map(key => [key, values[key]]));
      });
      const packages = listPackageRecords(records, url.searchParams.get("platform") || "");
      sendJson(response, 200, {data:{generatedAt:new Date().toISOString(), storageDirectory, packages}});
    } catch {
      sendJson(response, 503, {code:"ASSET_CATALOG_UNAVAILABLE", message:"Package catalog unavailable"});
    }
  };
}
