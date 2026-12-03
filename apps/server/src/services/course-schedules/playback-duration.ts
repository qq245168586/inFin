import { summarizeCourseScript } from '../../../../../packages/shared/src/course-script.js';

const nonnegative = (value: unknown, fallback = 0) => Number.isFinite(Number(value)) && Number(value) >= 0 ? Number(value) : fallback;

/** Legacy core's estimate, using the shared script timeline summary without loading JSON state. */
export function estimateCoursePlaybackDurationMs(script: any): number {
  if (!script || typeof script !== 'object') return 0;
  const ready = script.metadata?.readyDurations;
  const hasItems = (items: unknown) => Array.isArray(items) && items.length > 0;
  const seconds = nonnegative(summarizeCourseScript(script).totalSeconds)
    + (hasItems(script.sections?.warmup?.items) ? nonnegative(ready?.warmupSeconds, 15) : 0)
    + (hasItems(script.training?.pods) ? nonnegative(ready?.workoutSeconds, 15) : 0)
    + (hasItems(script.sections?.cooldown?.items) ? nonnegative(ready?.cooldownSeconds, 10) : 0);
  return seconds > 0 ? seconds * 1000 : 0;
}
