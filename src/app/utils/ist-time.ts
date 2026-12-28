export const IST_TIME_ZONE = 'Asia/Kolkata';

export interface IstNow {
  /** YYYY-MM-DD */
  date: string;
  /** HH:mm (24h) */
  time: string;
  weekday: string;
}

export function getIstNow(now: Date = new Date()): IstNow {
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: IST_TIME_ZONE,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
    weekday: 'long',
  }).formatToParts(now);
  const get = (type: Intl.DateTimeFormatPartTypes) => parts.find((p) => p.type === type)?.value ?? '';
  return {
    date: `${get('year')}-${get('month')}-${get('day')}`,
    time: `${get('hour')}:${get('minute')}`,
    weekday: get('weekday'),
  };
}

/** True only for real calendar dates in YYYY-MM-DD form (rejects 2025-02-30). */
export function isValidIsoDate(value: string): boolean {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (!m) return false;
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const dt = new Date(Date.UTC(y, mo - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === mo - 1 && dt.getUTCDate() === d;
}

export function addDaysIso(isoDate: string, days: number): string {
  const [y, m, d] = isoDate.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d + days)).toISOString().slice(0, 10);
}

/**
 * Normalises "15:30", "9:00", "3 pm", "3:30PM", "11 a.m." → "HH:mm" (24h).
 * Returns null for anything it can't parse unambiguously.
 */
export function normalizeTimeSlot(input: string): string | null {
  const s = input.trim().toLowerCase().replace(/\./g, '').replace(/\s+/g, ' ');
  const pad = (n: number) => String(n).padStart(2, '0');

  const h24 = /^([01]?\d|2[0-3]):([0-5]\d)$/.exec(s);
  if (h24) return `${pad(Number(h24[1]))}:${h24[2]}`;

  const h12 = /^(1[0-2]|0?[1-9])(?::([0-5]\d))? ?(am|pm)$/.exec(s);
  if (h12) {
    let hour = Number(h12[1]) % 12;
    if (h12[3] === 'pm') hour += 12;
    return `${pad(hour)}:${h12[2] ?? '00'}`;
  }
  return null;
}

/** "15:30" → "3:30 PM" */
export function formatTime12h(hhmm: string): string {
  const [h, m] = hhmm.split(':').map(Number);
  const suffix = h >= 12 ? 'PM' : 'AM';
  return `${h % 12 || 12}:${String(m).padStart(2, '0')} ${suffix}`;
}

/** "2026-12-12" → "Sat, 12 Dec 2026" */
export function formatDisplayDate(isoDate: string): string {
  const [y, m, d] = isoDate.split('-').map(Number);
  return new Intl.DateTimeFormat('en-IN', {
    weekday: 'short',
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    timeZone: 'UTC',
  }).format(new Date(Date.UTC(y, m - 1, d)));
}
