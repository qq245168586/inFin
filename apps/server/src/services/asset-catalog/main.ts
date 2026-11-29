import { createServer } from "node:http";
import path from "node:path";
import mysql from "mysql2/promise";
import { assetCatalogHandler } from "./server.js";

const database = process.env.INFINI_REHEARSAL_DB;
if (!database || !/^infini_rehearsal_[a-z0-9_]+$/.test(database) || !process.env.INFINI_DATA_ROOT ||
    !process.env.INFINI_MYSQL_USER) throw new Error("Set the rehearsal database, read-only account and data root");

const pool = mysql.createPool({
  database, user:process.env.INFINI_MYSQL_USER, password:process.env.INFINI_MYSQL_PASSWORD,
  socketPath:process.env.INFINI_MYSQL_SOCKET, host:process.env.INFINI_MYSQL_HOST || "127.0.0.1",
  port:Number(process.env.INFINI_MYSQL_PORT || 3306), connectionLimit:2, connectTimeout:1000, waitForConnections:false
});
const server = createServer(assetCatalogHandler(pool, path.resolve(process.env.INFINI_DATA_ROOT,"app-packages")));
server.listen(Number(process.env.INFINI_ASSET_CATALOG_PORT || 3211), "127.0.0.1");
process.once("SIGTERM", () => server.close(() => { void pool.end(); }));
