import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { buildDailyBundle, buildScheduleBundle, projectDailyChecksum, resolveScriptResources } from '../src/services/tv-api/bundles.js';

const hash = (value: unknown) => createHash('sha1').update(JSON.stringify(value)).digest('hex');
const rules = { set: '', work: '', rest: '', switch: 'pod', port: '', leader: '' };
const course = { id: 5, name: 'Test', stationRules: rules, script: { sections: { warmup: { items: [{ actionId: 1, mediaUrl: '/old.mp4', actionName: 'Warm' }] } },
  training: { videoGroups: [{ screens: [{ videoCards: [{ actionId: 1, mediaUrl: '/old.mp4' }, { actionId: 2, mediaUrl: '/fallback.mp4', actionName: 'Work' }] }] }] } } };
const schedule = { id: 7, courseId: 5, coursePackageId: 9, courseName: 'Test', version: 'v1', description: '', topic: 'topic', rotationType: 'REGION', stationRules: rules, beginTime: '2026-12-02T16:00:00.000Z', duration: 50 };
const media = { url: '/current.mp4', checksum: 'content-hash', sizeBytes: 999 };
const snapshot = () => ({ courses: structuredClone([course]), actions: [{ id: 1, media }], schedules: structuredClone([schedule]) });
const generatedAt = '2026-12-03T07:00:00.000Z';

describe('TV read-only compatibility projection', () => {
  it('resolves current action media without mutating a stored script, deduplicating by URL in legacy order', () => {
    const before = structuredClone(course.script);
    const result = resolveScriptResources(course.script, [{ id: 1, media }], []);
    expect(course.script).toEqual(before);
    expect(result.script.sections.warmup.items[0].mediaUrl).toBe('/current.mp4');
    expect(result.resources).toEqual([
      { key: 'content-hash', url: '/current.mp4', filename: 'current.mp4', extension: '.mp4', actionId: '1', actionName: 'Warm', kind: 'video', checksum: 'content-hash', sizeBytes: 999 },
      { key: hash({ url: '/fallback.mp4', actionId: '2' }), url: '/fallback.mp4', filename: 'fallback.mp4', extension: '.mp4', actionId: '2', actionName: 'Work', kind: 'video', checksum: '', sizeBytes: 0 },
    ]);
  });
  it('retains the exact legacy hash input property order and omits missing values rather than filling null', () => {
    const result = buildScheduleBundle(snapshot(), [], 7, generatedAt)!;
    const resolved = resolveScriptResources(course.script, [{ id: 1, media }], []).script;
    const checksum = hash({ schedule: { id: schedule.id, courseId: schedule.courseId, courseName: schedule.courseName,
      version: schedule.version, description: schedule.description, topic: schedule.topic, rotationType: schedule.rotationType,
      stationRules: schedule.stationRules, beginTime: schedule.beginTime, duration: schedule.duration }, course: { ...course, stationRules: rules, script: resolved } });
    expect(result.schedule.contentChecksum).toBe(checksum);
    expect(result.checksum).toBe(hash({ scheduleId: 7, contentChecksum: checksum,
      resources: result.resources.map(r => ({ key: r.key, url: r.url, checksum: r.checksum, sizeBytes: r.sizeBytes })) }));
    expect(result.generatedAt).toBe(generatedAt);
    expect(buildScheduleBundle({ ...snapshot(), courses: [] }, [], 7, generatedAt)).toBe(null);
  });
  it('projects daily checksum without scripts/resources and keeps generation time outside checksums', () => {
    const first = buildDailyBundle(snapshot(), [], { date: '2026-12-03', timeZone: 'Asia/Shanghai', coursePackageId: 9, generatedAt });
    const second = buildDailyBundle(snapshot(), [], { date: '2026-12-03', timeZone: 'Asia/Shanghai', coursePackageId: 9, generatedAt: 'later' });
    expect(first.checksum).toBe(second.checksum);
    const brief = projectDailyChecksum(first);
    expect(brief.schedules[0]).not.toHaveProperty('course');
    expect(brief).not.toHaveProperty('resources');
    expect(brief.scheduleCount).toBe(1);
    expect(brief.checksum).toBe(first.checksum);
  });
  it('falls back to the media catalog for unlinked URLs without merging different URLs solely by action ID', () => {
    const result = resolveScriptResources({ sections: { cooldown: { items: [{ actionId: 1, mediaUrl: '/x.mp4' }, { actionId: 1, mediaUrl: '/y.mp4' }] } } }, [], [{ url: '/y.mp4', checksum: 'y', sizeBytes: 42 }]);
    expect(result.resources.map(r => r.url)).toEqual(['/x.mp4', '/y.mp4']);
    expect(result.resources[1].sizeBytes).toBe(42);
  });
});
