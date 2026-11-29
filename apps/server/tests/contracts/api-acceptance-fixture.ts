import { createHash, randomBytes } from "node:crypto";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { expect } from "vitest";
import { createMockDatabaseState } from "../fixtures/mock-db.ts";
import { startContractServer } from "../helpers/contract-server.ts";

export async function acceptanceFixture() {
  const password = randomBytes(24).toString("hex");
  const state = createMockDatabaseState();
  state.users[0].passwordDigest = createHash("md5").update(password).digest("hex");
  state.users[0].passwordPlain = password;
  state.users.push({...state.users[0],id:91,username:"acceptance-admin",role:"superadmin",passwordPlain:""});
  state.schedules = [{id:71,courseId:101,coursePackageId:1,beginTime:new Date().toISOString(),duration:45}] as any;
  const env = new Map<string,string | undefined>();
  const basic = "Basic " + Buffer.from("acceptance:" + randomBytes(24).toString("hex")).toString("base64");
  for (const [key,value] of Object.entries({INFINI_COMPAT_BASIC_AUTH:basic,
    INFINI_SEED_13689547720_PASSWORD:"",INFINI_SEED_ZHIYOU_PASSWORD:""})) {
    env.set(key,process.env[key]); process.env[key] = value;
  }
  const restore = () => { for (const [key,value] of env) {
    if (value === undefined) delete process.env[key]; else process.env[key] = value;
  }};
  let server: Awaited<ReturnType<typeof startContractServer>>;
  try { server = await startContractServer(state); } catch (error) { restore(); throw error; }
  async function json(route: string, method = "GET", headers: Record<string,string> = {}, body?: object, status = 200) {
    const response = await server.request(route,{method,headers:{"Content-Type":"application/json",...headers},
      body:body === undefined ? undefined : JSON.stringify(body)});
    expect(response.status,method + " " + route.split("?")[0]).toBe(status);
    return response.json();
  }
  async function browser(client: string, username = "acceptance-admin") {
    const response = await server.request(`/api/browser-auth/${client}/login`,{method:"POST",
      headers:{Origin:server.baseURL,"X-Infini-Client":client,"Content-Type":"application/json"},
      body:JSON.stringify({username,password})});
    expect(response.status).toBe(200);
    const cookie = response.headers.get("set-cookie")!;
    expect(cookie).toContain(`infini-session-${client}=`);
    expect(cookie).toContain("HttpOnly; SameSite=Strict");
    const {data} = await response.json();
    expect(data).toMatchObject({username,token_type:"Session"});
    expect(data).not.toHaveProperty("password");
    return {Origin:server.baseURL,"X-Infini-Client":client,Cookie:cookie.split(";")[0],"X-Infini-Session":data.access_token} as Record<string,string>;
  }
  return {...server,password,basic,json,browser,
    snapshot:async () => JSON.parse(await readFile(path.join(server.root,"db.json"),"utf8")),
    close:async () => { try { await server.close(); } finally { restore(); } }};
}
