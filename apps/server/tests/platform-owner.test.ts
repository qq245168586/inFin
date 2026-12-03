import { randomBytes } from 'node:crypto';
import { describe, it, expect, vi } from 'vitest';
import { createPlatformOwner } from '../src/services/platform-auth/owner.js';
import { createRemoteCoachVenueProfile, createRemoteCoursePackageCatalog, PLATFORM_DEPENDENCY_RPC } from '../src/services/platform-auth/dependency-rpc.js';

function context() {
  const query = vi.fn(async (_sql: string) => ({ rows: [], rowCount: 0, fields: [], command: 'SELECT', oid: 0 }));
  const transaction = vi.fn(async (fn: any) => fn({ query }));
  const close = vi.fn(); const call = vi.fn(); const rpc = vi.fn((_owner: string) => ({ call }));
  const ctx: any = { config: { name: 'platform', internalToken: randomBytes(32).toString('hex'), env: {
    INFINI_PRESERVATION_KEY_HEX: randomBytes(32).toString('hex'), INFINI_PRESERVATION_KEY_ID: 'unit-key'
  } }, uow: { transaction, close }, rpc };
  Object.defineProperty(ctx, 'identity', { get() { throw new Error('Must not resolve platform identity via RPC'); } });
  return { ctx, query, transaction, rpc, call, close };
}

describe('platform owner factory', () => {
  it('constructs local auth and SQL repositories without I/O or remote self identity', async () => {
    const f = context(); const app = await createPlatformOwner(f.ctx);
    expect(app.handlers).toHaveLength(2); expect(app.close).toBeTypeOf('function');
    expect(f.rpc.mock.calls.map(c => c[0])).toEqual(['course', 'coach', 'device']);
    expect(f.call).not.toHaveBeenCalled(); expect(f.transaction).not.toHaveBeenCalled(); expect(f.close).not.toHaveBeenCalled();
    await app.readiness(); expect(f.query).toHaveBeenCalledTimes(12);
    expect(f.query.mock.calls.every(c => String(c[0]).startsWith('SELECT '))).toBe(true);
    expect(f.call).not.toHaveBeenCalled();
    await app.close?.(); expect(f.close).not.toHaveBeenCalled();
  });
  it.each([undefined, '', 'a'.repeat(63), 'g'.repeat(64), ' '.repeat(64)])('rejects invalid key material before dependency construction: %j', async value => {
    const f = context(); f.ctx.config.env.INFINI_PRESERVATION_KEY_HEX = value;
    await expect(createPlatformOwner(f.ctx)).rejects.toThrow('INFINI_PRESERVATION_KEY_HEX');
    expect(f.rpc).not.toHaveBeenCalled(); expect(f.transaction).not.toHaveBeenCalled();
  });
  it.each([undefined, '', ' ', 'placeholder', 'REDACTED_CONFIGURE_LOCALLY', ' key '])('requires explicit valid key ID: %j', async value => {
    const f = context(); f.ctx.config.env.INFINI_PRESERVATION_KEY_ID = value;
    await expect(createPlatformOwner(f.ctx)).rejects.toThrow('INFINI_PRESERVATION_KEY_ID');
  });
  it('requires the platform database and a strong internal credential', async () => {
    const f = context(); f.ctx.uow = undefined; await expect(createPlatformOwner(f.ctx)).rejects.toThrow('unit of work');
    const g = context(); g.ctx.config.name = 'coach'; await expect(createPlatformOwner(g.ctx)).rejects.toThrow('platform owner');
    const h = context(); h.ctx.config.internalToken = 'short'; await expect(createPlatformOwner(h.ctx)).rejects.toThrow('credential');
  });
  it('readiness reports dependency failure without exposing SQL details or closing the borrowed pool', async () => {
    const f = context(); f.transaction.mockRejectedValue(new Error('private database detail'));
    const app = await createPlatformOwner(f.ctx);
    await expect(app.readiness()).rejects.toMatchObject({ code: 'SERVICE_DEPENDENCY_UNAVAILABLE', message: 'Service dependency unavailable.' });
    expect(f.close).not.toHaveBeenCalled();
  });
});

describe('platform remote read ports', () => {
  it('preserves requested package ordering and validates the course response', async () => {
    const call = vi.fn(async () => ({ ids: [1, 2] }));
    const port = createRemoteCoursePackageCatalog({ call } as any);
    expect(await port.existingPackageIds([2, 1, 2, 9])).toEqual([2, 1]);
    expect(call).toHaveBeenCalledWith(PLATFORM_DEPENDENCY_RPC.coursePackages, { ids: [2, 1, 9] });
    expect(await port.existingPackageIds([])).toEqual([]); expect(call).toHaveBeenCalledTimes(1);
  });
  it.each([null, [], { ids: [99] }, { ids: ['1'] }, { ids: [1, 1] }])('rejects invalid or widening course projection %j', async result => {
    const call = vi.fn(async () => result); const port = createRemoteCoursePackageCatalog({ call } as any);
    await expect(port.existingPackageIds([1])).rejects.toMatchObject({ code: 'SERVICE_DEPENDENCY_UNAVAILABLE' });
    expect(call).toHaveBeenCalledTimes(1);
  });
  it('accepts explicit empty coach state and only returns declared fields', async () => {
    const call = vi.fn(async () => ({ coursePackageIds: [], activeCoursePackageId: null, internalSecret: 'never forward' }));
    const port = createRemoteCoachVenueProfile({ call } as any);
    expect(await port.readVenuePackages('venue-a')).toEqual({ coursePackageIds: [], activeCoursePackageId: null });
    expect(call).toHaveBeenCalledWith(PLATFORM_DEPENDENCY_RPC.coachVenuePackages, { venueId: 'venue-a' });
  });
  it.each([null, {}, { coursePackageIds: [1], activeCoursePackageId: 2 }, { coursePackageIds: ['1'], activeCoursePackageId: 1 }, { coursePackageIds: [], activeCoursePackageId: null, currentCoursePackageId: '1' }])('rejects incomplete coach projection without inventing defaults %j', async result => {
    const port = createRemoteCoachVenueProfile({ call: vi.fn(async () => result) } as any);
    await expect(port.readVenuePackages('venue-a')).rejects.toMatchObject({ code: 'SERVICE_DEPENDENCY_UNAVAILABLE' });
  });
  it('does not retry failed dependency calls', async () => {
    const failure = new Error('unavailable'); const call = vi.fn(async () => { throw failure; });
    await expect(createRemoteCoachVenueProfile({ call } as any).readVenuePackages('venue-a')).rejects.toBe(failure);
    expect(call).toHaveBeenCalledTimes(1);
  });
});
