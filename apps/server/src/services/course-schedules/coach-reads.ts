import { readCourseScope, readTvContentInTransaction } from '../course-content/index.js';
import { readCoursePackageScope } from '../course-catalog/scope-reader.js';
import { buildScheduleBundle, resolveScriptResources } from '../tv-api/bundles.js';
import { estimateCoursePlaybackDurationMs } from './playback-duration.js';
import { CourseTvSnapshotService } from './tv-snapshot.js';
import { ScheduleRepository } from './repository.js';
import type { ScheduleUnitOfWork } from './ports.js';

export interface CourseAssetMediaPort { mediaByUrls(urls: readonly string[]): Promise<Record<string, any>[]> }
const safe = (value: unknown) => Number.isFinite(Number(value)) && Number(value) >= 0 ? Number(value) : 0;

export class CourseCoachReads {
  constructor(private readonly uow: ScheduleUnitOfWork, private readonly assets: CourseAssetMediaPort) {}
  async schedule(scheduleId: string, coursePackageId: number) {
    const snapshot = await new CourseTvSnapshotService(this.uow).readCoachSnapshot(Number(scheduleId), coursePackageId);
    if (!snapshot.schedules.length) return null;
    const urls = [...new Set(snapshot.courses.flatMap(course =>
      resolveScriptResources(course.script, snapshot.actions, []).resources.map(resource => resource.url)))];
    // Network I/O never holds the course-domain guard/transaction open.
    const media = urls.length ? await this.assets.mediaByUrls(urls) : [];
    const bundle = buildScheduleBundle(snapshot, media, scheduleId, new Date().toISOString());
    if (!bundle) return null;
    const schedule = bundle.schedule;
    return { scheduleId, courseId: schedule.courseId, courseName: schedule.courseName, coursePackageId,
      duration: safe(schedule.duration), estimatedDurationMs: estimateCoursePlaybackDurationMs(schedule.course.script),
      scheduledStartAtMs: safe(Date.parse(String(schedule.beginTime))), contentChecksum: schedule.contentChecksum,
      bundleChecksum: bundle.checksum };
  }
  async plan(courseId: number, coursePackageId: number) {
    return new ScheduleRepository(this.uow).transaction(false, async session => {
      const pkg = await readCoursePackageScope(session.tx, coursePackageId);
      if (!pkg) return null;
      const course = (await readCourseScope(session.tx)).find(row => row.id === courseId);
      if (!course || (pkg.accessScope !== 'GLOBAL' && course.coursePackageId !== coursePackageId && !pkg.courseIds.includes(courseId))) return null;
      const content = await readTvContentInTransaction(session.tx, [courseId]);
      const full = content.courses[0];
      return full ? { name: String(full.name || full.script?.metadata?.name || ''), plan: full.script?.plan || { sections: [] } } : null;
    });
  }
}
