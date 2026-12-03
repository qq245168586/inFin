import assert from "node:assert/strict";
import { test } from "vitest";
import { addDays, beginTime, calendarDate, parseWeek, weekStart } from "../src/services/course-schedules/calendar.js";
import { SchedulePolicy } from "../src/services/course-schedules/policy.js";

test("Beijing date/week boundaries and legacy date precedence", () => {
  assert.equal(calendarDate("2026-11-29T16:00:00Z"), "2026-11-30");
  assert.equal(weekStart("2026-12-06"), "2026-11-30");
  assert.equal(addDays("2026-12-28", 7), "2027-01-04");
  assert.equal(beginTime({ date: "2026-12-03", beginTime: "ignored" }), "2026-12-02T16:00:00.000Z");
  assert.equal(beginTime({ beginTime: "2026-12-03" }), "2026-12-02T16:00:00.000Z");
  assert.throws(() => parseWeek("2026-12-01", "来源周"), /必须是周一/);
  assert.throws(() => parseWeek("2026-02-30", "目标周"), /无效/);
  assert.throws(() => parseWeek("bad", "来源周"), /YYYY-MM-DD/);
});

test("deleted snapshots remain available but DTOs are script-free; GLOBAL preserves existing owner", () => {
  const policy = new SchedulePolicy({ packages: [
    { id: 1, courseIds: [101], isDefault: true }, { id: 2, accessScope: "GLOBAL", courseIds: [] }
  ], courses: [{ id: 101, name: "current", coursePackageId: 1 }] });
  const summary = policy.summary({ id: 9, courseId: 999, courseName: "historical", version: "old", beginTime: "2026-12-01",
    script: { huge: true }, duration: 45 });
  assert.equal(summary.courseName, "课程已删除");
  assert.equal(summary.version, "old");
  assert.equal(summary.courseDeleted, true);
  assert.equal(Object.hasOwn(summary, "script"), false);
  assert.equal(policy.resolveWrite({ coursePackageIds: [1, 2] }, 2, 1, 2), 1);
  assert.throws(() => policy.resolveWrite({ coursePackageIds: [1] }, 2, 0, 2), /不能访问/);
  assert.equal(policy.matches({ id: 1, courseId: 101, coursePackageId: null }, 1), true);
  assert.equal(policy.matches({ id: 1, courseId: 101, coursePackageId: 2 }, 1), false);
});
