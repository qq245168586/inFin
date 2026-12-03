import { createHash } from 'node:crypto';
import path from 'node:path';
import { cloneCourseScript } from '../../../../../packages/shared/src/course-script.js';

export interface TvContentSnapshot {
  schedules: Record<string, any>[];
  courses: Record<string, any>[];
  actions: Record<string, any>[];
}
export interface TvResource {
  key: string; url: string; filename: string; extension: string; actionId: string;
  actionName: string; kind: string; checksum: string; sizeBytes: number;
}
const text = (value: unknown) => typeof value === 'string' ? value.trim() : '';
const safeNumber = (value: unknown) => Number.isFinite(Number(value)) && Number(value) >= 0 ? Number(value) : 0;
const packageId = (value: unknown) => Number.isInteger(Number(value)) && Number(value) > 0 ? Number(value) : 0;
const defaultRules = () => ({ set: '', work: '', rest: '', switch: 'pod', port: '', leader: '' });
export const legacyBundleHash = (value: unknown) => createHash('sha1').update(JSON.stringify(value)).digest('hex');

/** Pure legacy projection; order matters because deployed clients compare these hashes. */
export function resolveScriptResources(script: any, actions: Record<string, any>[], media: Record<string, any>[]) {
  const actionMedia = new Map(actions.map(action => [String(action.id), action.media || null]));
  const next = cloneCourseScript(script);
  const resolve = (item: any) => ({ ...item, mediaUrl: text(actionMedia.get(String(item?.actionId))?.url) || text(item?.mediaUrl) });
  for (const phase of ['warmup', 'cooldown']) {
    if (Array.isArray(next?.sections?.[phase]?.items)) next.sections[phase].items = next.sections[phase].items.map(resolve);
  }
  if (Array.isArray(next?.training?.videoGroups)) next.training.videoGroups = next.training.videoGroups.map((group: any) => ({
    ...group, screens: Array.isArray(group?.screens) ? group.screens.map((screen: any) => ({ ...screen,
      videoCards: Array.isArray(screen?.videoCards) ? screen.videoCards.map(resolve) : [],
    })) : [],
  }));
  const byUrl = new Map(media.filter(item => text(item?.url)).map(item => [text(item.url), item]));
  const seen = new Set<string>(); const resources: TvResource[] = [];
  const push = (item: any) => {
    const url = text(item?.mediaUrl);
    if (!url || seen.has(url)) return;
    seen.add(url);
    const actionId = String(item?.actionId || '');
    const linked = actionMedia.get(actionId);
    const record = linked?.url === url ? linked : byUrl.get(url) || null;
    const checksum = text(record?.checksum);
    const filename = path.basename(url.split('?')[0]) || 'video.mp4';
    resources.push({ key: checksum || legacyBundleHash({ url, actionId }), url, filename,
      extension: path.extname(filename) || '.mp4', actionId, actionName: text(item?.actionName), kind: 'video',
      checksum, sizeBytes: safeNumber(record?.sizeBytes) });
  };
  for (const phase of ['warmup', 'cooldown']) for (const item of next?.sections?.[phase]?.items || []) push(item);
  for (const group of next?.training?.videoGroups || []) for (const screen of group?.screens || []) {
    for (const card of screen?.videoCards || []) push(card);
  }
  return { script: next, resources };
}

function entry(schedule: Record<string, any>, snapshot: TvContentSnapshot, media: Record<string, any>[]) {
  const course = snapshot.courses.find(item => item.id === schedule.courseId);
  if (!course) return null;
  const resolved = resolveScriptResources(course.script, snapshot.actions, media);
  const next = { id: schedule.id, courseId: schedule.courseId, coursePackageId: packageId(schedule.coursePackageId),
    courseName: schedule.courseName, version: schedule.version, description: schedule.description, topic: schedule.topic,
    rotationType: schedule.rotationType, stationRules: schedule.stationRules || defaultRules(), beginTime: schedule.beginTime,
    duration: schedule.duration, course: { ...course, stationRules: course.stationRules || defaultRules(), script: resolved.script } };
  const contentChecksum = legacyBundleHash({ schedule: { id: next.id, courseId: next.courseId, courseName: next.courseName,
    version: next.version, description: next.description, topic: next.topic, rotationType: next.rotationType,
    stationRules: next.stationRules, beginTime: next.beginTime, duration: next.duration }, course: next.course });
  return { ...next, contentChecksum, resources: resolved.resources };
}

const resourceHashes = (resources: TvResource[]) => resources.map(item => ({
  key: item.key, url: item.url, checksum: text(item.checksum), sizeBytes: safeNumber(item.sizeBytes),
}));

/** Snapshot must already be scoped to this date and active package by the course owner. */
export function buildDailyBundle(snapshot: TvContentSnapshot, media: Record<string, any>[], input: {
  date: string; timeZone: string; coursePackageId: number; generatedAt: string;
}) {
  const schedules = snapshot.schedules.map(schedule => entry(schedule, snapshot, media)).filter(item => item !== null);
  const byKey = new Map<string, TvResource>();
  for (const schedule of schedules) for (const resource of schedule.resources) byKey.set(resource.key, resource);
  const resources = [...byKey.values()].sort((a, b) => a.key.localeCompare(b.key));
  const checksum = legacyBundleHash({ date: input.date, coursePackageId: input.coursePackageId || 0,
    scheduleCount: schedules.length, schedules: schedules.map(item => ({ id: item.id, courseId: item.courseId,
      coursePackageId: packageId(item.coursePackageId), beginTime: item.beginTime, contentChecksum: item.contentChecksum })),
    resources: resourceHashes(resources) });
  return { date: input.date, timeZone: input.timeZone, coursePackageId: input.coursePackageId || 0, checksum,
    generatedAt: input.generatedAt, scheduleCount: schedules.length, schedules, resources };
}

export function projectDailyChecksum(bundle: ReturnType<typeof buildDailyBundle>) {
  return { date: bundle.date, timeZone: bundle.timeZone, checksum: bundle.checksum, generatedAt: bundle.generatedAt,
    scheduleCount: bundle.scheduleCount, schedules: bundle.schedules.map(item => ({ id: item.id, courseId: item.courseId,
      coursePackageId: packageId(item.coursePackageId), courseName: item.courseName, version: item.version,
      description: item.description, topic: item.topic, rotationType: item.rotationType, stationRules: item.stationRules || defaultRules(),
      beginTime: item.beginTime, duration: item.duration, contentChecksum: item.contentChecksum })) };
}

export function buildScheduleBundle(snapshot: TvContentSnapshot, media: Record<string, any>[], id: unknown, generatedAt: string) {
  const numeric = Number(id);
  if (!Number.isFinite(numeric) || numeric <= 0) return null;
  const schedule = snapshot.schedules.find(item => item.id === numeric);
  const next = schedule && entry(schedule, snapshot, media);
  if (!next) return null;
  const resources = [...next.resources].sort((a, b) => a.key.localeCompare(b.key));
  return { scheduleId: next.id, coursePackageId: packageId(next.coursePackageId), generatedAt,
    checksum: legacyBundleHash({ scheduleId: next.id, contentChecksum: next.contentChecksum, resources: resourceHashes(resources) }),
    schedule: next, resources };
}
