import { expect, test, vi } from "vitest";
import { rejectStaleProxyRequest } from "../src/interfaces/http/release-generation.js";

function response() {
  return { statusCode:0, headers:{} as Record<string,string>, body:"", setHeader(name:string,value:string) { this.headers[name] = value; }, end(body:string) { this.body = body; } };
}
test("deployment generation is opt-in; absent, wrong and duplicate headers are fenced when configured", () => {
  const request = { method:"POST", url:"/api/upload/video", headers:{}, rawHeaders:[] };
  expect(rejectStaleProxyRequest(request,response(),undefined)).toBe(false);
  for (const value of [undefined,"other","fixture, fixture",["fixture","fixture"]]) {
    const sink = response();
    expect(rejectStaleProxyRequest({...request,headers:{"x-infini-release":value}},sink,"fixture")).toBe(true);
    expect(sink.statusCode).toBe(503);
    expect(sink.headers.Connection).toBe("close");
    expect(sink.body).not.toContain("fixture");
  }
  expect(rejectStaleProxyRequest({...request,headers:{"x-infini-release":"fixture"}},response(),"fixture")).toBe(false);
  expect(rejectStaleProxyRequest({...request,headers:{"x-infini-release":"fixture"},rawHeaders:["X-Infini-Release","fixture","x-infini-release","fixture"]},response(),"fixture")).toBe(true);
});

test("real bootstrap rejects stale uploads before invoking business middleware", async () => {
  const app = {use:vi.fn(),listen:vi.fn()}, compat = vi.fn();
  vi.stubEnv("INFINI_RELEASE_GENERATION","fixture");
  vi.doMock("@nestjs/core", () => ({NestFactory:{create:async () => app}}));
  vi.doMock("../src/app.module.js", () => ({AppModule:class {}}));
  vi.doMock("../src/runtime/http-request-runtime.js", () => ({createCompatRequestHandler:async () => compat}));
  try {
    await import("../src/main.ts");
    await vi.waitFor(() => expect(app.use).toHaveBeenCalledTimes(1));
    const handle = app.use.mock.calls[0][0];
    handle({method:"POST",url:"/api/upload/video",headers:{}},response());
    expect(compat).not.toHaveBeenCalled();
    const request = {method:"GET",url:"/api/courses/options",headers:{"x-infini-release":"fixture"}}, sink = response();
    handle(request,sink);
    expect(compat).toHaveBeenCalledWith(request,sink);
  } finally {
    vi.unstubAllEnvs();
    vi.doUnmock("@nestjs/core"); vi.doUnmock("../src/app.module.js"); vi.doUnmock("../src/runtime/http-request-runtime.js");
  }
});
test("only exact safe health and broker authentication operations bypass the fence", () => {
  for (const [method,url] of [["GET","/api/health"],["POST","/api/mqtt/auth"]]) {
    expect(rejectStaleProxyRequest({method,url,headers:{}},response(),"fixture")).toBe(false);
  }
  for (const [method,url] of [["POST","/api/health"],["GET","/api/mqtt/auth"],["POST","/api/mqtt/auth/"],["GET","/api/meta"],["GET","/api/health?other=1"]]) {
    expect(rejectStaleProxyRequest({method,url,headers:{}},response(),"fixture")).toBe(true);
  }
});
