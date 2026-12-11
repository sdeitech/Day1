import { Weekday, WorkingHours } from '../core/models';

// These mirror the rules the API enforces. The UI checks them for fast, friendly feedback; the server stays the authority.

export const WEEKDAYS: Weekday[] = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];
export const SLOT_MINUTES_OPTIONS: number[] = [10, 15, 20, 30, 45, 60, 90, 120];
export const MAX_RANGES_PER_DAY = 4;
export const MAX_TIME_OFF_DAYS = 90;
export const MAX_NOTE_LENGTH = 200;
const WEEKDAY_COUNT = 5; // Monday to Friday

export interface TimeRange {
  start: string;
  end: string;
}

type Clock = { minutes: number } | { problem: 'format' | 'step' };

function parseClock(value: string | null | undefined): Clock {
  const match = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(value ?? '');
  if (!match) {
    return { problem: 'format' };
  }
  const minutes = Number(match[1]) * 60 + Number(match[2]);
  return minutes % 5 === 0 ? { minutes } : { problem: 'step' };
}

export function formatClock(minutes: number): string {
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
}

/** Problems with one weekday's ranges, as short sentences for the user. Empty means valid. */
export function validateRanges(ranges: TimeRange[], slotMinutes: number): string[] {
  const errors: string[] = [];
  if (ranges.length > MAX_RANGES_PER_DAY) {
    errors.push(`At most ${MAX_RANGES_PER_DAY} time ranges per day.`);
  }

  const valid: { start: number; end: number }[] = [];
  ranges.forEach((range, i) => {
    const label = `Range ${i + 1}`;
    const start = parseClock(range.start);
    const end = parseClock(range.end);
    if ('problem' in start || 'problem' in end) {
      const step = ('problem' in start && start.problem === 'step') || ('problem' in end && end.problem === 'step');
      errors.push(step ? `${label}: times must be on 5-minute steps.` : `${label}: enter both a start and an end time.`);
    } else if (end.minutes <= start.minutes) {
      errors.push(`${label}: the end must be after the start.`);
    } else if (end.minutes - start.minutes < slotMinutes) {
      errors.push(`${label}: must be at least ${slotMinutes} minutes long (one appointment).`);
    } else {
      valid.push({ start: start.minutes, end: end.minutes });
    }
  });

  valid.sort((a, b) => a.start - b.start);
  for (let i = 1; i < valid.length; i++) {
    if (valid[i].start < valid[i - 1].end) {
      errors.push('Ranges overlap each other.');
      break;
    }
  }
  return errors;
}

/** The appointment start times a day's ranges produce: from each start while a whole appointment still fits. */
export function generateSlots(ranges: TimeRange[], slotMinutes: number): string[] {
  const slots = new Set<number>();
  for (const range of ranges) {
    const start = parseClock(range.start);
    const end = parseClock(range.end);
    if ('problem' in start || 'problem' in end || slotMinutes <= 0) {
      continue;
    }
    for (let m = start.minutes; m + slotMinutes <= end.minutes; m += slotMinutes) {
      slots.add(m);
    }
  }
  return Array.from(slots).sort((a, b) => a - b).map(formatClock);
}

/** Flattens seven days of ranges (Monday first) into the API shape. */
export function toRequestHours(days: TimeRange[][]): WorkingHours[] {
  const hours: WorkingHours[] = [];
  days.forEach((ranges, i) => {
    for (const range of ranges) {
      hours.push({ day: WEEKDAYS[i], start: range.start, end: range.end });
    }
  });
  return hours;
}

/** Groups API hours by weekday (Monday first). Unknown weekdays are ignored. */
export function groupByDay(hours: WorkingHours[]): TimeRange[][] {
  const days: TimeRange[][] = WEEKDAYS.map(() => []);
  for (const h of hours) {
    const index = WEEKDAYS.indexOf(h.day);
    if (index >= 0) {
      days[index].push({ start: h.start, end: h.end });
    }
  }
  days.forEach(d => d.sort((a, b) => a.start.localeCompare(b.start)));
  return days;
}

/** A convenient starting point for a doctor who has not set hours yet. It is only a suggestion until they save. */
export function defaultTemplate(): { slotMinutes: number; days: TimeRange[][] } {
  return {
    slotMinutes: 30,
    days: WEEKDAYS.map((_, i) =>
      i < WEEKDAY_COUNT
        ? [{ start: '09:00', end: '12:00' }, { start: '14:00', end: '17:00' }]
        : []
    )
  };
}

/** Local calendar date as yyyy-MM-dd (not UTC: "today" means the user's today). */
export function todayIso(now: Date = new Date()): string {
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
}

function dayNumber(iso: string): number | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso ?? '');
  if (!match) {
    return null;
  }
  const [y, m, d] = [Number(match[1]), Number(match[2]), Number(match[3])];
  const date = new Date(Date.UTC(y, m - 1, d));
  // Reject impossible dates such as 2026-02-31 that Date would silently roll over.
  if (date.getUTCFullYear() !== y || date.getUTCMonth() !== m - 1 || date.getUTCDate() !== d) {
    return null;
  }
  return Math.round(date.getTime() / 86_400_000);
}

/** Number of days in the inclusive range, or null when either date is invalid. */
export function inclusiveDays(startIso: string, endIso: string): number | null {
  const a = dayNumber(startIso);
  const b = dayNumber(endIso);
  return a === null || b === null ? null : b - a + 1;
}

export function validateTimeOff(startDate: string, endDate: string, note: string, today: string): string[] {
  const errors: string[] = [];
  const days = inclusiveDays(startDate, endDate);
  if (!startDate || !endDate || dayNumber(startDate) === null || dayNumber(endDate) === null) {
    errors.push('Choose the first and the last day off.');
  } else {
    if (startDate < today) {
      errors.push('Days off must start today or later.');
    }
    if (days !== null && days < 1) {
      errors.push('The last day off cannot be before the first.');
    } else if (days !== null && days > MAX_TIME_OFF_DAYS) {
      errors.push(`A single period can be at most ${MAX_TIME_OFF_DAYS} days.`);
    }
  }
  if ((note ?? '').length > MAX_NOTE_LENGTH) {
    errors.push(`The note can be at most ${MAX_NOTE_LENGTH} characters.`);
  }
  return errors;
}
