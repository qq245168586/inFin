import { expect, test, vi } from "vitest";
import { Readable } from "node:stream";
import { handleBrowserAuthentication } from "../src/interfaces/http/browser-session-auth.js";

function exchange(path = "/api/browser-auth/course-web/login") {
  const request = Readable.from([Buffer.from(JSON.stringify({ username: "fixture", password: "fixture-only" }))]) as any;
  request.method = "POST";
  request.headers = { host: "localhost", origin: "http://localhost", "x-infini-client": "course-web", cookie: "infini-session-course-web=cookie-value" };
  request.socket = {};
  const headers: Record<string, string> = {};
  const result = { status: 0, body: null as any };
  const response = {
    setHeader: (key: string, value: string) => { headers[key.toLowerCase()] = value; },
    writeHead: (status: number) => { result.status = status; },
    end: (body: string) => { result.body = JSON.parse(body); }
  } as any;
  return { request, response, result, headers, url: new URL(path, "http://localhost") };
}

test("async login completes before setting its cookie or sending a response", async () => {
  const x = exchange();
  let complete: (value: any) => void;
  const login = vi.fn(() => new Promise(resolve => { complete = resolve; }));
  const port = { login, resolve: vi.fn(), logout: vi.fn() };
  const pending = handleBrowserAuthentication(x.request, x.response, x.url, port);
  await vi.waitFor(() => expect(login).toHaveBeenCalled());
  expect(x.result.status).toBe(0);
  complete!({ token: "new-cookie", data: { access_token: "public-id" } });
  expect(await pending).toBe(true);
  expect(x.result.status).toBe(200);
  expect(x.headers["set-cookie"]).toContain("infini-session-course-web=new-cookie;");
});

test("session dependency failure does not become 401 or clear cookies", async () => {
  const x = exchange("/api/meta");
  const failure = new Error("session dependency unavailable");
  const port = { login: vi.fn(), resolve: vi.fn().mockRejectedValue(failure), logout: vi.fn() };
  await expect(handleBrowserAuthentication(x.request, x.response, x.url, port)).rejects.toBe(failure);
  expect(x.result.status).toBe(0);
  expect(x.headers["set-cookie"]).toBeUndefined();
  expect(x.request.headers.authorization).toBeUndefined();
});

test("async session resolution supplies bearer identity only after successful authorization", async () => {
  const x = exchange("/api/meta");
  const port = { login: vi.fn(), resolve: vi.fn().mockResolvedValue({ data: { access_token: "public-id" }, accessToken: "internal-token" }), logout: vi.fn() };
  expect(await handleBrowserAuthentication(x.request, x.response, x.url, port)).toBe(false);
  expect(port.resolve).toHaveBeenCalledWith("course-web", "cookie-value", false);
  expect(x.request.headers.authorization).toBe("Bearer internal-token");
});

test("logout waits for durable revocation and never deletes a newer cookie", async () => {
  const x = exchange("/api/browser-auth/course-web/logout");
  let complete: () => void;
  const port = { login: vi.fn(), resolve: vi.fn().mockResolvedValue({ data: { access_token: "public-id" }, accessToken: "internal-token" }), logout: vi.fn(() => new Promise<void>(resolve => { complete = resolve; })) };
  const pending = handleBrowserAuthentication(x.request, x.response, x.url, port);
  await vi.waitFor(() => expect(port.logout).toHaveBeenCalled());
  expect(x.result.status).toBe(0);
  complete!();
  expect(await pending).toBe(true);
  expect(x.result.status).toBe(200);
  expect(x.headers["set-cookie"]).toBeUndefined();
});
