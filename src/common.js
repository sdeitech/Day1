// Shared helpers: errors, date/time parsing, validation, ids.
import { randomBytes } from 'node:crypto';

/** A booking rule was broken. The message is safe to show to the customer. */
export class BookingError extends Error {
  constructor(message) {
    super(message);
    this.name = 'BookingError';
  }
}

export const DAY_NAMES = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

const pad = (n) => String(n).padStart(2, '0');

/** Local calendar date of a Date as YYYY-MM-DD. */
export const isoDate = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;

/** Minutes since midnight → "HH:MM". */
export const hhmm = (minutes) => `${pad(Math.floor(minutes / 60))}:${pad(minutes % 60)}`;

/** "HH:MM" → minutes since midnight (trusted input). */
export const toMinutes = (s) => {
  const [h, m] = s.split(':').map(Number);
  return h * 60 + m;
};

/** Split a Date into the local date string and minutes since midnight. */
export function nowParts(now = new Date()) {
  const date = isoDate(now);
  const minutes = now.getHours() * 60 + now.getMinutes();
  return { date, minutes, stamp: `${date}T${hhmm(minutes)}` };
}

const dateFromIso = (s) => {
  const [y, m, d] = s.split('-').map(Number);
  return new Date(y, m - 1, d);
};

export const weekday = (dateStr) => dateFromIso(dateStr).getDay();
export const weekdayName = (dateStr) => DAY_NAMES[weekday(dateStr)];

export function addDays(dateStr, n) {
  const d = dateFromIso(dateStr);
  d.setDate(d.getDate() + n);
  return isoDate(d);
}

/** Validate a YYYY-MM-DD date string (rejects impossible dates like 2026-02-30). */
export function parseDate(value) {
  const s = String(value ?? '').trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s) || isoDate(dateFromIso(s)) !== s) {
    throw new BookingError(`'${value}' is not a valid date. Use YYYY-MM-DD.`);
  }
  return s;
}

/** Parse "14:30", "2:30 pm", "2pm", "9" → minutes since midnight. */
export function parseTime(value) {
  const s = String(value ?? '').trim().toLowerCase().replace(/\s+/g, '').replace(/\./g, '');
  const m = /^(\d{1,2})(?::(\d{2}))?(am|pm)?$/.exec(s);
  if (m) {
    let h = Number(m[1]);
    const min = Number(m[2] ?? 0);
    const ok = min <= 59 && (m[3] ? h >= 1 && h <= 12 : h <= 23);
    if (ok) {
      if (m[3]) h = (h % 12) + (m[3] === 'pm' ? 12 : 0);
      return h * 60 + min;
    }
  }
  throw new BookingError(`'${value}' is not a valid time. Use 24-hour HH:MM, e.g. 14:30.`);
}

/** Keep digits only; 7–15 digits. */
export function normalizePhone(value) {
  const digits = String(value ?? '').replace(/\D/g, '');
  if (digits.length < 7 || digits.length > 15) {
    throw new BookingError('Please provide a valid phone number (7–15 digits).');
  }
  return digits;
}

/** Collapse whitespace and enforce length rules. */
export function cleanText(value, field, { max = 120, min = 0, required = true } = {}) {
  const v = String(value ?? '').replace(/\s+/g, ' ').trim();
  if (required && !v) throw new BookingError(`${field} is required.`);
  if (v && v.length < min) throw new BookingError(`${field} looks too short — please give the full ${field.toLowerCase()}.`);
  if (v.length > max) throw new BookingError(`${field} is too long (max ${max} characters).`);
  return v;
}

export const newId = (prefix) => `${prefix}-${randomBytes(3).toString('hex').toUpperCase()}`;

export const money = (n) => Math.round(n * 100) / 100;
