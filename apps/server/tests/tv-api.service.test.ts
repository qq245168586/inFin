import { describe, expect, it } from 'vitest';
import { TvBundleService, type TvBundleReadPorts } from '../src/services/tv-api/service.js';
function ports(): TvBundleReadPorts {
  return { devices: { resolveNamespace: async () => 'venue-test' }, coach: { activePackage: async () => ({ coursePackageId: 8, revision: '1' }) },
    course: { snapshot: async () => ({ courses: [], schedules: [], actions: [] }) }, assets: { mediaByUrls: async () => [] } };
}
describe('TV service dependency boundaries', () => {
  it('requests only the server-date active package and never invents a fallback package', async () => {
    const dependencies = ports(); let received;
    dependencies.course.snapshot = async input => { received = input; return { courses: [], schedules: [], actions: [] }; };
    const service = new TvBundleService(dependencies, () => new Date('2026-12-02T16:30:00Z'));
    expect((await service.daily()).coursePackageId).toBe(8);
    expect(received).toEqual({ date: '2026-12-03', timeZone: 'Asia/Shanghai', coursePackageId: 8 });
  });
  it('rejects a package switch during composition instead of returning the old package as current', async () => {
    const dependencies = ports(); let calls = 0;
    dependencies.coach.activePackage = async () => ({ coursePackageId: ++calls === 1 ? 8 : 9, revision: String(calls) });
    await expect(new TvBundleService(dependencies).daily()).rejects.toMatchObject({ status: 503 });
  });
  it('propagates dependency errors and does not manufacture an empty successful bundle', async () => {
    const dependencies = ports(); dependencies.course.snapshot = async () => { throw new Error('unavailable'); };
    await expect(new TvBundleService(dependencies).daily()).rejects.toThrow('unavailable');
    await expect(new TvBundleService(dependencies).schedule(7)).rejects.toThrow('unavailable');
  });
});
