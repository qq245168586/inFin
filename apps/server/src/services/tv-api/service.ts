import { normalizedDate } from '../course-schedules/calendar.js';
import { ServiceDependencyError } from '../service-runtime/internal.js';
import { buildDailyBundle, buildScheduleBundle, projectDailyChecksum, resolveScriptResources, type TvContentSnapshot } from './bundles.js';

export interface TvBundleReadPorts {
  devices: { resolveNamespace(input: { accountNamespace: string; deviceId: string; screenNumber: string }): Promise<string> };
  coach: { activePackage(namespace: string): Promise<{ coursePackageId: number; revision: string }> };
  course: { snapshot(input: { date?: string; timeZone?: string; coursePackageId?: number; scheduleId?: number }): Promise<TvContentSnapshot> };
  assets: { mediaByUrls(urls: readonly string[]): Promise<Record<string, any>[]> };
}
export interface TvDailyInput { date?: string; timeZone?: string; accountNamespace?: string; deviceId?: string; screenNumber?: string }

/** Read-only composition: no JSON store, database credentials or session mutation. */
export class TvBundleService {
  constructor(private readonly ports: TvBundleReadPorts, private readonly now: () => Date = () => new Date()) {}

  private async media(snapshot: TvContentSnapshot) {
    const urls = new Set<string>();
    for (const course of snapshot.courses) for (const item of resolveScriptResources(course.script, snapshot.actions, []).resources) urls.add(item.url);
    return urls.size ? this.ports.assets.mediaByUrls([...urls]) : [];
  }

  async daily(input: TvDailyInput = {}) {
    const now = this.now(); const timeZone = input.timeZone || 'Asia/Shanghai';
    const date = normalizedDate(input.date, now, timeZone);
    const namespace = await this.ports.devices.resolveNamespace({ accountNamespace: input.accountNamespace || '',
      deviceId: input.deviceId || '', screenNumber: input.screenNumber || '' });
    const active = namespace ? await this.ports.coach.activePackage(namespace) : { coursePackageId: 0, revision: '' };
    const snapshot = active.coursePackageId ? await this.ports.course.snapshot({ date, timeZone, coursePackageId: active.coursePackageId })
      : { schedules: [], courses: [], actions: [] };
    const media = await this.media(snapshot);
    if (namespace) {
      const latest = await this.ports.coach.activePackage(namespace);
      if (latest.coursePackageId !== active.coursePackageId || latest.revision !== active.revision) throw new ServiceDependencyError();
    }
    return buildDailyBundle(snapshot, media, { date, timeZone, coursePackageId: active.coursePackageId, generatedAt: now.toISOString() });
  }

  async checksum(input: TvDailyInput = {}) { return projectDailyChecksum(await this.daily(input)); }

  async schedule(id: unknown) {
    const scheduleId = Number(id);
    if (!Number.isFinite(scheduleId) || scheduleId <= 0) return null;
    const snapshot = await this.ports.course.snapshot({ scheduleId });
    return buildScheduleBundle(snapshot, await this.media(snapshot), scheduleId, this.now().toISOString());
  }
}
