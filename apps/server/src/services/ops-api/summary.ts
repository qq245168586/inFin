import type { OpsRecord } from './ports.js';

function increment(counts: Map<string, number>, name: string) { counts.set(name, (counts.get(name) || 0) + 1); }
function top(counts: Map<string, number>) {
  return [...counts].sort((a, b) => b[1] - a[1]).slice(0, 10).map(([name, count]) => ({ name, count }));
}
/** Legacy ops summaries, using Maps so MQTT-controlled keys cannot alter prototypes. */
export function summarizeOpsEvents(items: OpsRecord[] = []) {
  let inbound = 0, outbound = 0;
  const types = new Map<string, number>(), topics = new Map<string, number>();
  const devices = new Set<string>(), namespaces = new Set<string>();
  for (const item of items) {
    if (String(item?.direction || '').toLowerCase() === 'out') outbound++; else inbound++;
    increment(types, String(item?.type || 'unknown').trim() || 'unknown');
    increment(topics, String(item?.topic || 'unknown').trim() || 'unknown');
    if (String(item?.deviceId || '').trim()) devices.add(String(item.deviceId).trim());
    if (String(item?.namespace || '').trim()) namespaces.add(String(item.namespace).trim());
  }
  return { total: items.length, inbound, outbound, uniqueDevices: devices.size, namespaces: [...namespaces].sort(),
    latestAt: items[0]?.receivedAt || '', topTypes: top(types), topTopics: top(topics) };
}
export function summarizeOpsScreens(items: OpsRecord[] = []) {
  const bound = items.filter(item => String(item?.deviceId || '').trim());
  const states = new Map<string, number>(), updates = new Map<string, number>(), versions = new Map<string, number>();
  for (const item of bound) {
    increment(states, String(item?.playbackState || 'IDLE').toUpperCase());
    increment(updates, String(item?.updateState || 'IDLE').toUpperCase());
    increment(versions, String(item?.appVersion || 'unknown').trim() || 'unknown');
  }
  return { slots: items.length, bound: bound.length, online: bound.filter(item => item.online).length,
    preview: bound.filter(item => String(item?.playbackState || '').toUpperCase() === 'PREVIEW').length,
    running: bound.filter(item => String(item?.playbackState || '').toUpperCase() === 'RUNNING').length,
    updating: bound.filter(item => ['DOWNLOADING', 'DOWNLOADED', 'INSTALLING', 'INSTALLED'].includes(String(item?.updateState || '').trim().toUpperCase())).length,
    states: Object.fromEntries(states), updates: Object.fromEntries(updates), versions: Object.fromEntries(versions) };
}
