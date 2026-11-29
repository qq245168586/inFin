import { afterEach, beforeEach, expect, test } from "vitest";
import { acceptanceFixture } from "./api-acceptance-fixture.ts";

let api: Awaited<ReturnType<typeof acceptanceFixture>>;
beforeEach(async () => { api = await acceptanceFixture(); });
afterEach(async () => { await api?.close(); });

// These are release gates, not expected-failure tests. Keep failures visible until business code is fixed.
test.each(["/user/insert","/api/user/insert"])("P0 anonymous %s must not create a working superadmin", async route => {
  const username = "acceptance-untrusted";
  const response = await api.request(route,{method:"POST",headers:{"Content-Type":"application/json"},
    body:JSON.stringify({username,password:api.password,role:"superadmin",allowedClients:["editor-web","coach-web"]})});
  const created = (await api.snapshot()).users.some((user: any) => user.username === username);
  const login = await api.request("/api/browser-auth/admin-web/login",{method:"POST",
    headers:{Origin:api.baseURL,"X-Infini-Client":"admin-web","Content-Type":"application/json"},
    body:JSON.stringify({username,password:api.password})});
  let privilegedRead = false;
  if (login.status === 200) {
    const {data} = await login.json();
    const protectedResponse = await api.request("/api/admin/users",{headers:{Origin:api.baseURL,
      "X-Infini-Client":"admin-web",Cookie:login.headers.get("set-cookie")!.split(";")[0],"X-Infini-Session":data.access_token}});
    privilegedRead = protectedResponse.status === 200;
    await protectedResponse.arrayBuffer();
  }
  await response.arrayBuffer();
  expect({denied:[401,403].includes(response.status),created,privilegedRead}).toEqual({denied:true,created:false,privilegedRead:false});
});

test.each(["/user/list","/api/user/list"])("P0 anonymous %s must not reveal accounts or passwords", async route => {
  const response = await api.request(route);
  const body = await response.json();
  const exposesPassword = Array.isArray(body.data) && body.data.some((user: any) => user.password === api.password);
  expect({denied:[401,403].includes(response.status),exposesPassword}).toEqual({denied:true,exposesPassword:false});
});

const deniedCases = ["coach","wrong-token"].flatMap(actor =>
  ["/user/list","/api/user/list","/user/insert","/api/user/insert"].map(route => ({actor,route})));
test.each(deniedCases)("SEC-ROLE $actor cannot access $route or change users", async ({actor,route}) => {
  const headers = actor === "coach" ? await api.browser("coach-web","coach")
    : {Authorization:"Bearer acceptance-invalid-token"};
  const before = (await api.snapshot()).users;
  const inserting = route.endsWith("/insert");
  const response = await api.request(route,{method:inserting ? "POST" : "GET",
    headers:{...headers,"Content-Type":"application/json"},
    body:inserting ? JSON.stringify({username:"acceptance-role-escalation",password:api.password,
      role:"superadmin",allowedClients:["editor-web","coach-web"]}) : undefined});
  const result = await response.json();
  expect(response.status).toBe(403);
  expect(result).toMatchObject({code:403,message:expect.any(String),msg:result.message});
  expect(result).not.toHaveProperty("data");
  // Compare privately so assertion failures never serialize fixture password fields.
  expect(JSON.stringify((await api.snapshot()).users) === JSON.stringify(before),"users unchanged").toBe(true);
  expect(api.published).toEqual([]);
});
