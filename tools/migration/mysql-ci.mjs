import { randomBytes, randomUUID } from "node:crypto";
import { createRequire } from "node:module";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";

const cwd = fileURLToPath(new URL("../../apps/server/", import.meta.url));
const require = createRequire(new URL("../../apps/server/package.json", import.meta.url));
const mysql = require("mysql2/promise");

async function run(db, program, args) {
  const name = "infini_rehearsal_ci_" + randomUUID().replaceAll("-", "");
  await db.query("CREATE DATABASE " + name + " CHARACTER SET utf8mb4 COLLATE utf8mb4_bin");
  try {
    const child = spawn(program, args, {
      cwd, stdio: "inherit", env: { ...process.env, INFINI_REHEARSAL_DB: name, INFINI_REHEARSAL_KEY_HEX: randomBytes(32).toString("hex") }
    });
    await new Promise((resolve, reject) => {
      child.once("error", reject);
      child.once("exit", (code, signal) => {
        if (code === 0) resolve();
        else reject(new Error("Database test failed (" + (signal || code) + ")"));
      });
    });
  } finally {
    // This invocation successfully created this unique name on this same connection.
    await db.query("DROP DATABASE " + name);
  }
}

async function main() {
  const socketPath = process.env.INFINI_MYSQL_SOCKET;
  const host = process.env.INFINI_MYSQL_HOST;
  if (!socketPath && !host) throw new Error("Set INFINI_MYSQL_SOCKET or INFINI_MYSQL_HOST to an isolated MySQL 8 server.");
  const db = await mysql.createConnection({
    socketPath, host, port: Number(process.env.INFINI_MYSQL_PORT || 3306),
    user: process.env.INFINI_MYSQL_USER, password: process.env.INFINI_MYSQL_PASSWORD
  });
  try {
    const [[row]] = await db.query("SELECT VERSION() AS version");
    if (!/^8\./.test(row.version)) throw new Error("MySQL 8 is required for the rehearsal.");
    await run(db, process.execPath, ["--test", "scripts/migration/test/mysql-rehearsal.test.mjs"]);
    await run(db, "pnpm", ["exec", "vitest", "run", "--config", "vitest.asset-rehearsal.config.mjs"]);
  } finally {
    await db.end();
  }
}

main().catch(error => { console.error(error.code || error.message); process.exitCode = 1; });
