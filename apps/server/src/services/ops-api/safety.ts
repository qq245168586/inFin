import { redactDiagnosticText } from '../tv-diagnostic-schema.js';
import type { OpsFilter } from './ports.js';

export class OpsQueryError extends Error {}
export const SAFE_SEGMENT = /^[A-Za-z0-9_-]{1,80}$/;
export function validDay(value: string) {
  return /^\d{4}-\d{2}-\d{2}$/.test(value) && Number.isFinite(Date.parse(value + 'T00:00:00Z')) && new Date(value + 'T00:00:00Z').toISOString().slice(0, 10) === value;
}
export function opsFilter(url: URL): OpsFilter {
  const filter = Object.fromEntries(['namespace', 'deviceId', 'topic', 'type', 'date'].map(key => [key, (url.searchParams.get(key) || '').trim()])) as unknown as OpsFilter;
  if ((filter.namespace && !SAFE_SEGMENT.test(filter.namespace)) || (filter.deviceId && !SAFE_SEGMENT.test(filter.deviceId)) ||
      (filter.date && !validDay(filter.date)) || [filter.topic, filter.type].some(value => value.length > 512 || /[\x00-\x1f\x7f]/.test(value))) {
    throw new OpsQueryError('Invalid ops filters.');
  }
  const limit = url.searchParams.get('limit') || '200';
  if (!/^\d{1,8}$/.test(limit)) throw new OpsQueryError('Invalid ops limit.');
  return { ...filter, limit };
}

/** Retain JSON shape but never expose stored credentials or signed URL queries to the browser. */
export function sanitizeOpsValue<T>(input: T): T {
  let remaining = 20_000;
  const visit = (value: any, depth: number): any => {
    if (--remaining < 0 || depth > 20) return '[truncated]';
    if (typeof value === 'string') return redactDiagnosticText(value, 8192);
    if (value === null || typeof value === 'boolean' || typeof value === 'number') return value;
    if (Array.isArray(value)) return value.slice(0, 2000).map(child => visit(child, depth + 1));
    if (!value || typeof value !== 'object') return null;
    return Object.fromEntries(Object.entries(value).slice(0, 1000).map(([key, child]) => [key,
      /password|authorization|cookie|token|secret|credential|signature|access.?key/i.test(key) ? '[redacted]' : visit(child, depth + 1)]));
  };
  return visit(input, 0);
}
