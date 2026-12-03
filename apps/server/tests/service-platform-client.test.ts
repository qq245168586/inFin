import { describe, expect, it } from 'vitest';
import { RemoteIdentityPort } from '../src/services/service-runtime/platform-client.js';
const client = (value: unknown) => new RemoteIdentityPort({ call: async <T>() => value as T });
describe('remote identity response validation', () => {
  it('distinguishes malformed identity from genuinely expired credentials', async () => {
    await expect(client(null).resolveBearer('token')).resolves.toBe(null);
    for (const value of [{}, { id: 0, role: 'superadmin', username: 'admin' }, { id: 1, username: 'admin' }]) {
      await expect(client(value).resolveBearer('token')).rejects.toMatchObject({ status: 503 });
    }
  });
  it('keeps public browser identity separate from internal Bearer without disguising transport bugs as expiry', async () => {
    await expect(client({ error: 'SESSION_EXPIRED' }).resolve('course-web', 'cookie')).resolves.toEqual({ error: 'SESSION_EXPIRED' });
    for (const value of [{}, { error: 'UNKNOWN' }, { data: { access_token: 'one' }, accessToken: '' }]) {
      await expect(client(value).resolve('course-web', 'cookie')).rejects.toMatchObject({ status: 503 });
    }
    await expect(client({ data: { access_token: 'public-id' }, accessToken: 'internal-bearer' }).resolve('course-web', 'cookie')).resolves.toHaveProperty('accessToken', 'internal-bearer');
  });
  it('only returns actual credential denial or a complete login result', async () => {
    await expect(client(null).login('course-web', 'user', 'pass')).resolves.toBe(null);
    await expect(client({ denied: true }).login('course-web', 'user', 'pass')).resolves.toEqual({ denied: true });
    await expect(client({ token: 'cookie', data: {} }).login('course-web', 'user', 'pass')).rejects.toMatchObject({ status: 503 });
  });
});
