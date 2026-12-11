/**
 * Time handling convention
 * ------------------------
 * Both businesses work in a single local timezone (BUSINESS_TIMEZONE).
 * Business-local wall-clock times are stored in timestamp columns *as if they
 * were UTC* ("wall-clock UTC"). So 2026-12-15 10:30 local is stored as
 * 2026-12-15T10:30:00.000Z. This keeps slot arithmetic free of DST edge cases;
 * only "now" needs converting, which `businessNow()` does.
 */
import { env } from "../config/env.js";

let nowOverride: Date | null = null;

/** Test hook: pin the business-local "now" (a wall-clock UTC Date). */
export function setBusinessNowForTests(value: Date | null): void {
  nowOverride = value;
}

/** Current business-local wall-clock time, as a wall-clock UTC Date. */
export function businessNow(): Date {
  if (nowOverride) return new Date(nowOverride);
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: env.BUSINESS_TIMEZONE,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hourCycle: "h23",
  }).formatToParts(new Date());
  const get = (type: string): number => Number(parts.find((p) => p.type === type)?.value ?? 0);
  return new Date(Date.UTC(get("year"), get("month") - 1, get("day"), get("hour"), get("minute"), get("second")));
}

export const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
export const LOCAL_DATETIME_RE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2})?$/;

/** "YYYY-MM-DD" -> Date at 00:00 wall-clock UTC. Throws on impossible dates. */
export function parseDate(value: string): Date {
  if (!DATE_RE.test(value)) throw new Error(`Invalid date "${value}", expected YYYY-MM-DD`);
  const d = new Date(`${value}T00:00:00.000Z`);
  if (Number.isNaN(d.getTime()) || toDateString(d) !== value) throw new Error(`Invalid date "${value}"`);
  return d;
}

/** "YYYY-MM-DDTHH:mm" (business-local) -> wall-clock UTC Date. A trailing Z/offset is ignored. */
export function parseLocalDateTime(value: string): Date {
  const cleaned = value.replace(/(Z|[+-]\d{2}:?\d{2})$/, "").replace(/\.\d+$/, "");
  if (!LOCAL_DATETIME_RE.test(cleaned)) throw new Error(`Invalid date-time "${value}", expected YYYY-MM-DDTHH:mm`);
  const d = new Date(`${cleaned.length === 16 ? `${cleaned}:00` : cleaned}.000Z`);
  if (Number.isNaN(d.getTime())) throw new Error(`Invalid date-time "${value}"`);
  return d;
}

export const toDateString = (d: Date): string => d.toISOString().slice(0, 10);
/** wall-clock UTC Date -> "YYYY-MM-DDTHH:mm" */
export const toLocalDateTimeString = (d: Date): string => d.toISOString().slice(0, 16);
export const addMinutes = (d: Date, minutes: number): Date => new Date(d.getTime() + minutes * 60_000);
export const addDays = (d: Date, days: number): Date => new Date(d.getTime() + days * 86_400_000);
export const startOfDay = (d: Date): Date => new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()));
export const minutesSinceMidnight = (d: Date): number => d.getUTCHours() * 60 + d.getUTCMinutes();

/** Human-friendly rendering, e.g. "Tue, Dec 15, 2026 at 10:30 AM". */
export function formatLocalDateTime(d: Date): string {
  return new Intl.DateTimeFormat("en-US", {
    timeZone: "UTC",
    weekday: "short",
    month: "short",
    day: "numeric",
    year: "numeric",
    hour: "numeric",
    minute: "2-digit",
  })
    .format(d)
    .replace(/, (\d{1,2}:\d{2})/, " at $1");
}

export function formatDate(d: Date): string {
  return new Intl.DateTimeFormat("en-US", { timeZone: "UTC", weekday: "short", month: "short", day: "numeric", year: "numeric" }).format(d);
}
