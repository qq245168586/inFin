import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";

const routes = fs.readFileSync(new URL("../../tests/contracts/gateway-routes.txt", import.meta.url),"utf8").trim().split("\n");
const matchers = routes.map(route => {
  const [method, pattern] = route.split(" ");
  const parts = pattern.split("/");
  return {route, method, parts, literals: parts.filter(piece => piece && !piece.startsWith(":")).length};
}).sort((a,b) => b.literals - a.literals);

export function recordReplay(method, pathname, status) {
  const dir = process.env.INFINI_CONTRACT_TRACE_DIR;
  if (!dir) return;
  const parts = pathname.split("/");
  const found = matchers.find(entry => entry.method === method && (entry.parts[0] === "*" ||
    entry.parts.length === parts.length && entry.parts.every((part,i) => part === parts[i] || (part.startsWith(":") && parts[i]))));
  if (found) fs.appendFileSync(path.join(dir, process.pid + ".ndjson"), JSON.stringify([found.route,status]) + "\n");
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const directory = process.argv[2];
  const covered = new Set();
  for (const name of fs.readdirSync(directory).filter(n=>n.endsWith(".ndjson"))) {
    const lines = fs.readFileSync(path.join(directory,name),"utf8").trim();
    if (lines) for (const line of lines.split("\n")) covered.add(JSON.parse(line)[0]);
  }
  const missing = routes.filter(route => !covered.has(route));
  console.log(JSON.stringify({registered:routes.length, exercised:covered.size, missing},null,2));
  process.exitCode = missing.length ? 1 : 0;
}
