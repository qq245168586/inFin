import { describe, it, expect } from 'vitest';
import { summarizeOpsEvents, summarizeOpsScreens } from '../src/services/ops-api/summary.js';
import { opsFilter, sanitizeOpsValue } from '../src/services/ops-api/safety.js';

describe('ops DTOs and input safety', () => {
  it('preserves legacy MQTT counters, order, unknown types and screen summaries', () => {
    expect(summarizeOpsEvents([
      { direction: 'out', type: 'start', topic: 'tv', deviceId: 'TV1', namespace: 'a', receivedAt: 'latest' },
      { direction: 'in', type: 'start', topic: 'tv', deviceId: 'TV1', namespace: 'a' }, {},
    ])).toEqual({ total: 3, inbound: 2, outbound: 1, uniqueDevices: 1, namespaces: ['a'], latestAt: 'latest',
      topTypes: [{ name: 'start', count: 2 }, { name: 'unknown', count: 1 }], topTopics: [{ name: 'tv', count: 2 }, { name: 'unknown', count: 1 }] });
    expect(summarizeOpsScreens([{ deviceId: '' }, { deviceId: 'TV1', online: true, playbackState: 'RUNNING', updateState: 'DOWNLOADED', appVersion: '2' }])).toEqual({
      slots: 2, bound: 1, online: 1, preview: 0, running: 1, updating: 1,
      states: { RUNNING: 1 }, updates: { DOWNLOADED: 1 }, versions: { '2': 1 },
    });
    expect(summarizeOpsEvents([{ type: '__proto__', topic: 'constructor' }]).topTypes).toEqual([{ name: '__proto__', count: 1 }]);
  });
  it.each(['../secret', 'a/b', 'a\\b', '.', '%2e%2e', 'a\u0000b'])('rejects path-like filters before file access: %s', value => {
    expect(() => opsFilter(new URL('http://localhost/?namespace=' + encodeURIComponent(value)))).toThrow();
  });
  it('validates dates and strips credentials without flattening payloads', () => {
    expect(() => opsFilter(new URL('http://localhost/?date=2026-02-31'))).toThrow();
    const value = sanitizeOpsValue({ payload: { access_token: 'SENSITIVE', nested: [{ password: 'SENSITIVE', number: 12 }],
      text: 'Bearer abc.def https://user:pass@host/api?token=SENSITIVE#x' } });
    expect(JSON.stringify(value)).not.toContain('SENSITIVE');
    expect(value.payload.nested[0].number).toBe(12);
    expect(value.payload.text).toBe('[redacted-auth] https://host/api');
  });
});
