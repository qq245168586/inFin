import { createHash, randomBytes } from "node:crypto";
import { afterEach, beforeEach, expect, test } from "vitest";
import { createMockDatabaseState } from "../fixtures/mock-db.ts";
import { startContractServer } from "../helpers/contract-server.ts";

const credentials = { username: "coach", password: "legacy-login-fixture-only", client: "editor-web" };
let api: Awaited<ReturnType<typeof startContractServer>>;
let original: string | undefined;

beforeEach(async () => {
  original = process.env.INFINI_COMPAT_BASIC_AUTH;
  delete process.env.INFINI_COMPAT_BASIC_AUTH;
  const state = createMockDatabaseState();
  state.users[0].passwordDigest = createHash("md5").update(credentials.password).digest("hex");
  api = await startContractServer(state);
});
afterEach(async () => {
  await api?.close();
  if (original === undefined) delete process.env.INFINI_COMPAT_BASIC_AUTH;
  else process.env.INFINI_COMPAT_BASIC_AUTH = original;
});

function post(route: string, authorization: string, body: object) {
  return api.request(route, { method: "POST", headers: { authorization, "content-type": "application/json" },
    body: JSON.stringify(body) });
}

test.each([undefined, "Basic REDACTED_CONFIGURE_LOCALLY"])("legacy Basic without a usable configured secret fails closed: %s", async configured => {
  if (configured !== undefined) process.env.INFINI_COMPAT_BASIC_AUTH = configured;
  for (const route of ["/app/login", "/api/app/login"]) {
    const response = await post(route, "Basic REDACTED_CONFIGURE_LOCALLY", credentials);
    expect(response.status).toBe(403);
    expect(await response.json()).toMatchObject({ code: 403 });
  }
});

test.each(["", "/api"])("legacy Basic configured login and refresh retain the %s aliases", async prefix => {
  const authorization = "Basic " + Buffer.from("fixture:" + randomBytes(24).toString("hex")).toString("base64");
  process.env.INFINI_COMPAT_BASIC_AUTH = authorization;
  const wrong = await post(prefix + "/app/login", "Basic " + Buffer.from("fixture:wrong").toString("base64"), credentials);
  expect(wrong.status).toBe(403);
  const response = await post(prefix + "/app/login", authorization, credentials);
  expect(response.status).toBe(200);
  const { data } = await response.json();
  expect(data).toMatchObject({ access_token: expect.any(String), refresh_token: expect.any(String) });
  const refreshed = await post(prefix + "/app/refresh", authorization, { refresh_token: data.refresh_token, client: credentials.client });
  expect(refreshed.status).toBe(200);
  expect(await refreshed.json()).toMatchObject({ data: { access_token: expect.any(String) } });
});
