// All appointment times are clinic-local wall-clock strings ("YYYY-MM-DDTHH:mm")
// so nothing depends on the server's or the browser's timezone.

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const SLOT_RE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/;

const pad = (n: number): string => String(n).padStart(2, '0');

const asUtc = (date: string): Date => new Date(`${date}T00:00:00Z`);

export const isDate = (value: string): boolean =>
  DATE_RE.test(value) && !Number.isNaN(asUtc(value).getTime());

export const isSlot = (value: string): boolean =>
  SLOT_RE.test(value) && isDate(value.slice(0, 10));

export const addDays = (date: string, days: number): string => {
  const d = asUtc(date);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
};

export const daysBetween = (from: string, to: string): number =>
  Math.round((asUtc(to).getTime() - asUtc(from).getTime()) / 86_400_000);

export const weekday = (date: string): number => asUtc(date).getUTCDay();

export const weekdayName = (date: string): string =>
  new Intl.DateTimeFormat('en-AU', { weekday: 'long', timeZone: 'UTC' }).format(
    asUtc(date),
  );

export const toSlot = (date: string, minutesFromMidnight: number): string =>
  `${date}T${pad(Math.floor(minutesFromMidnight / 60))}:${pad(minutesFromMidnight % 60)}`;

export const slotMinutes = (slot: string): number =>
  Number(slot.slice(11, 13)) * 60 + Number(slot.slice(14, 16));

export const addMinutes = (slot: string, minutes: number): string =>
  toSlot(slot.slice(0, 10), slotMinutes(slot) + minutes);

/** Current wall-clock time at the clinic, as "YYYY-MM-DDTHH:mm". */
export const clinicNow = (timeZone: string, at: Date = new Date()): string => {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(at);
  const get = (type: string): string =>
    parts.find(p => p.type === type)?.value ?? '00';
  return `${get('year')}-${get('month')}-${get('day')}T${get('hour')}:${get('minute')}`;
};

/** "Mon 14 Dec 2026, 9:30 am" */
export const formatSlot = (slot: string): string => {
  const d = new Date(`${slot}:00Z`);
  const day = new Intl.DateTimeFormat('en-AU', {
    weekday: 'short',
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    timeZone: 'UTC',
  }).format(d);
  const time = new Intl.DateTimeFormat('en-AU', {
    hour: 'numeric',
    minute: '2-digit',
    hour12: true,
    timeZone: 'UTC',
  }).format(d);
  return `${day}, ${time}`;
};
