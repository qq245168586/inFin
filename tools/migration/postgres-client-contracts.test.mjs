import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFile } from 'node:fs/promises';
import { createContractProbe, parseRouteInventory, runPostgresClientContracts, loginClientAccount, retireContractAccount } from './postgres-client-contracts.mjs';

test('audited inventory retains methods, aliases and distinct literal routes', async () => {
  const inventory = parseRouteInventory(await readFile(new URL('../../apps/server/tests/contracts/gateway-routes.txt', import.meta.url), 'utf8'));
  assert.ok(inventory.length >= 112);
  assert.equal(new Set(inventory).size, inventory.length);
  assert.ok(inventory.includes('GET /api/courses/options'));
  assert.ok(inventory.includes('GET /app/refresh'));
  assert.throws(() => parseRouteInventory('GET /api/a\nGET /api/a'), /inventory/);
});

test('only a completed business assertion counts; query values, credentials and bodies never enter evidence', async () => {
  const probe = createContractProbe({ inventory: ['GET /api/courses/:value', 'GET /api/courses/options', 'GET /api/meta'],
    assertCase: async (_name, work) => work(), request: async () => ({ status: 200, data: { data: { id: 17 } } }) });
  await probe.run('course-web', 'detail', async request => {
    const result = await request('/api/courses/17?accessToken=SECRET', { headers: { authorization: 'Bearer SECRET' } }, 200);
    assert.equal(result.data.data.id, 17);
  });
  const report = probe.report();
  assert.deepEqual(report.validatedSuccessfulRoutes, ['GET /api/courses/:value']);
  assert.deepEqual(report.remainingRoutes, ['GET /api/courses/options', 'GET /api/meta']);
  assert.equal(JSON.stringify(report).includes('SECRET'), false);
  assert.equal(report.finalAcceptance, false);
});

test('401 route hits and malformed 200 business payloads are failures, never positive coverage', async () => {
  for (const response of [{ status: 401, data: { code: 'SESSION_EXPIRED' } }, { status: 200, data: { data: [] } }]) {
    const probe = createContractProbe({ inventory: ['GET /api/courses'], assertCase: async (_name, work) => work(), request: async () => response });
    await assert.rejects(probe.run('course-web', 'list', async request => {
      const result = await request('/api/courses', {}, 200);
      assert.ok(result.data.data.some(row => row.id === 17), 'RAW_SECRET_MUST_NOT_LEAK');
    }), error => {
      assert.equal(error.message, 'CLIENT_CONTRACT_FAILED:client-contract-course-web-list');
      assert.equal(JSON.stringify(error.report).includes('RAW_SECRET'), false); return true;
    });
    assert.deepEqual(probe.report().validatedSuccessfulRoutes, []);
    assert.deepEqual(probe.report().remainingRoutes, ['GET /api/courses']);
  }
});

test('literal routes win over parameters; validated negative boundaries do not replace successful coverage', async () => {
  const inventory = ['GET /api/courses/:value', 'GET /api/courses/options'];
  const probe = createContractProbe({ inventory, assertCase: async (_name, work) => work(), request: async () => ({ status: 404, data: { message: 'missing' } }) });
  await probe.run('course-web', 'missing-option', async request => {
    assert.equal((await request('/api/courses/options', {}, 404)).data.message, 'missing');
  });
  assert.deepEqual(probe.report().cases[0].requests, [{ route: 'GET /api/courses/options', status: 404 }]);
  assert.deepEqual(probe.report().remainingRoutes, inventory);
});

test('transport errors and aborted work are sanitized and cannot leave a passed case', async () => {
  const probe = createContractProbe({ inventory: ['GET /api/meta'], assertCase: async (_name, work) => work(),
    request: async () => { throw new Error('postgres password=SECRET'); } });
  await assert.rejects(probe.run('course-web', 'outage', request => request('/api/meta', {}, 200)), /CLIENT_CONTRACT_FAILED/);
  assert.equal(JSON.stringify(probe.report()).includes('SECRET'), false);
  assert.equal(probe.report().cases[0].status, 'failed');
});

test('missing required real context fails before any HTTP and does not silently skip', async () => {
  let count = 0;
  await assert.rejects(runPostgresClientContracts({ request: async () => { count++; }, assertCase: async (_name, work) => work(), context: {} }), /CLIENT_CONTRACT_CONTEXT/);
  assert.equal(count, 0);
});

test('aborted scenario and assertCase that did not invoke work cannot report success', async () => {
  const signal = AbortSignal.abort();
  let requests = 0;
  const probe = createContractProbe({ signal, inventory: ['GET /api/meta'], assertCase: async (_name, work) => work(),
    request: async () => { requests++; return { status: 200 }; } });
  await assert.rejects(probe.run('course-web', 'aborted', request => request('/api/meta')), /CLIENT_CONTRACT_FAILED/);
  assert.equal(requests, 0); assert.equal(probe.report().cases[0].status, 'failed');
  const swallowed = createContractProbe({ inventory: ['GET /api/meta'], assertCase: async () => {}, request: async () => ({ status: 200 }) });
  await assert.rejects(swallowed.run('course-web', 'not-run', request => request('/api/meta')), /CLIENT_CONTRACT_FAILED/);
  assert.deepEqual(swallowed.report().validatedSuccessfulRoutes, []);
});

test('failure after a valid HTTP response leaves the whole case unvalidated', async () => {
  const probe = createContractProbe({ inventory: ['POST /api/courses', 'GET /api/courses/:value'],
    assertCase: async (_name, work) => work(), request: async () => ({ status: 201, data: { data: { id: 91 } } }) });
  await assert.rejects(probe.run('course-web', 'create-but-not-readback', async request => {
    await request('/api/courses', { method: 'POST' }, 201);
    throw new Error('SECRET_READBACK_FAILED');
  }), /CLIENT_CONTRACT_FAILED/);
  assert.equal(probe.report().cases[0].requests.length, 1);
  assert.deepEqual(probe.report().validatedSuccessfulRoutes, []);
});

test('restricted account login checks real identity, role and the selected HttpOnly cookie', async () => {
  const calls = [];
  const result = await loginClientAccount(async (route, options) => {
    calls.push({ route, options });
    return { status: 200, headers: new Headers({ 'set-cookie': 'infini-session-course-web=private; Path=/; HttpOnly' }),
      data: { data: { token_type: 'Session', access_token: 'public', username: 'isolated-editor', role: 'editor', id: 55 } } };
  }, 'course-web', { username: 'isolated-editor', password: 'unit-only', role: 'editor', id: 55 });
  assert.deepEqual(result.session, { client: 'course-web', cookie: 'infini-session-course-web=private', id: 'public' });
  assert.equal(calls[0].route, '/api/browser-auth/course-web/login');
  assert.equal(calls[0].options.headers['x-infini-client'], 'course-web');
  assert.deepEqual(calls[0].options.body, { username: 'isolated-editor', password: 'unit-only' });
});

test('restricted login cannot substitute the seed administrator or an unrelated cookie', async () => {
  for (const change of [{ username: 'seed-admin' }, { role: 'superadmin' }, { id: 99 }, { token_type: 'Bearer' }]) {
    await assert.rejects(loginClientAccount(async () => ({ status: 200,
      headers: new Headers({ 'set-cookie': 'infini-session-course-web=private; HttpOnly' }),
      data: { data: { username: 'editor', role: 'editor', id: 55, token_type: 'Session', access_token: 'public', ...change } },
    }), 'course-web', { username: 'editor', password: 'unit-only', role: 'editor', id: 55 }));
  }
  await assert.rejects(loginClientAccount(async () => ({ status: 200,
    headers: new Headers({ 'set-cookie': 'infini-session-admin-web=private; HttpOnly' }),
    data: { data: { username: 'editor', role: 'editor', id: 55, token_type: 'Session', access_token: 'public' } },
  }), 'course-web', { username: 'editor', password: 'unit-only', role: 'editor', id: 55 }));
});

test('account retirement clears grants and binding even if another cleanup step fails', async () => {
  const calls = [];
  await assert.rejects(retireContractAccount(async (route, options) => {
    calls.push({ route, method: options.method });
    if (options.method === 'PATCH') throw new Error('SECRET database failure');
    return { status: 200, data: { data: { id: 55, username: 'editor', coursePackageIds: [], venueId: '', accountNamespace: 'editor' } } };
  }, { client: 'admin-web' }, 55), error => {
    assert.equal(error.message, 'CLIENT_ACCOUNT_RETIREMENT_FAILED'); return true;
  });
  assert.deepEqual(calls.map(row => row.method), ['PATCH', 'PUT', 'POST']);
  assert.equal(calls[2].route, '/api/admin/users/55/unbind');
});
