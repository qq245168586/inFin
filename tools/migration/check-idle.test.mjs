import { strict as assert } from "node:assert";
import { test } from "node:test";
import { hasActiveSession } from "./check-idle.mjs";

const now = Date.UTC(2026,10,29);
const active = (...sessions) => hasActiveSession({ playbackSessions:sessions }, now);

test("completed and expired playback does not block a JSON compatibility release", () => {
  assert.equal(active({ state:"ENDED" }, { state:"TERMINATED" },
    { state:"PREVIEW", createdAtMs:now - 2*3_600_000 - 1 },
    { state:"RUNNING", serverStartAtMs:now - 60_000, duration:1 },
    { state:"SCHEDULED", serverStartAtMs:now - 50_000, expectedDurationMs:50_000 }), false);
});
test("active venues and ambiguous playback state block the release", () => {
  const running = { state:"RUNNING",serverStartAtMs:now-70_000,duration:1,pausedAccumulatedMs:10_001 };
  for (const item of [running,{state:"PAUSED"},{state:"PREVIEW",updatedAtMs:now-7_200_000},
    {state:"PREVIEW"},{state:"SCHEDULED",serverStartAtMs:now+1000},{state:"RUNNING"},{state:"unknown"}]) {
    assert.equal(active({state:"ENDED"},item), true);
  }
  assert.throws(() => hasActiveSession({}));
});
