import { DateTime, IANAZone } from 'luxon';

/**
 * Deterministic date/time resolution. The LLM only returns raw phrases ("next friday", "after 4 PM");
 * everything here runs in the user's time zone and never consults a model.
 */

export function safeZone(tz: string | null | undefined): string {
  return tz && IANAZone.isValidZone(tz) ? tz : 'UTC';
}

export function nowIn(nowIso: string, tz: string): DateTime {
  const dt = DateTime.fromISO(nowIso, { zone: 'utc' });
  const base = dt.isValid ? dt : DateTime.utc();
  return base.setZone(safeZone(tz));
}

export type DateResolution =
  | { ok: true; date: string }
  | { ok: false; reason: 'PAST' | 'UNPARSEABLE' | 'INVALID' | 'TOO_FAR'; detail?: string };

const WEEKDAYS: Record<string, number> = {
  monday: 1, mon: 1, tuesday: 2, tue: 2, tues: 2, wednesday: 3, wed: 3, thursday: 4, thu: 4, thur: 4, thurs: 4,
  friday: 5, fri: 5, saturday: 6, sat: 6, sunday: 7, sun: 7,
};
const MONTHS: Record<string, number> = {
  january: 1, jan: 1, february: 2, feb: 2, march: 3, mar: 3, april: 4, apr: 4, may: 5, june: 6, jun: 6, july: 7, jul: 7,
  august: 8, aug: 8, september: 9, sep: 9, sept: 9, october: 10, oct: 10, november: 11, nov: 11, december: 12, dec: 12,
};
const NUMBER_WORDS: Record<string, number> = {
  a: 1, an: 1, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10,
};

const MAX_ADVANCE_DAYS = 365;

function fmt(d: DateTime): string {
  return d.toFormat('yyyy-MM-dd');
}

function numberOf(s: string): number | null {
  if (/^\d+$/.test(s)) return parseInt(s, 10);
  return NUMBER_WORDS[s] ?? null;
}

/** Resolve a phrase or ISO date to yyyy-MM-dd relative to `now` (already in the user's zone). */
export function resolveDate(input: string, now: DateTime): DateResolution {
  const text = input.trim().toLowerCase().replace(/[,.]+$/g, '').replace(/\s+/g, ' ');
  if (!text) return { ok: false, reason: 'UNPARSEABLE' };
  const today = now.startOf('day');
  const done = (d: DateTime): DateResolution => {
    if (!d.isValid) return { ok: false, reason: 'INVALID' };
    const day = d.startOf('day');
    if (day < today) return { ok: false, reason: 'PAST', detail: fmt(day) };
    if (day.diff(today, 'days').days > MAX_ADVANCE_DAYS) return { ok: false, reason: 'TOO_FAR', detail: fmt(day) };
    return { ok: true, date: fmt(day) };
  };
  const stripped = text.replace(/^(on|for|at)\s+/, '').replace(/^the\s+/, '');

  // explicit ISO
  let m = /^(\d{4})-(\d{2})-(\d{2})(?:t.*)?$/.exec(stripped);
  if (m) {
    const d = DateTime.fromObject({ year: +m[1]!, month: +m[2]!, day: +m[3]! }, { zone: now.zone });
    return d.isValid ? done(d) : { ok: false, reason: 'INVALID' };
  }
  if (/^(today|tonight|this evening|this afternoon|this morning)$/.test(stripped)) return done(today);
  if (stripped === 'tomorrow' || /^tomorrow\b/.test(stripped)) return done(today.plus({ days: 1 }));
  if (/^day after tomorrow$/.test(stripped) || /^the day after$/.test(stripped)) return done(today.plus({ days: 2 }));
  if (stripped === 'yesterday') return { ok: false, reason: 'PAST', detail: fmt(today.minus({ days: 1 })) };

  m = /^in (\d+|a|an|one|two|three|four|five|six|seven|eight|nine|ten) (day|days|week|weeks|month|months)$/.exec(stripped);
  if (m) {
    const n = numberOf(m[1]!) ?? 0;
    const unit = m[2]!.startsWith('day') ? 'days' : m[2]!.startsWith('week') ? 'weeks' : 'months';
    return done(today.plus({ [unit]: n }));
  }
  m = /^(\d+|a|an|one|two|three|four|five|six|seven|eight|nine|ten) (day|days|week|weeks) (ago)$/.exec(stripped);
  if (m) return { ok: false, reason: 'PAST' };

  if (stripped === 'next week') return done(today.plus({ weeks: 1 }).startOf('week'));
  if (stripped === 'this week') return done(today);
  if (stripped === 'next month') return done(today.plus({ months: 1 }).startOf('month'));

  m = /^(next|this|coming|upcoming|last)?\s*([a-z]+?)(?:\s+(morning|afternoon|evening))?$/.exec(stripped);
  if (m && m[2] && WEEKDAYS[m[2]] !== undefined) {
    const target = WEEKDAYS[m[2]]!;
    const mod = m[1];
    if (mod === 'last') {
      const diff = (today.weekday - target + 7) % 7 || 7;
      return { ok: false, reason: 'PAST', detail: fmt(today.minus({ days: diff })) };
    }
    let diff = (target - today.weekday + 7) % 7;
    if (mod === 'next' && diff === 0) diff = 7;
    return done(today.plus({ days: diff }));
  }

  // "5 march", "5th of march 2027", "march 5", "mar 5th, 2027"
  m = /^(\d{1,2})(?:st|nd|rd|th)?(?: of)? ([a-z]+)(?: (\d{4}))?$/.exec(stripped);
  let day: number | undefined;
  let month: number | undefined;
  let year: number | undefined;
  if (m && MONTHS[m[2]!] !== undefined) {
    day = +m[1]!; month = MONTHS[m[2]!]; year = m[3] ? +m[3] : undefined;
  } else {
    m = /^([a-z]+) (\d{1,2})(?:st|nd|rd|th)?(?:,? (\d{4}))?$/.exec(stripped);
    if (m && MONTHS[m[1]!] !== undefined) {
      month = MONTHS[m[1]!]; day = +m[2]!; year = m[3] ? +m[3] : undefined;
    }
  }
  if (day !== undefined && month !== undefined) {
    const explicitYear = year !== undefined;
    let d = DateTime.fromObject({ year: year ?? today.year, month, day }, { zone: now.zone });
    if (!d.isValid) return { ok: false, reason: 'INVALID' };
    if (!explicitYear && d < today) d = d.plus({ years: 1 });
    return done(d);
  }

  // dd/mm/yyyy is ambiguous across locales; only accept when unambiguous (day > 12) or month first with a 4 digit year
  m = /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})$/.exec(stripped);
  if (m) {
    const a = +m[1]!;
    const b = +m[2]!;
    const y = +m[3]!;
    if (a > 12 && b <= 12) return done(DateTime.fromObject({ year: y, month: b, day: a }, { zone: now.zone }));
    if (b > 12 && a <= 12) return done(DateTime.fromObject({ year: y, month: a, day: b }, { zone: now.zone }));
    if (a <= 12 && b <= 12) return done(DateTime.fromObject({ year: y, month: a, day: b }, { zone: now.zone }));
  }
  return { ok: false, reason: 'UNPARSEABLE' };
}

export interface TimeConstraint {
  /** Exact time requested ("at 4:30 pm"). */
  time?: string;
  after?: string;
  before?: string;
  timePreference?: 'MORNING' | 'AFTERNOON' | 'EVENING';
}

function to24(hRaw: string, minRaw: string | undefined, meridiem: string | undefined): string | null {
  let h = parseInt(hRaw, 10);
  const min = minRaw ? parseInt(minRaw, 10) : 0;
  if (Number.isNaN(h) || min > 59) return null;
  if (meridiem) {
    const pm = meridiem.replace(/\./g, '').toLowerCase() === 'pm';
    if (h < 1 || h > 12) return null;
    if (pm && h < 12) h += 12;
    if (!pm && h === 12) h = 0;
  } else if (h > 23) return null;
  return `${String(h).padStart(2, '0')}:${String(min).padStart(2, '0')}`;
}

const TIME_RX = String.raw`(\d{1,2})(?:[:.](\d{2}))?\s*(a\.?m\.?|p\.?m\.?)?`;

/** Parse "after 4 PM", "before 11am", "at 16:30", "morning", "noon" into constraints (24h HH:mm). */
export function parseTimeText(input: string): TimeConstraint | null {
  const text = input.trim().toLowerCase();
  if (!text) return null;
  const out: TimeConstraint = {};
  let m = new RegExp(String.raw`\b(?:after|from|later than|not before|past)\s+${TIME_RX}`).exec(text);
  if (m) {
    const t = to24(m[1]!, m[2], m[3]);
    if (t) out.after = t;
  }
  m = new RegExp(String.raw`\b(?:before|until|by|earlier than|no later than)\s+${TIME_RX}`).exec(text);
  if (m) {
    const t = to24(m[1]!, m[2], m[3]);
    if (t) out.before = t;
  }
  if (!out.after && !out.before) {
    if (/\b(noon|midday)\b/.test(text)) out.time = '12:00';
    else if (/\bmidnight\b/.test(text)) out.time = '00:00';
    else {
      m = new RegExp(String.raw`(?:\bat\s+|\baround\s+|\babout\s+|^)${TIME_RX}$`).exec(text) ?? new RegExp(String.raw`\bat\s+${TIME_RX}`).exec(text);
      if (m && (m[3] || m[2] || /\bat\b/.test(text) || /^\d{1,2}[:.]\d{2}/.test(text) || /^\d{1,2}\s*(a|p)/.test(text))) {
        const t = to24(m[1]!, m[2], m[3]);
        if (t) out.time = t;
      }
    }
  }
  if (/\bmorning\b/.test(text)) out.timePreference = 'MORNING';
  else if (/\bafternoon\b/.test(text)) out.timePreference = 'AFTERNOON';
  else if (/\b(evening|tonight|night)\b/.test(text)) out.timePreference = 'EVENING';
  return Object.keys(out).length ? out : null;
}

export function addMinutes(hhmm: string, minutes: number): string {
  const [h, m] = hhmm.split(':').map((x) => parseInt(x, 10)) as [number, number];
  const total = Math.min(24 * 60 - 1, Math.max(0, h * 60 + m + minutes));
  return `${String(Math.floor(total / 60)).padStart(2, '0')}:${String(total % 60).padStart(2, '0')}`;
}

/** Combines a local date/time in a zone into UTC ISO. Returns null for non-existent local times (DST gaps). */
export function localToUtcIso(date: string, time: string, tz: string): string | null {
  const dt = DateTime.fromISO(`${date}T${time}`, { zone: safeZone(tz) });
  if (!dt.isValid) return null;
  return dt.toUTC().toISO({ suppressMilliseconds: true });
}

export function isValidHHmm(s: string): boolean {
  return /^([01]\d|2[0-3]):[0-5]\d$/.test(s);
}
