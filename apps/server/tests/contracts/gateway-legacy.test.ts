import { afterAll, beforeAll, expect, test } from "vitest";
import { startContractServer } from "../helpers/contract-server.ts";

let api: Awaited<ReturnType<typeof startContractServer>>;
beforeAll(async () => { api = await startContractServer(); });
afterAll(async () => { await api?.close(); });

test.each(["/app/login","/api/app/login","/app/refresh","/api/app/refresh"])("legacy credential gate for %s", async route => {
  for (const method of route.endsWith("refresh") ? ["GET","POST"] : ["POST"]) {
    const res = await api.request(route,{method});
    expect(res.status).toBe(403);
    const body = await res.json();
    expect(body).toMatchObject({code:403, message:expect.any(String), msg:body.message});
  }
});

test.each(["/user/insert","/api/user/insert"])("legacy account insert %s rejects anonymous writes before parsing", async route => {
  const res = await api.request(route,{method:"POST",body:"{}",headers:{"content-type":"application/json"}});
  expect(res.status).toBe(403);
  expect(await res.json()).toMatchObject({message:expect.any(String)});
});

test("legacy content reads expose the same fixture IDs across type, course and options lists", async () => {
  for (const [route,id] of [["action-types",1],["lesson-types",1],["courses",101],["courses/options",101]]) {
    const res = await api.request("/api/" + route + "?coursePackageId=1");
    expect(res.status).toBe(200);
    expect((await res.json()).data).toContainEqual(expect.objectContaining({id}));
  }
  for (const route of ["schedules","templates"]) {
    const res = await api.request("/api/" + route);
    expect(res.status).toBe(200);
    expect((await res.json()).data).toEqual(route === "templates" ? {warmup:[],cooldown:[],training:[],course:[]} : []);
  }
  const res = await api.request("/api/templates/999999");
  expect(res.status).toBe(404);
  expect(await res.json()).toMatchObject({message:expect.any(String)});
});

test.each([
  ["GET","/api/actions"], ["GET","/api/actions/1"],
  ["POST","/api/admin/venues/venue-a/users"], ["POST","/api/tv/screens/reassign"],
  ["GET","/api/tv/playback-sessions/unknown"], ["POST","/api/tv/playback-sessions/unknown/end"]
])("legacy protected %s %s requires a credential", async (method,route) => {
  const res = await api.request(route,{method});
  expect(res.status).toBe(403);
  expect(await res.json()).toMatchObject({code:403,message:expect.any(String)});
});
