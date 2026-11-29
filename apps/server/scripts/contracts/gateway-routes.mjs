// Regenerate on the server checkout: node scripts/contracts/gateway-routes.mjs --write
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");

function source(relative) {
  const text = fs.readFileSync(path.join(root, relative), "utf8");
  return ts.createSourceFile(relative, text, ts.ScriptTarget.Latest, true);
}

function visit(node, fn) {
  fn(node);
  ts.forEachChild(node, child => visit(child, fn));
}

function functionBody(file, name) {
  const fn = file.statements.find(node => ts.isFunctionDeclaration(node) && node.name?.text === name);
  if (!fn?.body) throw new Error(`Missing ${name} in ${file.fileName}`);
  return fn.body;
}

function literalMatches(text, regex) {
  return [...new Set(Array.from(text.matchAll(regex), match => match[1]))];
}

function requireMatch(text, regex, context) {
  const match = text.match(regex);
  if (!match) throw new Error(`Unrecognized gateway dispatch in ${context}: ${regex}`);
  return match;
}

/** These are wire route shapes for the match/exec dispatchers. Validate their concrete
 * examples against the actual expression, so changing the dispatcher breaks the baseline. */
function checkPattern(literal, examples) {
  const pattern = new RegExp(literal.slice(1, literal.lastIndexOf("/")));
  if (examples.some(url => !pattern.test(url))) throw new Error(`Expected route no longer matches ${literal}`);
}

export function gatewayRoutes() {
  const rows = [];
  function add(file, node, methods, paths, match) {
    const location = file.getLineAndCharacterOfPosition(node.getStart(file)).line + 1;
    for (const method of methods) for (const route of paths) {
      rows.push({ method, path: route, file: file.fileName, line: location, match });
    }
  }

  const entry = source("src/main.ts");
  visit(functionBody(entry, "bootstrap"), node => {
    if (!ts.isIfStatement(node)) return;
    const match = node.expression.getText(entry);
    if (!match.includes("request.method")) return;
    const methods = literalMatches(match, /request\.method\s*===\s*"([A-Z]+)"/g);
    const paths = literalMatches(match, /request\.url\?\.split\("\?"\)\[0\]\s*===\s*"([^"]+)"/g);
    if (!methods.length || !paths.length) throw new Error(`Unrecognized Nest ingress: ${match}`);
    add(entry, node, methods, paths, match);
  });

  const browser = source("src/interfaces/http/browser-session-auth.ts");
  const authBody = functionBody(browser, "handleBrowserAuthentication");
  const browserPattern = requireMatch(authBody.getText(), /const route = url\.pathname\.match\((\/[^\n]+\/)\)/, browser.fileName)[1];
  const browserActions = requireMatch(browserPattern, /\(([a-z|]+)\)\$\//, browser.fileName)[1].split("|");
  const browserMethod = requireMatch(authBody.getText(), /route && \(request\.method !== "([A-Z]+)"/, browser.fileName)[1];
  checkPattern(browserPattern, browserActions.map(action => "/api/browser-auth/coach-web/" + action));
  add(browser, authBody, [browserMethod], browserActions.map(action => "/api/browser-auth/:client/" + action), browserPattern);

  const compat = source("src/interfaces/http/compat-request-handler.ts");
  const handler = functionBody(compat, "handleCompatRequest");
  const sessionPattern = requireMatch(handler.getText(), /const match = url\.pathname\.match\((\/[^\n]+\/)\)/, "session dispatcher")[1];
  const thumbnailPattern = requireMatch(handler.getText(), /const actionThumbnailMatch = (\/[^\n]+\/)\.exec\(url\.pathname\)/, "thumbnail dispatcher")[1];
  checkPattern(thumbnailPattern, ["/api/actions/42/thumbnail"]);

  visit(handler, node => {
    if (!ts.isIfStatement(node)) return;
    const guard = node.expression.getText(compat).replace(/\s+/g, " ");
    const methods = literalMatches(guard, /request\.method\s*===\s*"([A-Z]+)"/g);
    if (!methods.length) return;
    let paths = literalMatches(guard, /url\.pathname\s*===\s*"([^"]+)"/g);
    let matcher = guard;
    if (!paths.length) {
      const prefix = guard.match(/url\.pathname\.startsWith\("([^"]+)"\)/)?.[1];
      const suffix = guard.match(/url\.pathname\.endsWith\("([^"]+)"\)/)?.[1];
      const infix = guard.match(/url\.pathname\.includes\("([^"]+)"\)/)?.[1];
      if (prefix) {
        paths = [prefix + ":value" + (suffix ?? (infix ? infix + ":value2" : ""))];
      } else if (guard.includes("actionThumbnailMatch")) {
        paths = ["/api/actions/:id/thumbnail"];
        matcher += " " + thumbnailPattern;
      } else if (guard.includes("!action") || guard.includes(".includes(action)")) {
        const actions = guard.includes("!action") ? [""] :
          literalMatches(requireMatch(guard, /\[([^\]]+)\]\.includes\(action\)/, guard)[1], /"([^"]+)"/g);
        const prefix = "/api/tv/playback-sessions/";
        checkPattern(sessionPattern, actions.map(action => prefix + "example" + (action ? "/" + action : "")));
        paths = actions.map(action => prefix + ":sessionId" + (action ? "/" + action : ""));
        matcher += " " + sessionPattern;
      } else if (guard === 'request.method === "OPTIONS"') {
        paths = ["*"];
      } else {
        throw new Error(`Unrecognized request dispatch: ${guard}`);
      }
    }
    add(compat, node, methods, paths, matcher);
  });
  const keys = rows.map(row => row.method + " " + row.path);
  if (new Set(keys).size !== keys.length) throw new Error("Duplicate gateway contract key");
  return rows;
}

export function routeSnapshot(rows) {
  // Preserve dispatch order, including exact routes that precede wider prefix matches.
  return rows.map(row => `${row.method} ${row.path}`).join("\n") + "\n";
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  const rows = gatewayRoutes();
  if (process.argv[2] === "--write") {
    fs.writeFileSync(path.join(root, "tests/contracts/gateway-routes.txt"), routeSnapshot(rows));
  } else if (process.argv[2] === "--json") {
    console.log(JSON.stringify(rows, null, 2));
  } else {
    process.stdout.write(routeSnapshot(rows));
  }
}
