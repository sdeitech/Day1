import { ToolError } from './errors.js';

// Dates are worked out here, in code, in the business time zone. The model never does date maths.
const DAYS = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'];

export function todayISO(now, timeZone) {
  return new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(now);
}

export const addDays = (iso, n) => {
  const d = new Date(`${iso}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
};

export const weekdayOf = (iso) => new Date(`${iso}T00:00:00Z`).getUTCDay();
export const weekdayName = (iso) => DAYS[weekdayOf(iso)];

// Words for people, never for code: "Thursday, December 17" and "9:00 AM".
export const friendlyDate = (iso) =>
  new Intl.DateTimeFormat('en-US', { weekday: 'long', month: 'long', day: 'numeric', timeZone: 'UTC' }).format(new Date(`${iso}T00:00:00Z`));
export const friendlyTime = (hhmm) => {
  const [h, m] = hhmm.split(':').map(Number);
  return `${h % 12 || 12}:${String(m).padStart(2, '0')} ${h < 12 ? 'AM' : 'PM'}`;
};
export const friendlyWhen = (iso, hhmm) => `${friendlyDate(iso)} at ${friendlyTime(hhmm)}`;

const MONTHS = ['january', 'february', 'march', 'april', 'may', 'june', 'july', 'august', 'september', 'october', 'november', 'december'];
const MONTH_RE = '(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sept?(?:ember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)';
const monthIndex = (word) => MONTHS.findIndex((m) => m.startsWith(word.slice(0, 3)));
const NUMBER_WORDS = { a: 1, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10 };
const pad = (n) => String(n).padStart(2, '0');

// A real calendar date or nothing. Rolls to next year when the date has already passed this year.
function dateIn(year, month, day, today) {
  const iso = `${year}-${pad(month + 1)}-${pad(day)}`;
  const d = new Date(`${iso}T00:00:00Z`);
  return d.getUTCMonth() === month && d.getUTCDate() === day && iso >= today ? iso : null;
}
function monthDay(month, day, today) {
  const year = Number(today.slice(0, 4));
  return dateIn(year, month, day, today) ?? dateIn(year + 1, month, day, today);
}

export function timeOfDayIn(text) {
  const t = text.toLowerCase();
  if (/\bmorning\b/.test(t)) return 'morning';
  if (/\bafternoon\b/.test(t)) return 'afternoon';
  if (/\bevening\b/.test(t)) return 'evening';
  return null;
}

export function parseDate(text, { now = new Date(), timeZone }) {
  const t = String(text).toLowerCase();
  const today = todayISO(now, timeZone);
  const timeOfDay = timeOfDayIn(t);
  const one = (iso) => ({ dateFrom: iso, dateTo: iso, timeOfDay, weekday: weekdayName(iso) });

  const iso = t.match(/\b(\d{4}-\d{2}-\d{2})\b/);
  if (iso) {
    if (Number.isNaN(new Date(`${iso[1]}T00:00:00Z`).getTime())) throw new ToolError('UNPARSEABLE', 'That is not a real date. Ask for a specific day.');
    return one(iso[1]);
  }
  if (/day after tomorrow/.test(t)) return one(addDays(today, 2));
  if (/\btomorrow\b/.test(t)) return one(addDays(today, 1));
  if (/\btoday\b/.test(t)) return one(today);

  const named = t.match(new RegExp(`\\b(\\d{1,2})(?:st|nd|rd|th)?\\s+(?:of\\s+)?${MONTH_RE}\\b`)) ?? t.match(new RegExp(`\\b${MONTH_RE}\\s+(\\d{1,2})(?:st|nd|rd|th)?\\b`));
  if (named) {
    const [a, b] = [named[1], named[2]];
    const [word, day] = /^\d/.test(a) ? [b, a] : [a, b];
    const found = monthDay(monthIndex(word), Number(day), today);
    if (found) return one(found);
    throw new ToolError('UNPARSEABLE', 'That is not a real date. Ask for a specific day.');
  }
  const slash = t.match(/\b(\d{1,2})\/(\d{1,2})(?:\/\d{2,4})?\b/); // US order: month first
  if (slash) {
    const found = monthDay(Number(slash[1]) - 1, Number(slash[2]), today);
    if (found) return one(found);
    throw new ToolError('UNPARSEABLE', 'That is not a real date. Ask for a specific day.');
  }
  const inDays = t.match(/\bin (\d{1,2}|a|one|two|three|four|five|six|seven|eight|nine|ten) (day|days|week|weeks)\b/);
  if (inDays) {
    const n = (NUMBER_WORDS[inDays[1]] ?? Number(inDays[1])) * (inDays[2].startsWith('week') ? 7 : 1);
    return one(addDays(today, n));
  }
  const ofMonth = t.match(/\bthe (\d{1,2})(?:st|nd|rd|th)\b/);
  if (ofMonth) {
    const day = Number(ofMonth[1]);
    const year = Number(today.slice(0, 4));
    const thisMonth = Number(today.slice(5, 7)) - 1;
    // This month if the day is still ahead, otherwise the next month that has such a day.
    for (let i = 0; i < 3; i++) {
      const m = thisMonth + i;
      const found = dateIn(year + Math.floor(m / 12), m % 12, day, today);
      if (found) return one(found);
    }
    throw new ToolError('UNPARSEABLE', 'That is not a real date. Ask for a specific day.');
  }

  const wd = DAYS.findIndex((d) => new RegExp(`\\b${d}\\b`).test(t));
  if (wd >= 0) {
    // The coming occurrence. Today's own weekday means a week from today.
    let delta = (wd - weekdayOf(today) + 7) % 7;
    if (delta === 0) delta = 7;
    return one(addDays(today, delta));
  }
  if (/next week/.test(t)) {
    const monday = addDays(today, ((8 - weekdayOf(today)) % 7) || 7);
    return { dateFrom: monday, dateTo: addDays(monday, 4), timeOfDay, weekday: null };
  }
  if (/this week/.test(t)) {
    return { dateFrom: today, dateTo: addDays(today, Math.max(0, 5 - weekdayOf(today))), timeOfDay, weekday: null };
  }
  throw new ToolError('UNPARSEABLE', 'Could not understand that date. Ask the person for a specific day.');
}
