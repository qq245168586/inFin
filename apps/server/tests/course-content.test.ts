import { describe, it, expect, vi } from 'vitest';
import { createContentRules } from '../src/services/course-content/legacy-rules.js';
import { createMockDatabaseState } from './fixtures/mock-db.js';
import { importStore } from './helpers/store.js';
import { assertJson } from '../src/services/course-content/model.js';
import { mkdtempSync, existsSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { execFileSync } from 'node:child_process';

describe('content rules golden compatibility', () => {
  it('matches the isolated JSON implementation for reads, scopes and write normalization', async context => {
    vi.resetModules();
    await importStore(context, createMockDatabaseState());
    const core: any = await import('../src/data/json-store/core.js');
    const old: any = await import('../src/data/json-store/content-store.js');
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-12-03T03:00:00.000Z'));
    try {
      const state = structuredClone(core.state);
      const rules = createContentRules(state, () => new Date().toISOString());
      const users = [null, ...core.state.users, { username: 'editor', coursePackageIds: [1] }, { role: 'superadmin' }];
      for (const user of users) for (const coursePackageId of [undefined, 1, 2, 999]) {
        const options = coursePackageId === undefined ? {} : { coursePackageId };
        for (const method of ['listActions', 'listActionTypes', 'listLessonTypes', 'listCourses', 'listCourseSummaries', 'listTemplates'] as const) {
          expect(rules[method](user, options)).toEqual(old[method](user, options));
        }
        expect(rules.listCourseOptions(coursePackageId, user)).toEqual(old.listCourseOptions(coursePackageId, user));
      }
      const user = { username: 'editor', coursePackageIds: [1] };
      const actionPayload = { name: '  Golden action  ', description: ' text ', typeIds: [], coursePackageIds: [1], courseTags: ['A.mp4', 'a', 'B / C'] };
      expect(rules.saveAction(actionPayload, user)).toEqual(old.saveAction(actionPayload, user));
      for (const method of ['addActionType', 'addLessonType'] as const) {
        for (const name of [' Golden.mp4 ', 'golden.MOV', 'other']) {
          expect(rules[method]({ name, coursePackageIds: [1] }, user)).toEqual(old[method]({ name, coursePackageIds: [1] }, user));
        }
      }
      const existing = core.state.courses[0];
      const coursePayload = { ...structuredClone(existing), name: 'Golden course', version: 'v-golden' };
      expect(rules.saveCourse(coursePayload, null)).toEqual(old.saveCourse(coursePayload, null));
      const templatePayload = { name: 'Golden warmup', kind: 'warmup', coursePackageIds: [1], section: {
        id: 'section-golden', items: [{ id: 'item-golden', actionId: String(state.actions[0].id), seconds: 15 }],
      } };
      expect(rules.saveTemplate(templatePayload, user)).toEqual(old.saveTemplate(templatePayload, user));
      expect(rules.listTemplates(user)).toEqual(old.listTemplates(user));
      const group = structuredClone(existing.script.training.videoGroups[0]);
      for (const screen of group.screens) screen.rowLayouts = [1];
      for (const payload of [
        { kind: 'cooldown', section: existing.script.sections.cooldown },
        { kind: 'training', videoGroup: group },
        { kind: 'course', courseName: 'Golden whole course', typeIds: [1], script: existing.script },
      ]) {
        const input = { ...payload, name: `Golden ${payload.kind}`, coursePackageIds: [1] };
        const saved = rules.saveTemplate(input, user);
        expect(saved).toEqual(old.saveTemplate(input, user));
        expect(rules.deleteTemplate(saved.id, user)).toEqual(old.deleteTemplate(saved.id, user));
      }
      core.state.coursePackages[1].accessScope = 'GLOBAL';
      state.coursePackages[1].accessScope = 'GLOBAL';
      const global = { username: 'global-editor', coursePackageIds: [2] };
      const options = { coursePackageId: 2 };
      const globalAction = { id: state.actions[0].id, name: 'Global golden', coursePackageIds: [2] };
      expect(rules.saveAction(globalAction, global, options)).toEqual(old.saveAction(globalAction, global, options));
      const globalCourse = { id: state.courses[0].id, name: 'Global golden course', coursePackageId: 2 };
      expect(rules.saveCourse(globalCourse, global, options)).toEqual(old.saveCourse(globalCourse, global, options));
      expect(rules.deleteAction(1, user)).toEqual(old.deleteAction(1, user));
    } finally { vi.useRealTimers(); }
  });

  it.each([undefined, NaN, Infinity, new Date(), new Map(), () => 1])('rejects non-JSON imports instead of silently changing data (%s)', value => {
    expect(() => assertJson({ id: 1, unknown: value })).toThrow();
  });
  it('rejects cycles but allows shared acyclic subobjects', () => {
    const cyclic: any = {}; cyclic.self = cyclic;
    expect(() => assertJson(cyclic)).toThrow();
    const shared = { text: 'same' };
    expect(() => assertJson({ first: shared, second: shared })).not.toThrow();
  });
  it('imports the runtime entry without loading or writing the legacy JSON store', () => {
    const root = mkdtempSync(join(tmpdir(), 'infini-content-import-'));
    try {
      const entry = new URL('../src/services/course-content/index.ts', import.meta.url).href;
      execFileSync(process.execPath, ['--import', 'tsx', '--input-type=module', '-e', `await import(${JSON.stringify(entry)})`], {
        env: { ...process.env, INFINI_DATA_ROOT: root }, stdio: 'pipe',
      });
      expect(existsSync(join(root, 'db.json'))).toBe(false);
      expect(existsSync(join(root, 'backups'))).toBe(false);
    } finally { rmSync(root, { recursive: true, force: true }); }
  });
});
