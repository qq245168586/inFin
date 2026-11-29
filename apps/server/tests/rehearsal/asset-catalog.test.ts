import { randomBytes, randomUUID } from "node:crypto";
import { createServer, request as httpRequest, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import path from "node:path";
import { writeFile, readFile, utimes, unlink } from "node:fs/promises";
import mysql from "mysql2/promise";
import { expect, test, vi } from "vitest";
import { startContractServer } from "../helpers/contract-server.ts";
import { createMockDatabaseState } from "../fixtures/mock-db.ts";
import { importSnapshot } from "../../scripts/migration/mysql-rehearsal.mjs";
import { assetCatalogHandler } from "../../src/services/asset-catalog/server.ts";
import { probeAssetCatalog } from "../../src/services/asset-catalog/shadow.ts";

function mysqlFixtureTransport(env: NodeJS.ProcessEnv) {
  const socketPath = env.INFINI_MYSQL_SOCKET;
  const host = env.INFINI_MYSQL_HOST;
  const port = env.INFINI_MYSQL_PORT;
  if (socketPath) {
    if (host || port || !path.isAbsolute(socketPath) || socketPath.trim() !== socketPath || socketPath.includes("\0")) {
      throw new Error("Use one explicit transport for isolated MySQL: absolute socket OR loopback host and port");
    }
    return {transport:{socketPath},accountHost:"localhost"};
  }
  if (!host || !["127.0.0.1", "localhost", "::1"].includes(host) ||
      !port || !/^[1-9]\d{0,4}$/.test(port) || Number(port) > 65535) {
    throw new Error("Explicit isolated MySQL loopback host and integer port (1-65535) required");
  }
  // Pin localhost to a loopback IP instead of depending on DNS/hosts-file resolution.
  return {transport:{host:host === "localhost" ? "127.0.0.1" : host,port:Number(port)},accountHost:"%"};
}

test("MySQL fixture transport accepts only explicit socket or loopback TCP", () => {
  expect(mysqlFixtureTransport({INFINI_MYSQL_SOCKET:"/tmp/fixture.sock"})).toEqual({
    transport:{socketPath:"/tmp/fixture.sock"}, accountHost:"localhost"
  });
  for (const host of ["127.0.0.1", "localhost", "::1"]) {
    expect(mysqlFixtureTransport({INFINI_MYSQL_HOST:host,INFINI_MYSQL_PORT:"13306"})).toEqual({
      transport:{host:host === "localhost" ? "127.0.0.1" : host,port:13306},accountHost:"%"
    });
  }
});

test("MySQL fixture transport rejects missing, remote, ambiguous and malformed settings", () => {
  const invalid: NodeJS.ProcessEnv[] = [
    {}, {INFINI_MYSQL_HOST:"127.0.0.1"}, {INFINI_MYSQL_PORT:"3306"},
    {INFINI_MYSQL_SOCKET:"relative.sock"}, {INFINI_MYSQL_SOCKET:" /tmp/fixture.sock"},
    {INFINI_MYSQL_SOCKET:"/tmp/fixture\0.sock"},
    {INFINI_MYSQL_SOCKET:"/tmp/fixture.sock",INFINI_MYSQL_HOST:"127.0.0.1",INFINI_MYSQL_PORT:"3306"},
    {INFINI_MYSQL_SOCKET:"/tmp/fixture.sock",INFINI_MYSQL_HOST:"remote.example"},
    {INFINI_MYSQL_SOCKET:"/tmp/fixture.sock",INFINI_MYSQL_PORT:"3306"},
    ...["remote.example", "192.0.2.1", "0.0.0.0", "127.0.0.2", "127.1", "2130706433",
      "::", "::ffff:127.0.0.1", "[::1]", "localhost.example", "localhost.", "127.0.0.1 ", "LOCALHOST", ""]
      .map(host => ({INFINI_MYSQL_HOST:host,INFINI_MYSQL_PORT:"3306"})),
    ...["", "0", "-1", "65536", "3306.5", "3e3", "3306junk", " 3306", "03306", "Infinity"]
      .map(port => ({INFINI_MYSQL_HOST:"127.0.0.1",INFINI_MYSQL_PORT:port}))
  ];
  for (const env of invalid) expect(() => mysqlFixtureTransport(env)).toThrow(/isolated MySQL/i);
});

test("asset-service rejects malformed URLs without a rejected listener or a database query", async () => {
  const query = vi.fn();
  const handler = assetCatalogHandler({query} as any, "/fixture/app-packages");
  for (const url of ["//%", "http://[", "//[invalid"]) {
    const response = {writeHead:vi.fn(), end:vi.fn()};
    await handler({url, method:"GET"} as any, response as any);
    expect(response.writeHead).toHaveBeenCalledWith(400, expect.any(Object));
    expect(response.end).toHaveBeenCalledWith(expect.stringContaining("INVALID_URL"));
  }
  expect(query).not.toHaveBeenCalled();
});

function rawGet(origin: string, requestPath: string): Promise<number> {
  return new Promise((resolve, reject) => {
    const request = httpRequest(origin, {path:requestPath}, response => {
      response.resume();
      response.on("end", () => resolve(response.statusCode!));
    });
    request.on("error", reject);
    request.setTimeout(2000, () => request.destroy(new Error("Fixture request timed out")));
    request.end();
  });
}

test("asset-service compares the migrated APK inventory against the live compatibility GET", async () => {
  const {transport, accountHost} = mysqlFixtureTransport(process.env);
  const dbName = "infini_rehearsal_asset_" + randomUUID().replaceAll("-", "");
  const username = "asset_ro_" + randomBytes(10).toString("hex");
  const password = randomBytes(32).toString("hex");
  const account = mysql.escape(username) + "@" + mysql.escape(accountHost);
  const admin = await mysql.createConnection({...transport,
    user:process.env.INFINI_MYSQL_USER, password:process.env.INFINI_MYSQL_PASSWORD});
  let databaseCreated = false, accountCreated = false, poolClosed = false;
  let pool: ReturnType<typeof mysql.createPool> | undefined;
  let legacy: Awaited<ReturnType<typeof startContractServer>> | undefined;
  let asset: Server | undefined;
  const previous = process.env.INFINI_ASSET_CATALOG_SHADOW_URL;
  const base = process.env.INFINI_PUBLIC_BASE_URL;
  const log = vi.spyOn(console, "info").mockImplementation(() => {});
  try {
    delete process.env.INFINI_ASSET_CATALOG_SHADOW_URL;
    await admin.query("CREATE DATABASE " + dbName + " CHARACTER SET utf8mb4 COLLATE utf8mb4_bin");
    databaseCreated = true;
    await admin.query("CREATE USER " + account + " IDENTIFIED BY " + mysql.escape(password))
      .catch(error => { throw new Error("Fixture account creation failed: " + error.code); });
    accountCreated = true;
    pool = mysql.createPool({...transport, database:dbName, user:username, password, connectionLimit:2});
    legacy = await startContractServer();
    const dir = path.join(legacy.root, "app-packages");
    asset = createServer(assetCatalogHandler(pool, dir));
    await new Promise<void>((resolve,reject) => asset.once("error",reject).listen(0,"127.0.0.1",resolve));
    const origin = "http://127.0.0.1:" + (asset.address() as AddressInfo).port;
    process.env.INFINI_PUBLIC_BASE_URL = "https://assets.example/infini";
    const unavailable = await fetch(origin + "/api/app-packages");
    expect(unavailable.status).toBe(503);
    expect(await unavailable.text()).not.toContain(dbName);
    for (const [name,time] of [["tv-1.1.apk", "2026-06-15"],["电视 #v1.2.apk","2026-06-16"],["coach-1.0.apk","2026-06-17"]]) {
      const target = path.join(dir,name);
      await writeFile(target, name);
      await utimes(target,new Date(time), new Date(time));
      expect((await legacy.request("/api/app-packages")).status).toBe(200);
    }
    const snapshot = JSON.parse(await readFile(path.join(legacy.root,"db.json"),"utf8"));
    await admin.query("USE " + dbName);
    await importSnapshot(admin, createMockDatabaseState({appPackages:snapshot.appPackages}),
      {keyHex:randomBytes(32).toString("hex")});
    expect((await fetch(origin + "/api/app-packages")).status).toBe(503);
    for (const table of ["migration_ledger", "app_packages"]) {
      await admin.query("GRANT SELECT ON " + dbName + "." + table + " TO " + account);
    }
    const [[connected]] = await pool.query<any[]>("SELECT CURRENT_USER() AS account");
    expect(connected.account).toBe(username + "@" + accountHost);
    for (const sql of [
      "DELETE FROM app_packages WHERE 1=0", "UPDATE app_packages SET platform=platform WHERE 1=0",
      "INSERT INTO app_packages SELECT * FROM app_packages WHERE 1=0", "DROP TABLE app_packages",
      "CREATE TABLE forbidden_fixture (id INT)", "SELECT * FROM users LIMIT 0"
    ]) {
      await expect(pool.query(sql).then(() => "allowed", error => error.code))
        .resolves.toMatch(/^ER_(TABLEACCESS|DBACCESS)_DENIED_ERROR$/);
    }
    expect(await rawGet(origin, "//%")).toBe(400);
    expect(await rawGet(origin, "http://[")).toBe(400);
    for (const method of ["POST", "PUT", "PATCH", "DELETE", "HEAD"]) {
      expect((await fetch(origin + "/api/app-packages", {method})).status).toBe(404);
    }
    for (const platform of ["", "tv", "COACH", "unrecognized"]) {
      const apiPath = "/api/app-packages?platform=" + platform;
      const expected = (await (await legacy.request(apiPath)).json()).data;
      const response = await fetch(origin + apiPath);
      expect(response.status).toBe(200);
      const actual = (await response.json()).data;
      expect(Date.parse(actual.generatedAt)).toBeGreaterThan(0);
      expect(actual.storageDirectory).toEqual(expected.storageDirectory);
      expect(actual.packages).toStrictEqual(expected.packages);
      expect(actual.packages[0].downloadPath).toMatch(/^https:\/\/assets\.example\/infini\//);
    }
    process.env.INFINI_ASSET_CATALOG_SHADOW_URL = origin;
    await legacy.request("/api/app-packages?platform=tv");
    await vi.waitFor(() => expect(log).toHaveBeenCalledWith("[asset-catalog] match"));
    await unlink(path.join(dir, "tv-1.1.apk"));
    const {data} = await (await legacy.request("/api/app-packages?platform=tv")).json();
    expect(data.packages).toHaveLength(1);
    await vi.waitFor(() => expect(log).toHaveBeenCalledWith("[asset-catalog] mismatch"));
    await pool.end();
    poolClosed = true;
    expect((await fetch(origin + "/api/app-packages")).status).toBe(503);
    expect((await legacy.request("/api/app-packages")).status).toBe(200);
    await vi.waitFor(() => expect(log).toHaveBeenCalledWith("[asset-catalog] unavailable"));
    expect(await probeAssetCatalog(origin,"tv",dir,[],1)).toBe("unavailable");
  } finally {
    if (previous === undefined) delete process.env.INFINI_ASSET_CATALOG_SHADOW_URL;
    else process.env.INFINI_ASSET_CATALOG_SHADOW_URL = previous;
    if (base === undefined) delete process.env.INFINI_PUBLIC_BASE_URL; else process.env.INFINI_PUBLIC_BASE_URL = base;
    log.mockRestore();
    const errors: string[] = [];
    async function cleanup(label: string, operation: () => Promise<unknown>) {
      try { await operation(); } catch (error) { errors.push(label + ":" + String((error as any).code || "CLEANUP_FAILED")); }
    }
    if (asset?.listening) {
      asset.closeAllConnections();
      await cleanup("http", () => new Promise<void>((resolve, reject) => asset!.close(error => error ? reject(error) : resolve())));
    }
    if (pool && !poolClosed) await cleanup("pool", () => pool!.end());
    if (legacy) await cleanup("legacy", () => legacy!.close());
    if (accountCreated) await cleanup("account", () => admin.query("DROP USER " + account));
    if (databaseCreated) await cleanup("database", () => admin.query("DROP DATABASE " + dbName));
    await cleanup("verify reclamation", async () => {
      const [[users]] = await admin.query<any[]>("SELECT COUNT(*) AS n FROM mysql.user WHERE User=? AND Host=?", [username,accountHost]);
      const [[databases]] = await admin.query<any[]>("SELECT COUNT(*) AS n FROM information_schema.schemata WHERE schema_name=?", [dbName]);
      expect(users.n).toBe(0);
      expect(databases.n).toBe(0);
    });
    await cleanup("admin", () => admin.end());
    expect(errors, "All fixture accounts, databases and connections must be reclaimed").toEqual([]);
  }
});
