export const BEIJING = "Asia/Shanghai";
export const text = (value: unknown) => typeof value === "string" ? value.trim() : "";
const datePattern = /^\d{4}-\d{2}-\d{2}$/;
export function calendarDate(value: string | Date, timeZone = BEIJING) {
  return new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date(value));
}
export function normalizedDate(value: unknown, now: Date, timeZone = BEIJING) {
  return typeof value === "string" && datePattern.test(value.trim()) ? value.trim() : calendarDate(now, timeZone);
}
export function addDays(value: string, days: number) {
  const date = new Date(`${value}T12:00:00.000+08:00`);
  date.setUTCDate(date.getUTCDate() + days);
  return calendarDate(date);
}
export function weekStart(value: string, timeZone = BEIJING) {
  const date = new Date(`${value}T12:00:00.000+08:00`);
  const day = date.getUTCDay();
  date.setUTCDate(date.getUTCDate() + (day === 0 ? -6 : 1 - day));
  return calendarDate(date, timeZone);
}
export function dateStart(value: unknown) {
  const date = text(value);
  return datePattern.test(date) ? new Date(`${date}T00:00:00.000+08:00`).toISOString() : "";
}
export function beginTime(payload: { date?: unknown; beginTime?: unknown }) {
  if (text(payload.date)) return dateStart(payload.date);
  const begin = text(payload.beginTime);
  return datePattern.test(begin) ? dateStart(begin) : begin;
}
export function parseWeek(value: unknown, label: string) {
  const date = text(value);
  if (!datePattern.test(date)) throw new Error(`${label}必须是 YYYY-MM-DD 格式。`);
  const anchor = new Date(`${date}T12:00:00.000+08:00`);
  if (Number.isNaN(anchor.getTime()) || calendarDate(anchor) !== date) throw new Error(`${label}无效。`);
  if (anchor.getUTCDay() !== 1) throw new Error(`${label}必须是周一。`);
  return date;
}
export function dayDifference(from: string, to: string) {
  return Math.round((Date.parse(`${to}T00:00:00+08:00`) - Date.parse(`${from}T00:00:00+08:00`)) / 86400000);
}
