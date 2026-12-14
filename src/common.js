// Shared helpers: errors, date/time parsing, validation, ids.
import { randomBytes } from 'node:crypto';
import { config } from './config.js';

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

/** Minutes from `now` until `minutesOfDay` on `dateStr` (negative = already passed). DST-safe. */
export function minutesUntil(dateStr, minutesOfDay, now = new Date()) {
  const n = nowParts(now);
  const dayDiff = Math.round((dateFromIso(dateStr) - dateFromIso(n.date)) / 86_400_000);
  return dayDiff * 1440 + minutesOfDay - n.minutes;
}

/** Validate a YYYY-MM-DD date string (rejects impossible dates like 2026-02-30). */
export function parseDate(value) {
  const s = String(value ?? '').trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s) || isoDate(dateFromIso(s)) !== s) {
    throw new BookingError(`'${value}' is not a valid date. Use YYYY-MM-DD.`);
  }
  return s;
}

/** Parse "19:30", "7:30 pm", "7pm" → minutes since midnight. */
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
  throw new BookingError(`'${value}' is not a valid time. Use 24-hour HH:MM, e.g. 19:30.`);
}

/**
 * Normalise to international digits so "+91 72064 22061", "072064 22061" and "7206422061"
 * are the same customer (local 10-digit numbers get DEFAULT_COUNTRY_CODE).
 */
export function normalizePhone(value, countryCode = config.defaultCountryCode) {
  let d = String(value ?? '').replace(/\D/g, '');
  if (d.startsWith('00')) d = d.slice(2);
  if (d.length === 11 && d.startsWith('0')) d = d.slice(1);
  if (d.length === 10 && countryCode) d = countryCode + d;
  if (d.length < 8 || d.length > 15) throw new BookingError('Please provide a valid phone number (with area code).');
  return d;
}

/** Surname used as a second identity check, e.g. "Asha Patel" → "patel". */
export const surname = (name) => String(name ?? '').trim().toLowerCase().split(/\s+/).at(-1)?.replace(/[^\p{L}'-]/gu, '') ?? '';

/** Collapse whitespace and enforce length rules. */
export function cleanText(value, field, { max = 120, min = 0, required = true } = {}) {
  const v = String(value ?? '').replace(/\s+/g, ' ').trim();
  if (required && !v) throw new BookingError(`${field} is required.`);
  if (v && v.length < min) throw new BookingError(`${field} looks too short. Please give the full ${field.toLowerCase()}.`);
  if (v.length > max) throw new BookingError(`${field} is too long (max ${max} characters).`);
  return v;
}

/** Whole number within [min, max] or a BookingError. */
export function parseCount(value, field, min, max) {
  const n = Number(value);
  if (!Number.isInteger(n) || n < min || n > max) throw new BookingError(`${field} must be a whole number from ${min} to ${max}.`);
  return n;
}

/** Random id like "STY-1A2B3C4D", guaranteed unique against `exists`. */
export function newId(prefix, exists = () => false) {
  for (let i = 0; i < 10; i++) {
    const id = `${prefix}-${randomBytes(4).toString('hex').toUpperCase()}`;
    if (!exists(id)) return id;
  }
  throw new Error('Could not generate a unique id');
}

export const money = (n) => Math.round(n * 100) / 100;
