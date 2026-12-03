import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';

const inventoryUrl = new URL('../../apps/server/tests/contracts/gateway-routes.txt', import.meta.url);
const clients = ['course-web', 'coach-web', 'coach-ios', 'admin-web', 'android-tv', 'flutter-tv', 'ops-web', 'websimulator', 'download-web'];
const hash = bytes => createHash('sha256').update(bytes).digest('hex');
const numericId = value => Number.isSafeInteger(Number(value)) && Number(value) > 0;
const nonempty = value => typeof value === 'string' && value.length > 0;
const dataRow = result => { assert.ok(result.data?.data && typeof result.data.data === 'object'); return result.data.data; };
const array = value => { assert.ok(Array.isArray(value)); return value; };
const dayPlus = (date, days) => { const value = new Date(`${date}T12:00:00Z`); value.setUTCDate(value.getUTCDate() + days); return value.toISOString().slice(0, 10); };
function localResource(url) { assert.match(url, /^\/api\/(media|app-packages\/files)\//); return url; }

export function parseRouteInventory(text) {
  const routes = text.split(/\r?\n/).map(line => line.trim()).filter(Boolean);
  if (!routes.length || routes.some(line => !/^(GET|POST|PUT|PATCH|DELETE|HEAD|OPTIONS) (\/[^\s]*|\*)$/.test(line)) || new Set(routes).size !== routes.length) {
    throw new Error('Invalid client route inventory');
  }
  return routes;
}
function matchRoute(inventory, method, route) {
  const pathname = new URL(route, 'http://contract.invalid').pathname;
  const literal = `${method} ${pathname}`;
  if (inventory.includes(literal)) return literal;
  for (const entry of inventory) {
    const [verb, pattern] = entry.split(' ');
    if (verb !== method || pattern === '*') continue;
    const a = pattern.split('/'), b = pathname.split('/');
    if (a.length === b.length && a.every((part, index) => part.startsWith(':') ? b[index].length > 0 : part === b[index])) return entry;
  }
  throw new Error('Request outside audited client route inventory');
}

/** Unit-testable evidence boundary. It never records URLs with query values or response bodies. */
export function createContractProbe({ request, assertCase, inventory, signal }) {
  assert.equal(typeof request, 'function'); assert.equal(typeof assertCase, 'function');
  const cases = [];
  const report = () => {
    const validatedSuccessfulRoutes = [...new Set(cases.filter(item => item.status === 'passed')
      .flatMap(item => item.requests.filter(row => row.status >= 200 && row.status < 300).map(row => row.route)))].sort();
    return { scope: 'client-request-contracts', finalAcceptance: false,
      routeCoverageDefinition: 'Distinct audited method/path with a successful response inside a completed business assertion; not exhaustive client or branch coverage.',
      inventoryCount: inventory.length, validatedSuccessfulRoutes,
      remainingRoutes: inventory.filter(route => !validatedSuccessfulRoutes.includes(route)),
      cases: structuredClone(cases) };
  };
  return { report, async run(client, name, work) {
    const id = `client-contract-${client}-${name}`;
    const item = { id, client, status: 'running', requests: [] }; cases.push(item);
    try {
      let executed = false;
      await assertCase(id, async () => {
        signal?.throwIfAborted();
        await work(async (route, options = {}, expected = 200) => {
          signal?.throwIfAborted();
          const method = options.method || 'GET';
          const canonical = matchRoute(inventory, method, route);
          const result = await request(route, options);
          item.requests.push({ route: canonical, status: result.status });
          assert.equal(result.status, expected, 'Unexpected HTTP contract status');
          return result;
        });
        executed = true;
      });
      assert.equal(executed, true); item.status = 'passed';
    } catch (error) {
      item.status = 'failed';
      const line = /postgres-client-contracts\.mjs:(\d+):/.exec(String(error?.stack || ''))?.[1];
      if (line) item.assertionLine = Number(line);
      throw Object.assign(new Error(`CLIENT_CONTRACT_FAILED:${id}`), { report: report() });
    }
  } };
}

/**
 * Called by postgres-services-e2e after real owners/Broker are ready and before
 * shared entity deletion/logout. No SQL, fake handlers, ambient credentials or production URLs.
 * request(route,{method,body,raw,session,headers}) -> {status,headers:Headers,data,bytes:Buffer}.
 * context: {login,seed,entities,sessions,signal}; only our own objects are deleted.
 */
export async function runPostgresClientContracts({ request, assertCase, context }) {
  if (typeof request !== 'function' || typeof assertCase !== 'function' || !context?.seed || !context?.entities || !context?.sessions || typeof context.login !== 'function') {
    throw new Error('CLIENT_CONTRACT_CONTEXT');
  }
  const { seed, entities, sessions, signal } = context;
  if (![seed.username, seed.password, seed.namespace, seed.venueId, seed.deviceId, seed.pairToken].every(nonempty) ||
      !numericId(entities.createdCourse?.id) || !numericId(entities.schedule?.id) || !entities.apk?.downloadPath || !entities.media?.url || !sessions.admin || !sessions.coach || !sessions.ops) {
    throw new Error('CLIENT_CONTRACT_CONTEXT');
  }
  const probe = createContractProbe({ request, assertCase, signal, inventory: parseRouteInventory(await readFile(inventoryUrl, 'utf8')) });
  const state = { context: { ...context, requestForCleanup: request }, probe, browsers: {}, browserCleanup: {}, cleanup: [], artifacts: {}, pending: [] };
  let failure;
  try {
    await browserContracts(state);
    await courseContracts(state);
    await mediaContracts(state);
    await simulatorContracts(state);
    await nativeTvContracts(state, 'android-tv');
    await nativeTvContracts(state, 'flutter-tv');
    await downloadContracts(state);
    await consoleReadContracts(state);
    await legacyTokenContracts(state);
    await accountContracts(state);
    await deletionContracts(state);
    await browserLogoutContracts(state);
  } catch (error) { failure = error; }
  // Cleanup runs independently of a cancelled scenario signal. The harness owns final DB teardown.
  const cleanupErrors = [];
  for (const entry of [...state.cleanup].reverse()) {
    if (!entry.active) continue;
    try { await entry.run(); entry.active = false; } catch { cleanupErrors.push(entry.kind); }
  }
  const report = { ...probe.report(), clients: clients.map(client => ({ client,
    passedCases: probe.report().cases.filter(row => row.client === client && row.status === 'passed').length })),
    cleanup: { ok: cleanupErrors.length === 0, failedKinds: cleanupErrors },
    remainingScenarios: [...state.pending,
      { clients: ['ops-web'], reason: 'SSE is not executed by this module; request uses arrayBuffer. The main harness separately verifies bounded real SSE with abort/reconnect.' },
      { clients: ['android-tv', 'flutter-tv', 'coach-web', 'coach-ios', 'admin-web'], reason: 'Device bind/unbind/pairing and playback/control MQTT delivery remain in the main harness; not claimed as per-client validation by this module.' },
      { clients: ['course-web', 'admin-web'], reason: 'Elapsed-time access-expiry retry still requires a controlled clock; grant/password/client/binding revocation and restricted identities are verified, not all authorization branches.' },
      { clients, reason: 'Browser UI, native playback/installation, TLS/Nginx prefixes, OSS, revoked-file download, long-running lease expiry and physical devices are not verified here.' }],
    fixtureResidue: 'Created accounts, action/lesson types and uploaded media have no public delete API. Accounts are retired by random password rotation, clearing package grants and unbinding; records remain only in disposable harness databases/storage until mandatory teardown.' };
  if (failure || cleanupErrors.length) throw Object.assign(new Error(failure?.message?.startsWith('CLIENT_CONTRACT_FAILED:') ? failure.message : 'CLIENT_CONTRACT_CLEANUP_FAILED'), { report });
  return report;
}

function cleanup(state, kind, run) { const entry = { kind, run, active: true }; state.cleanup.push(entry); return entry; }
function ownedDelete(state, route, session) {
  return cleanup(state, route.split('/')[2], async () => {
    const result = await state.context.requestForCleanup(route, { method: 'DELETE', session });
    assert.ok([200, 204, 404].includes(result.status));
  });
}
async function browserContracts(state) {
  const { seed } = state.context;
  // Keep independent cookies, so module logout cannot revoke the harness's sessions.
  for (const client of ['course-web', 'admin-web', 'coach-web', 'ops-web']) {
    await state.probe.run(client, 'login-refresh-profile', async request => {
      const result = await request(`/api/browser-auth/${client}/login`, { method: 'POST', body: { username: seed.username, password: seed.password }, headers: { 'x-infini-client': client, accept: 'application/json' } });
      const token = dataRow(result); assert.equal(token.token_type, 'Session'); assert.equal(token.username, seed.username); assert.ok(nonempty(token.access_token));
      const cookie = result.headers.get('set-cookie'); assert.ok(cookie?.includes(`infini-session-${client}=`)); assert.match(cookie, /HttpOnly/i);
      const session = { client, id: token.access_token, cookie: cookie.split(';')[0] }; state.browsers[client] = session;
      state.browserCleanup[client] = cleanup(state, 'browser-session', async () => {
        const result = await state.context.requestForCleanup(`/api/browser-auth/${client}/logout`, { method: 'POST', session, body: {} }); assert.equal(result.status, 200);
      });
      const refreshed = dataRow(await request(`/api/browser-auth/${client}/refresh`, { method: 'POST', session, body: {} }));
      assert.equal(refreshed.access_token, session.id); assert.equal(refreshed.token_type, 'Session');
      assert.equal(dataRow(await request('/api/user/info', { session })).username, seed.username);
    });
  }
}

/** The credential belongs to a freshly created account, never the harness admin. */
export async function loginClientAccount(request, client, credentials) {
  assert.ok(['course-web', 'coach-web'].includes(client));
  assert.ok(nonempty(credentials.username) && nonempty(credentials.password));
  const result = await request(`/api/browser-auth/${client}/login`, { method: 'POST',
    headers: { 'x-infini-client': client, accept: 'application/json' }, body: { username: credentials.username, password: credentials.password } }, 200);
  assert.equal(result.status, 200);
  const profile = dataRow(result);
  assert.equal(profile.username, credentials.username); assert.equal(profile.role, credentials.role);
  assert.equal(Number(profile.id), Number(credentials.id)); assert.equal(profile.token_type, 'Session'); assert.ok(nonempty(profile.access_token));
  const cookie = result.headers.get('set-cookie');
  assert.ok(cookie?.startsWith(`infini-session-${client}=`)); assert.match(cookie, /HttpOnly/i);
  return { profile, session: { client, cookie: cookie.split(';')[0], id: profile.access_token } };
}

/** All independent cleanup steps are attempted; a partial retirement is a failed gate. */
export async function retireContractAccount(request, admin, id) {
  assert.ok(numericId(id));
  const steps = [
    { method: 'PATCH', suffix: '', body: { password: randomUUID() + randomUUID() } },
    { method: 'PUT', suffix: '/course-packages', body: { coursePackageIds: [] } },
    { method: 'POST', suffix: '/unbind', body: {} },
  ];
  let failed = false;
  for (const step of steps) {
    try {
      const result = await request(`/api/admin/users/${id}${step.suffix}`, { method: step.method, session: admin, body: step.body });
      assert.equal(result.status, 200); const profile = dataRow(result); assert.equal(Number(profile.id), Number(id));
      if (step.method === 'PUT') assert.deepEqual(profile.coursePackageIds, []);
      if (step.method === 'POST') { assert.equal(profile.venueId, ''); assert.ok(nonempty(profile.username)); assert.equal(profile.accountNamespace, profile.username.toLowerCase()); }
    } catch { failed = true; }
  }
  if (failed) throw new Error('CLIENT_ACCOUNT_RETIREMENT_FAILED');
}

export async function accountContracts(state) {
  const { probe } = state, { seed, entities, sessions } = state.context;
  const admin = state.browsers['admin-web'], a = state.artifacts;
  const unique = randomUUID().slice(0, 12), accounts = [], owned = [];
  const keep = (record, password) => {
    assert.ok(numericId(record.id));
    const credentials = { id: record.id, username: record.username, role: record.role, password };
    const retirement = cleanup(state, 'isolated-account', () => retireContractAccount(state.context.requestForCleanup, sessions.admin, record.id));
    accounts.push({ credentials, retirement }); return credentials;
  };
  const revoked = async (request, session) => {
    const response = await request('/api/user/info', { session }, 401); assert.equal(response.data.code, 'SESSION_EXPIRED');
  };
  let venue, venueCleanup, packageB, packageCleanup, member, coach, editor, editorSession, coachSession;
  await probe.run('admin-web', 'account-fixture-venue-and-private-package', async request => {
    venue = dataRow(await request('/api/admin/venues', { method: 'POST', session: admin,
      body: { name: `Account contracts ${unique}`, namespace: `accounts-${unique}` } }, 201));
    assert.ok(nonempty(venue.id)); venueCleanup = ownedDelete(state, `/api/admin/venues/${venue.id}`, admin);
    assert.ok(array(dataRow(await request('/api/admin/venues', { session: admin }))).some(row => row.id === venue.id));
    packageB = dataRow(await request('/api/admin/course-packages', { method: 'POST', session: admin,
      body: { name: `Restricted package ${unique}`, accessScope: 'PACKAGE_ONLY' } }, 201));
    assert.ok(numericId(packageB.id)); packageCleanup = ownedDelete(state, `/api/admin/course-packages/${packageB.id}`, admin);
  });
  await probe.run('admin-web', 'venue-user-create-list-and-real-coach-login', async request => {
    const password = randomUUID() + randomUUID();
    const row = dataRow(await request(`/api/admin/venues/${venue.id}/users`, { method: 'POST', session: admin,
      body: { username: `member-${unique}`, nickname: 'Direct venue member', password } }, 201));
    member = keep(row, password); assert.equal(row.role, 'venue'); assert.equal(row.venueId, venue.id);
    const listed = array(dataRow(await request(`/api/admin/venues/${venue.id}/users`, { session: admin })));
    assert.ok(listed.some(item => item.id === row.id && item.username === member.username && item.venueId === venue.id));
    const loggedIn = await loginClientAccount(request, 'coach-web', member); coachSession = loggedIn.session;
    assert.equal(loggedIn.profile.venueId, venue.id);
    assert.equal(dataRow(await request('/api/user/info', { session: coachSession })).venueId, venue.id);
  });
  await probe.run('admin-web', 'console-create-filter-bind-unbind-revoke', async request => {
    for (const role of ['venue', 'editor']) {
      const password = randomUUID() + randomUUID();
      const row = dataRow(await request('/api/admin/users', { method: 'POST', session: admin,
        body: { username: `${role}-${unique}`, password, role, coursePackageIds: role === 'editor' ? [a.package.id] : [] } }, 201));
      const credentials = keep(row, password); assert.equal(row.role, role); assert.equal(row.venueId, '');
      if (role === 'venue') coach = credentials; else editor = credentials;
      const users = array(dataRow(await request(`/api/admin/users?role=${role}&unbound=1&q=${unique}`, { session: admin })));
      assert.ok(users.some(item => item.id === row.id && item.username === row.username));
      assert.ok(users.every(item => item.role === role && !item.venueId && item.username.includes(unique)));
    }
    assert.equal(dataRow(await request(`/api/admin/venues/${venue.id}/bind-user`, { method: 'POST', session: admin, body: { userId: coach.id } })).venueId, venue.id);
    const first = await loginClientAccount(request, 'coach-web', coach);
    assert.equal(first.profile.venueId, venue.id);
    assert.ok(array(dataRow(await request(`/api/admin/venues/${venue.id}/users`, { session: admin }))).some(row => row.id === coach.id));
    assert.equal(array(dataRow(await request(`/api/admin/users?role=venue&unbound=1&q=${unique}`, { session: admin }))).some(row => row.id === coach.id), false);
    const detached = dataRow(await request(`/api/admin/users/${coach.id}/unbind`, { method: 'POST', session: admin, body: {} }));
    assert.equal(detached.venueId, ''); assert.equal(detached.accountNamespace, coach.username.toLowerCase());
    await revoked(request, first.session);
    assert.equal((await request('/api/browser-auth/coach-web/login', { method: 'POST', headers: { 'x-infini-client': 'coach-web' },
      body: { username: coach.username, password: coach.password } }, 403)).data.code, 'FORBIDDEN');
    assert.equal(dataRow(await request(`/api/admin/venues/${venue.id}/bind-user`, { method: 'POST', session: admin, body: { userId: coach.id } })).venueId, venue.id);
    assert.equal((await loginClientAccount(request, 'coach-web', coach)).profile.venueId, venue.id);
  });
  await probe.run('course-web', 'restricted-editor-cross-package-read-write-fence', async request => {
    editorSession = (await loginClientAccount(request, 'course-web', editor)).session;
    const profile = dataRow(await request('/api/user/info', { session: editorSession })); assert.deepEqual(profile.coursePackageIds, [a.package.id]);
    const visible = (await request(a.scoped('/api/meta') + '&includeSchedules=0', { session: editorSession })).data;
    assert.ok(visible.courses.some(row => row.id === a.course.id)); assert.ok(visible.actions.some(row => row.id === a.action.id));
    const grants = dataRow(await request(`/api/admin/users/${editor.id}/course-packages`, { method: 'PUT', session: admin, body: { coursePackageIds: [packageB.id] } }));
    assert.deepEqual(grants.coursePackageIds, [packageB.id]); await revoked(request, editorSession);
    const next = await loginClientAccount(request, 'course-web', editor); editorSession = next.session;
    assert.deepEqual(next.profile.coursePackageIds, [packageB.id]);
    const own = dataRow(await request('/api/actions', { method: 'POST', session: editorSession,
      headers: { 'x-course-package-id': String(packageB.id) }, body: { name: `Restricted action ${unique}`, coursePackageIds: [packageB.id], typeIds: [], media: null } }, 201));
    assert.ok(numericId(own.id)); const entry = ownedDelete(state, `/api/actions/${own.id}?coursePackageId=${packageB.id}`, state.browsers['course-web']); owned.push({ entry, route: `/api/actions/${own.id}?coursePackageId=${packageB.id}` });
    assert.deepEqual(own.coursePackageIds, [packageB.id]); assert.equal(own.author, editor.username);
    const ownMeta = (await request(`/api/meta?coursePackageId=${packageB.id}&includeSchedules=0`, { session: editorSession })).data;
    assert.ok(ownMeta.actions.some(row => row.id === own.id));
    const otherMeta = (await request(a.scoped('/api/meta') + '&includeSchedules=0', { session: editorSession })).data;
    assert.deepEqual(otherMeta.courses, []); assert.deepEqual(otherMeta.actions, []);
    assert.ok(nonempty((await request(a.scoped(`/api/courses/${a.course.id}`), { session: editorSession }, 404)).data.message));
    const before = dataRow(await request(a.scoped(`/api/actions/${a.action.id}`), { session: state.browsers['course-web'] }));
    assert.ok(nonempty((await request(a.scoped(`/api/actions/${a.action.id}`), { method: 'PUT', session: editorSession,
      body: { ...before, description: 'Must never be saved across packages' } }, 400)).data.message));
    assert.deepEqual(dataRow(await request(a.scoped(`/api/actions/${a.action.id}`), { session: state.browsers['course-web'] })), before);
    assert.equal(dataRow(await request(`/api/actions/${own.id}?coursePackageId=${packageB.id}`, { session: editorSession })).id, own.id);
    assert.equal((await request('/api/admin/users', { session: editorSession }, 403)).data.code, 403);
  });
  await probe.run('coach-web', 'restricted-coach-foreign-venue-and-existing-session-denied', async request => {
    const ownPackages = dataRow(await request('/api/coach/course-packages', { session: coachSession }));
    assert.equal(ownPackages.venue.id, venue.id); assert.deepEqual(ownPackages.packages, []);
    const spoofed = dataRow(await request(`/api/coach/course-packages?venueId=${encodeURIComponent(seed.venueId)}&accountNamespace=${encodeURIComponent(seed.namespace)}`, { session: coachSession }));
    assert.equal(spoofed.venue.id, venue.id); assert.deepEqual(spoofed.packages, []);
    const path = `/api/tv/playback-sessions/${encodeURIComponent(entities.playback.id)}?venueId=${encodeURIComponent(seed.venueId)}`;
    const actual = (await request(path, { session: state.browsers['coach-web'] })).data;
    assert.equal(actual.session.id, entities.playback.id); assert.equal(actual.session.accountNamespace, seed.namespace);
    assert.ok(nonempty((await request(path, { session: coachSession }, 404)).data.message));
    assert.equal((await request(`/api/admin/venues/${seed.venueId}/users`, { session: coachSession }, 403)).data.code, 403);
    assert.equal(dataRow(await request('/api/user/info', { session: coachSession })).venueId, venue.id);
  });
  await probe.run('admin-web', 'patch-profile-client-grants-password-revokes-browser-bearer', async request => {
    const nickname = `Updated editor ${unique}`;
    const patched = dataRow(await request(`/api/admin/users/${editor.id}`, { method: 'PATCH', session: admin, body: { nickname } }));
    assert.equal(patched.nickname, nickname);
    assert.equal(dataRow(await request('/api/user/info', { session: editorSession })).nickname, nickname);
    await request(`/api/admin/users/${editor.id}`, { method: 'PATCH', session: admin, body: { allowedClients: ['coach-web'] } });
    await revoked(request, editorSession);
    assert.equal((await request('/api/browser-auth/course-web/login', { method: 'POST', headers: { 'x-infini-client': 'course-web' },
      body: { username: editor.username, password: editor.password } }, 403)).data.code, 'FORBIDDEN');
    await request(`/api/admin/users/${editor.id}`, { method: 'PATCH', session: admin, body: { allowedClients: ['editor-web'] } });
    editorSession = (await loginClientAccount(request, 'course-web', editor)).session;
    assert.ok(nonempty(seed.compatBasicAuthorization));
    const basic = { authorization: seed.compatBasicAuthorization };
    const bearer = dataRow(await request('/api/app/login', { method: 'POST', headers: basic,
      body: { username: editor.username, password: editor.password, client: 'editor-web' } }));
    assert.ok(nonempty(bearer.access_token) && nonempty(bearer.refresh_token));
    assert.equal(dataRow(await request('/api/user/info', { headers: { authorization: `Bearer ${bearer.access_token}` } })).username, editor.username);
    const oldPassword = editor.password, nextPassword = randomUUID() + randomUUID();
    assert.equal(dataRow(await request(`/api/admin/users/${editor.id}`, { method: 'PATCH', session: admin, body: { password: nextPassword } })).id, editor.id);
    editor.password = nextPassword; await revoked(request, editorSession);
    assert.equal((await request('/api/user/info', { headers: { authorization: `Bearer ${bearer.access_token}` } }, 403)).data.code, 403);
    assert.equal((await request('/api/app/refresh', { method: 'POST', headers: basic, body: { refresh_token: bearer.refresh_token, client: 'editor-web' } }, 403)).data.code, 403);
    assert.equal((await request('/api/browser-auth/course-web/login', { method: 'POST', headers: { 'x-infini-client': 'course-web' },
      body: { username: editor.username, password: oldPassword } }, 403)).data.code, 'INVALID_CREDENTIALS');
    editorSession = (await loginClientAccount(request, 'course-web', editor)).session;
    assert.deepEqual(dataRow(await request('/api/user/info', { session: editorSession })).coursePackageIds, [packageB.id]);
    const row = array(dataRow(await request(`/api/admin/users?q=${encodeURIComponent(editor.username)}`, { session: admin }))).find(item => item.id === editor.id);
    assert.equal(row.nickname, nickname); assert.deepEqual(row.coursePackageIds, [packageB.id]);
  });
  for (const prefix of ['', '/api']) await probe.run('admin-web', prefix ? 'legacy-api-userinsert-real-editor' : 'legacy-root-userinsert-real-editor', async request => {
    const authorization = { authorization: seed.compatBasicAuthorization };
    assert.ok(nonempty(seed.compatBasicAuthorization));
    const token = dataRow(await request('/api/app/login', { method: 'POST', headers: authorization,
      body: { username: seed.username, password: seed.password, client: 'editor-web' } }));
    assert.ok(nonempty(token.access_token));
    const password = randomUUID() + randomUUID(), username = `legacy-${prefix ? 'api' : 'root'}-${unique}`;
    const body = { username, password, nickname: 'Legacy insert contract', role: 'editor', allowedClients: ['editor-web'], coursePackageIds: [packageB.id] };
    const bearer = { authorization: `Bearer ${token.access_token}` };
    const row = dataRow(await request(`${prefix}/user/insert`, { method: 'POST', headers: bearer, body }));
    const credentials = keep(row, password); assert.equal(row.username, username); assert.equal(row.role, 'editor'); assert.deepEqual(row.coursePackageIds, [packageB.id]);
    assert.ok(array(dataRow(await request(`${prefix}/user/list`, { headers: bearer }))).some(item => item.id === row.id && item.username === username));
    const loggedIn = await loginClientAccount(request, 'course-web', credentials);
    assert.deepEqual(dataRow(await request('/api/user/info', { session: loggedIn.session })).coursePackageIds, [packageB.id]);
    assert.deepEqual((await request(a.scoped('/api/meta') + '&includeSchedules=0', { session: loggedIn.session })).data.courses, []);
  });
  await probe.run('admin-web', 'isolated-accounts-retired-and-fixtures-removed', async request => {
    for (const account of accounts) { await account.retirement.run(); account.retirement.active = false; }
    await revoked(request, editorSession); await revoked(request, coachSession);
    const list = array(dataRow(await request(`/api/admin/users?q=${unique}`, { session: admin })));
    for (const account of accounts) {
      const row = list.find(item => item.id === account.credentials.id); assert.ok(row);
      assert.equal(row.venueId, ''); assert.deepEqual(row.coursePackageIds, []);
    }
    for (const item of owned) { assert.equal((await request(item.route, { method: 'DELETE', session: state.browsers['course-web'] })).data.ok, true); item.entry.active = false; }
    assert.equal((await request(`/api/admin/course-packages/${packageB.id}`, { method: 'DELETE', session: admin })).data.ok, true); packageCleanup.active = false;
    await request(`/api/admin/venues/${venue.id}`, { method: 'DELETE', session: admin }, 204); venueCleanup.active = false;
    assert.equal(array(dataRow(await request('/api/admin/venues', { session: admin }))).some(row => row.id === venue.id), false);
  });
}

export async function courseContracts(state) {
  const { probe } = state;
  const admin = state.browsers['admin-web'], session = state.browsers['course-web'];
  const unique = randomUUID().slice(0, 12);
  const a = state.artifacts;
  await probe.run('admin-web', 'isolated-package-setup', async request => {
    for (const [key, accessScope] of [['package', 'PACKAGE_ONLY'], ['globalPackage', 'GLOBAL']]) {
      const created = dataRow(await request('/api/admin/course-packages', { method: 'POST', session: admin, body: { name: `Client ${key} ${unique}`, accessScope } }, 201));
      assert.ok(numericId(created.id)); a[key] = created;
      a[`${key}Cleanup`] = ownedDelete(state, `/api/admin/course-packages/${created.id}`, admin);
    }
  });
  const packageId = a.package.id;
  const headers = { 'x-course-package-id': String(packageId) };
  const scoped = path => `${path}?coursePackageId=${packageId}`;
  a.scoped = scoped; a.headers = headers;
  await probe.run('course-web', 'types-merge-and-readback', async request => {
    for (const [resource, key] of [['action-types', 'actionType'], ['lesson-types', 'lessonType']]) {
      const body = { name: `Contract ${resource} ${unique}`, coursePackageIds: [packageId] };
      const created = dataRow(await request(`/api/${resource}`, { method: 'POST', session, headers, body }, 201));
      assert.ok(numericId(created.id)); assert.deepEqual(created.coursePackageIds, [packageId]); a[key] = created;
      assert.equal(dataRow(await request(`/api/${resource}`, { method: 'POST', session, headers, body }, 201)).id, created.id);
      assert.ok(array(dataRow(await request(scoped(`/api/${resource}`), { session }))).some(row => row.id === created.id && row.name === body.name));
    }
  });
  await probe.run('course-web', 'action-crud-global-owner-preserved', async request => {
    a.action = dataRow(await request('/api/actions', { method: 'POST', session, headers,
      body: { name: `Action ${unique}`, description: 'created', typeIds: [a.actionType.id], coursePackageIds: [packageId], media: null } }, 201));
    assert.ok(numericId(a.action.id)); a.actionCleanup = ownedDelete(state, scoped(`/api/actions/${a.action.id}`), session);
    const path = `/api/actions/${a.action.id}`;
    const updated = dataRow(await request(`${path}?coursePackageId=${a.globalPackage.id}`, { method: 'PUT', session,
      headers: { 'x-course-package-id': String(a.globalPackage.id) }, body: { ...a.action, description: 'updated via GLOBAL', coursePackageIds: [a.globalPackage.id] } }));
    assert.equal(updated.id, a.action.id); assert.deepEqual(updated.coursePackageIds, [packageId]);
    a.action = updated;
    assert.equal(dataRow(await request(scoped(path), { session })).description, updated.description);
    assert.ok(array(dataRow(await request(scoped('/api/actions'), { session }))).some(row => row.id === a.action.id));
    const missing = await request(`${path}/thumbnail`, { session, headers: { accept: 'image/jpeg' } }, 404);
    assert.ok(nonempty(missing.data.message));
  });
  await probe.run('course-web', 'course-create-full-detail-update-summary', async request => {
    const source = dataRow(await request(`/api/courses/${state.context.entities.createdCourse.id}?coursePackageId=7`, { session }));
    assert.ok(source.script?.training?.videoGroups?.length);
    const script = structuredClone(source.script);
    const rewrite = value => { if (!value || typeof value !== 'object') return; for (const [key, item] of Object.entries(value)) {
      if (key === 'actionId' && item) value[key] = String(a.action.id); else rewrite(item);
    } }; rewrite(script);
    script.metadata.name = `\u8bfe\u7a0b / Contract ${unique}`;
    a.course = dataRow(await request('/api/courses', { method: 'POST', session, headers, body: { name: script.metadata.name, version: `contract-${unique}`,
      coursePackageId: packageId, script, typeIds: [a.lessonType.id], description: 'original' } }, 201));
    assert.ok(numericId(a.course.id)); a.courseCleanup = ownedDelete(state, scoped(`/api/courses/${a.course.id}`), session);
    a.course = dataRow(await request(scoped(`/api/courses/${a.course.id}`), { method: 'PUT', session, headers, body: { ...a.course, description: 'changed metadata' } }));
    const detail = dataRow(await request(scoped(`/api/courses/${a.course.id}`), { session }));
    assert.equal(detail.id, a.course.id); assert.equal(detail.description, 'changed metadata'); assert.deepEqual(detail.script, a.course.script);
    const list = await request(scoped('/api/courses'), { session }); assert.equal(list.data.meta.detail, 'summary');
    const summary = array(list.data.data).find(row => row.id === a.course.id); assert.ok(summary); assert.equal(summary.script, undefined); assert.equal(summary.name, a.course.name);
    const full = await request(scoped('/api/courses') + '&detail=full', { session }); assert.deepEqual(full.data.data.find(row => row.id === a.course.id).script, detail.script);
    assert.ok(array(dataRow(await request(scoped('/api/courses/options'), { session }))).some(row => row.id === a.course.id && row.name === a.course.name));
    assert.equal((await request(scoped(`/api/actions/${a.action.id}`), { method: 'DELETE', session }, 409)).data.ok, false);
  });
  await probe.run('course-web', 'meta-editor-summary-mixed-and-scope', async request => {
    for (const path of ['/api/meta', '/api/editor/bootstrap']) {
      const summary = (await request(scoped(path) + '&includeSchedules=0&includeActions=0&includeTemplates=0', { session })).data;
      assert.equal(summary.coursesMode, 'summary'); assert.deepEqual(summary.actions, []); assert.deepEqual(summary.templates, { warmup: [], cooldown: [], training: [], course: [] });
      assert.deepEqual(summary.schedules, { currentWeek: [], lastWeek: [], history: [] });
      assert.ok(summary.courses.some(row => row.id === a.course.id)); assert.ok(summary.courses.every(row => !Object.hasOwn(row, 'script')));
      const mixed = (await request(scoped(path) + `&courseId=${a.course.id}&courseDetail=full&includeSchedules=0`, { session })).data;
      assert.equal(mixed.coursesMode, 'mixed'); assert.equal(mixed.courses.filter(row => row.script).length, 1);
      assert.deepEqual(mixed.courses.find(row => row.id === a.course.id).script, a.course.script);
      assert.ok(mixed.actions.some(row => row.id === a.action.id));
    }
    const seedScope = (await request('/api/meta?coursePackageId=7&includeSchedules=0', { session })).data;
    assert.equal(seedScope.actions.some(row => row.id === a.action.id), false);
    const global = (await request(`/api/meta?coursePackageId=${a.globalPackage.id}&includeSchedules=0`, { session })).data;
    assert.ok(global.actions.some(row => row.id === a.action.id && row.coursePackageIds.includes(packageId)));
  });
  for (const kind of ['warmup', 'cooldown', 'training', 'course']) await probe.run('course-web', `template-${kind}-crud`, async request => {
    const script = a.course.script;
    const content = kind === 'course' ? { script, sourceCourseId: a.course.id, courseName: a.course.name, typeIds: [a.lessonType.id] }
      : kind === 'training' ? { videoGroup: script.training.videoGroups[0] } : { section: script.sections[kind] };
    const draft = { kind, name: `${kind} ${unique}`, coursePackageIds: [packageId], coursePackageId: packageId, ...content };
    const created = dataRow(await request('/api/templates', { method: 'POST', session, headers, body: draft }, 201)); assert.ok(numericId(created.id));
    const path = scoped(`/api/templates/${created.id}`), entry = ownedDelete(state, path, session);
    const updated = dataRow(await request(path, { method: 'PUT', session, headers, body: { ...draft, name: `Updated ${draft.name}` } }));
    assert.equal(updated.id, created.id); assert.equal(updated.kind, kind); assert.equal(updated.name, `Updated ${draft.name}`);
    assert.equal(dataRow(await request(path, { session })).name, updated.name);
    assert.ok(array(dataRow(await request(scoped('/api/templates'), { session }))[kind]).some(row => row.id === created.id));
    assert.equal((await request(path, { method: 'DELETE', session })).data.ok, true); entry.active = false;
    assert.equal(array(dataRow(await request(scoped('/api/templates'), { session }))[kind]).some(row => row.id === created.id), false);
  });
  await probe.run('course-web', 'schedule-copy-conflict-overwrite-last-week-delete-fence', async request => {
    const week = async date => dataRow(await request(scoped('/api/schedules/week') + (date ? `&date=${date}` : ''), { session }));
    const current = await week(); assert.match(current.weekStart, /^\d{4}-\d{2}-\d{2}$/);
    const source = dayPlus(current.weekStart, -7), target = dayPlus(current.weekStart, 14);
    const remember = row => { assert.ok(numericId(row.id)); a.schedules ||= []; a.schedules.push({ row, entry: ownedDelete(state, `/api/schedules/${row.id}`, session) }); return row; };
    const create = async date => remember(dataRow(await request('/api/schedules', { method: 'POST', session, headers,
      body: { courseId: a.course.id, coursePackageId: packageId, date, beginTime: `${date}T12:00:00+08:00`, duration: 0 } }, 201)));
    await create(dayPlus(source, 6)); const occupied = await create(dayPlus(target, 2));
    const payload = { sourceWeekStart: source, targetWeekStart: target, coursePackageId: packageId, replaceExisting: false };
    assert.ok(nonempty((await request('/api/schedules/copy-week', { method: 'POST', session, body: payload }, 409)).data.message));
    assert.deepEqual((await week(target)).schedules.map(row => row.id), [occupied.id]);
    const copied = array(dataRow(await request('/api/schedules/copy-week', { method: 'POST', session, body: { ...payload, replaceExisting: true } })));
    copied.forEach(remember); assert.equal(copied.length, 1); assert.equal(copied[0].courseId, a.course.id); assert.equal(copied[0].date, dayPlus(target, 6));
    const targetRows = (await week(target)).schedules; assert.deepEqual(targetRows.map(row => row.id), copied.map(row => row.id)); assert.ok(targetRows.every(row => !row.script && !row.course?.script));
    const last = array(dataRow(await request('/api/schedules/copy-last-week', { method: 'POST', session, body: { coursePackageId: packageId } })));
    last.forEach(remember); assert.ok(last.some(row => row.courseId === a.course.id && row.date === dayPlus(current.weekStart, 6)));
    assert.ok(array(dataRow(await request(scoped('/api/schedules') + '&scope=CURRENTWEEK', { session }))).some(row => row.courseId === a.course.id));
    assert.equal((await request(scoped(`/api/courses/${a.course.id}`), { method: 'DELETE', session }, 409)).data.ok, false);
  });
}

export async function mediaContracts(state) {
  const bytes = state.context.fixtureMediaBytes;
  if (!Buffer.isBuffer(bytes) || bytes.length < 32) {
    state.pending.push({ clients: ['course-web', 'coach-ios'], reason: 'No real decodable fixtureMediaBytes provided; upload/thumbnail success not executed.' }); return;
  }
  const session = state.browsers['course-web'], a = state.artifacts;
  await state.probe.run('course-web', 'binary-upload-readback-real-thumbnail', async request => {
    const image = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=', 'base64');
    for (const [kind, type, content, extension] of [['video', 'video/mp4', bytes, 'mp4'], ['image', 'image/png', image, 'png']]) {
      const filename = `contract-${randomUUID()}-\u7d20\u6750.${extension}`;
      const media = dataRow(await request(`/api/upload/${kind}?filename=${encodeURIComponent(filename)}`, { method: 'POST', session, raw: content, headers: { 'content-type': type } }, 201));
      assert.equal(media.kind, kind); assert.equal(media.originalName, filename); assert.equal(media.sizeBytes, content.length); assert.equal(media.checksum, hash(content));
      const file = await request(localResource(media.url)); assert.deepEqual(file.bytes, content); assert.ok(file.headers.get('content-type').startsWith(type));
      if (kind === 'video') a.media = media;
    }
    a.action = dataRow(await request(a.scoped(`/api/actions/${a.action.id}`), { method: 'PUT', session, headers: a.headers, body: { ...a.action, media: a.media } }));
    assert.equal(a.action.media.checksum, hash(bytes));
    const path = `/api/actions/${a.action.id}/thumbnail`;
    const thumbnail = await request(path, { session, headers: { accept: 'image/jpeg' } });
    assert.ok(thumbnail.headers.get('content-type').startsWith('image/jpeg')); assert.equal(thumbnail.bytes.subarray(0, 3).toString('hex'), 'ffd8ff'); assert.ok(thumbnail.bytes.length > 100);
    const head = await request(path, { method: 'HEAD', session, headers: { accept: 'image/jpeg' } });
    assert.equal(Number(head.headers.get('content-length')), thumbnail.bytes.length); assert.equal(head.bytes.length, 0);
  });
}

export async function nativeTvContracts(state, client) {
  const { seed, entities } = state.context;
  const headers = { accept: 'application/json', 'x-infini-app-version': client === 'android-tv' ? '1.0.72' : '0.1.0',
    'x-infini-device-id': seed.deviceId, 'x-infini-namespace': seed.namespace, 'x-infini-screen-number': '1', 'x-infini-pair-token': seed.pairToken,
    ...(client === 'android-tv' ? { 'x-infini-client': 'tv-android' } : {}) };
  await state.probe.run(client, 'daily-single-checksum-real-script', async request => {
    const date = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Shanghai', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(entities.schedule.beginTime));
    const query = new URLSearchParams({ date, timeZone: 'Asia/Shanghai', accountNamespace: seed.namespace, deviceId: seed.deviceId, screenNumber: '1' });
    const full = (await request(`/api/tv/daily-bundle?${query}`, { headers })).data;
    const summary = (await request(`/api/tv/daily-checksum?${query}`, { headers })).data;
    assert.equal(full.date, date); assert.equal(full.checksum, summary.checksum); assert.ok(nonempty(full.checksum));
    assert.equal(full.scheduleCount, full.schedules.length); assert.equal(summary.scheduleCount, full.scheduleCount);
    const scheduled = array(full.schedules).find(row => String(row.id) === String(entities.schedule.id)); assert.ok(scheduled);
    assert.equal(scheduled.courseId, entities.createdCourse.id); assert.ok(scheduled.course.script.training.videoGroups.length);
    assert.equal(Date.parse(scheduled.beginTime), Date.parse(entities.schedule.beginTime)); assert.ok(nonempty(scheduled.contentChecksum));
    assert.equal(summary.schedules.find(row => String(row.id) === String(scheduled.id)).contentChecksum, scheduled.contentChecksum);
    const single = (await request(`/api/tv/schedule-bundle?scheduleId=${scheduled.id}&deviceId=${encodeURIComponent(seed.deviceId)}`, { headers })).data;
    assert.deepEqual(single.schedule, scheduled);
    const resources = array(single.resources); assert.ok(resources.length > 0);
    assert.equal(new Set(resources.map(row => row.url)).size, resources.length);
    for (const resource of resources) {
      const bytes = (await request(localResource(resource.url), { headers: { 'x-infini-device-id': seed.deviceId, 'x-infini-media-intent': 'cache' } })).bytes;
      assert.equal(bytes.length, resource.sizeBytes); assert.equal(hash(bytes), resource.checksum);
    }
    const current = (await request(`/api/tv/playback-sessions/current?${new URLSearchParams({ deviceId: seed.deviceId, accountNamespace: seed.namespace, screenNumber: '1' })}`, { headers })).data;
    assert.ok(current.serverNowMs > 1_000_000_000_000); assert.ok(Object.hasOwn(current, 'session'));
    if (current.session) { assert.ok(['ENDED', 'TERMINATED'].includes(current.session.state)); assert.equal(current.session.id, entities.playback.id); }
  });
  await state.probe.run(client, 'diagnostic-ack-exact-retry', async request => {
    const id = client === 'flutter-tv' ? hash(randomUUID()) : randomUUID();
    const event = { id, type: 'NETWORK_ERROR', code: 'CONTRACT_SYNTHETIC', message: 'Isolated client contract',
      ...(client === 'flutter-tv' ? { time: new Date().toISOString() } : { occurredAt: new Date().toISOString() }) };
    for (const expected of [201, 200]) {
      const ack = dataRow(await request('/api/tv/diagnostics', { method: 'POST', headers: { ...headers, 'content-type': 'application/x-ndjson', 'x-infini-log-id': id }, raw: JSON.stringify(event) + '\n' }, expected));
      assert.equal(ack.logId, id); assert.equal(ack.duplicate, expected === 200);
    }
    state.artifacts.diagnosticIds ||= []; state.artifacts.diagnosticIds.push(id);
  });
  await packageDownload(state, client, headers);
}

async function packageDownload(state, client, headers = {}) {
  await state.probe.run(client, 'apk-list-download-integrity', async request => {
    const expected = state.context.entities.apk;
    const packages = array(dataRow(await request(`/api/app-packages?platform=tv&_=${Date.now()}`, { headers })).packages);
    assert.ok(packages.length); assert.ok(packages.every(row => row.platform === 'tv'));
    const pkg = packages.find(row => String(row.id) === String(expected.id)); assert.ok(pkg);
    for (const field of ['filename', 'version', 'checksum', 'sizeBytes', 'downloadPath']) assert.equal(pkg[field], expected[field]);
    const file = await request(localResource(pkg.downloadPath)); assert.equal(file.bytes.length, pkg.sizeBytes); assert.equal(hash(file.bytes), pkg.checksum);
    const head = await request(pkg.downloadPath, { method: 'HEAD' }); assert.equal(Number(head.headers.get('content-length')), pkg.sizeBytes); assert.equal(head.bytes.length, 0);
  });
}
export async function downloadContracts(state) { await packageDownload(state, 'download-web'); }

export async function simulatorContracts(state) {
  const session = state.browsers['course-web'], a = state.artifacts;
  await state.probe.run('websimulator', 'one-full-course-media-and-diagnostic-replay', async request => {
    const payload = (await request(a.scoped('/api/meta') + `&courseId=${a.course.id}&courseDetail=full&includeSchedules=0&includeTemplates=0`, { session })).data;
    assert.equal(payload.coursesMode, 'mixed'); assert.deepEqual(payload.courses.filter(row => row.script).map(row => row.id), [a.course.id]);
    assert.ok(payload.actions.some(row => row.id === a.action.id)); assert.deepEqual(payload.schedules, { currentWeek: [], lastWeek: [], history: [] });
    const resource = a.media || state.context.entities.media;
    if (a.media) assert.equal(payload.actions.find(row => row.id === a.action.id).media.checksum, a.media.checksum);
    const file = await request(localResource(resource.url), { session }); assert.equal(hash(file.bytes), resource.checksum); assert.equal(file.bytes.length, resource.sizeBytes);
    const range = await request(resource.url, { headers: { range: 'bytes=0-2' } }, 206); assert.deepEqual(range.bytes, file.bytes.subarray(0, 3));
    const head = await request(resource.url, { method: 'HEAD' }); assert.equal(Number(head.headers.get('content-length')), file.bytes.length);
    const id = randomUUID(), event = { id, occurredAt: new Date().toISOString(), type: 'DOWNLOAD_ERROR', code: 'CONTRACT_SYNTHETIC', message: 'Synthetic simulator event', context: { courseId: a.course.id, component: 'media-cache' } };
    for (const expected of [201, 200]) {
      const ack = dataRow(await request('/api/websimulator/diagnostics', { method: 'POST', session,
        headers: { 'content-type': 'application/x-ndjson', 'x-infini-log-id': id }, raw: JSON.stringify(event) + '\n' }, expected));
      assert.equal(ack.logId, id); assert.equal(ack.duplicate, expected === 200);
    }
  });
}

export async function consoleReadContracts(state) {
  const { seed, entities } = state.context;
  await state.probe.run('admin-web', 'actual-venues-users-packages-devices', async request => {
    const session = state.browsers['admin-web'];
    assert.ok(array(dataRow(await request('/api/admin/venues', { session }))).some(row => row.id === seed.venueId));
    assert.ok(array(dataRow(await request('/api/admin/users', { session }))).some(row => row.username === seed.username));
    assert.ok(array(dataRow(await request('/api/admin/course-packages', { session }))).some(row => row.id === 7));
    const devices = dataRow(await request('/api/admin/tv-devices', { session }));
    assert.ok(array(Array.isArray(devices) ? devices : devices.devices).some(row => row.deviceId === seed.deviceId));
  });
  for (const client of ['coach-web', 'coach-ios']) await state.probe.run(client, 'venue-packages-screens-and-ended-session', async request => {
    const session = client === 'coach-ios' ? await state.context.login('coach-web') : state.browsers['coach-web'];
    if (client === 'coach-ios') cleanup(state, 'ios-session', async () => { assert.equal((await state.context.requestForCleanup('/api/browser-auth/coach-web/logout', { method: 'POST', body: {}, session })).status, 200); });
    const options = { session, headers: { accept: 'application/json' } };
    const packages = dataRow(await request('/api/coach/course-packages', options));
    assert.ok(array(packages.packages).some(row => Number(row.id) === 7)); assert.equal(Number(packages.activeCoursePackageId), 7);
    const screens = (await request('/api/tv/screens', options)).data;
    assert.ok(array(screens.screens).some(row => row.deviceId === seed.deviceId && row.screenNumber === 1 && typeof row.online === 'boolean'));
    const current = (await request(`/api/tv/playback-sessions/current?venueId=${encodeURIComponent(seed.venueId)}&accountNamespace=${encodeURIComponent(seed.namespace)}`, options)).data;
    assert.ok(current.serverNowMs > 1_000_000_000_000); assert.ok(Object.hasOwn(current, 'session'));
    if (current.session) { assert.equal(current.session.id, entities.playback.id); assert.ok(['ENDED', 'TERMINATED'].includes(current.session.state)); }
    const detail = (await request(`/api/tv/schedule-bundle?scheduleId=${entities.schedule.id}`, options)).data.schedule;
    assert.equal(detail.courseId, entities.createdCourse.id); assert.ok(detail.course.script.training.videoGroups.length);
    if (client === 'coach-ios' && state.artifacts.media) {
      const image = await request(`/api/actions/${state.artifacts.action.id}/thumbnail`, { session, headers: { accept: 'image/jpeg' } });
      assert.equal(image.bytes.subarray(0, 3).toString('hex'), 'ffd8ff');
      const range = await request(state.artifacts.media.url, { headers: { range: 'bytes=0-15' } }, 206);
      assert.deepEqual(range.bytes, state.context.fixtureMediaBytes.subarray(0, 16));
    }
  });
  await state.probe.run('ops-web', 'real-overview-events-and-uploaded-diagnostics', async request => {
    const session = state.browsers['ops-web'];
    const overview = dataRow(await request(`/api/ops/overview?namespace=${encodeURIComponent(seed.namespace)}`, { session }));
    assert.equal(overview.server.dbSafety.backend, 'postgresql'); assert.equal(Object.keys(overview.server.dbSafety.databaseBytesByOwner).length, 5);
    assert.ok(overview.appPackages.tv.some(row => row.id === entities.apk.id));
    assert.ok(overview.screens.items.some(row => row.deviceId === seed.deviceId));
    const events = array(dataRow(await request(`/api/ops/mqtt/events?namespace=${encodeURIComponent(seed.namespace)}&limit=200`, { session })).items);
    assert.ok(events.some(row => row.payload?.type === 'install_app_update'));
    const diagnostics = dataRow(await request(`/api/ops/tv-diagnostics?deviceId=${encodeURIComponent(seed.deviceId)}&limit=200`, { session }));
    for (const id of state.artifacts.diagnosticIds) assert.ok(array(diagnostics.items).some(row => row.logId === id || row.id === id));
  });
}

export async function legacyTokenContracts(state) {
  const { seed } = state.context;
  if (!nonempty(seed.compatBasicAuthorization)) {
    state.pending.push({ clients: ['legacy-basic-bearer'], reason: 'No explicit configured Basic credential was provided; no login/refresh/Bearer assertion executed.' }); return;
  }
  for (const prefix of ['', '/api']) await state.probe.run('legacy-basic-bearer', prefix ? 'api-aliases' : 'root-aliases', async request => {
    const headers = { authorization: seed.compatBasicAuthorization };
    const credentials = { username: seed.username, password: seed.password, client: 'course-web' };
    let token = dataRow(await request(`${prefix}/app/login`, { method: 'POST', headers, body: credentials }));
    assert.ok(nonempty(token.access_token) && nonempty(token.refresh_token));
    for (const method of ['POST', 'GET']) {
      const route = `${prefix}/app/refresh` + (method === 'GET' ? `?refresh_token=${encodeURIComponent(token.refresh_token)}` : '');
      token = dataRow(await request(route, { method, headers, ...(method === 'POST' ? { body: { refresh_token: token.refresh_token, client: 'course-web' } } : {}) }));
      assert.ok(nonempty(token.access_token) && nonempty(token.refresh_token));
      const identity = dataRow(await request(`${prefix}/user/info`, { headers: { authorization: `Bearer ${token.access_token}` } }));
      assert.equal(identity.username, seed.username);
      const users = array(dataRow(await request(`${prefix}/user/list`, { headers: { authorization: `Bearer ${token.access_token}` } })));
      assert.ok(users.some(row => row.username === seed.username));
    }
  });
}

async function deletionContracts(state) {
  const a = state.artifacts, session = state.browsers['course-web'];
  await state.probe.run('course-web', 'own-schedules-course-action-delete-readback', async request => {
    for (const { row, entry } of a.schedules || []) {
      assert.equal((await request(`/api/schedules/${row.id}`, { method: 'DELETE', session })).data.ok, true); entry.active = false;
    }
    assert.equal((await request(a.scoped(`/api/courses/${a.course.id}`), { method: 'DELETE', session })).data.ok, true); a.courseCleanup.active = false;
    assert.ok(nonempty((await request(a.scoped(`/api/courses/${a.course.id}`), { session }, 404)).data.message));
    assert.equal((await request(a.scoped(`/api/actions/${a.action.id}`), { method: 'DELETE', session })).data.ok, true); a.actionCleanup.active = false;
    assert.equal(array(dataRow(await request(a.scoped('/api/actions'), { session }))).some(row => row.id === a.action.id), false);
  });
  await state.probe.run('admin-web', 'own-package-delete-readback', async request => {
    const session = state.browsers['admin-web'];
    for (const key of ['globalPackage', 'package']) {
      assert.equal((await request(`/api/admin/course-packages/${a[key].id}`, { method: 'DELETE', session })).data.ok, true);
      a[`${key}Cleanup`].active = false;
      assert.equal(array(dataRow(await request('/api/admin/course-packages', { session }))).some(row => row.id === a[key].id), false);
    }
  });
}
async function browserLogoutContracts(state) {
  for (const [client, session] of Object.entries(state.browsers)) await state.probe.run(client, 'independent-logout-revocation', async request => {
    assert.equal((await request(`/api/browser-auth/${client}/logout`, { method: 'POST', session, body: {} })).data.ok, true);
    state.browserCleanup[client].active = false;
    assert.equal((await request(`/api/browser-auth/${client}/refresh`, { method: 'POST', session, body: {} }, 401)).data.code, 'SESSION_EXPIRED');
  });
}
