// Dates are plain "YYYY-MM-DD" strings, the same form the server uses. The server decides what is bookable;
// these helpers only lay days out on the screen.
const pad = (n) => String(n).padStart(2, '0');

export const toISO = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
export const fromISO = (iso) => {
  const [y, m, d] = iso.split('-').map(Number);
  return new Date(y, m - 1, d);
};
export const addDays = (iso, n) => {
  const d = fromISO(iso);
  d.setDate(d.getDate() + n);
  return toISO(d);
};
export const todayISO = () => toISO(new Date());
export const weekday = (iso) => fromISO(iso).getDay(); // 0 is Sunday
export const mondayOf = (iso) => addDays(iso, weekday(iso) === 0 ? -6 : 1 - weekday(iso));

// The first weekday after today: the earliest day the clinic can be booked.
export function nextBookableDay(from = todayISO()) {
  let d = addDays(from, 1);
  while (weekday(d) === 0 || weekday(d) === 6) d = addDays(d, 1);
  return d;
}

export const dayShort = (iso) => fromISO(iso).toLocaleDateString('en-US', { weekday: 'short' });
export const dayNumber = (iso) => fromISO(iso).getDate();
export const dayLabel = (iso) => fromISO(iso).toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' });
export const dayLong = (iso) => fromISO(iso).toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric' });

export function timeLabel(hhmm) {
  const [h, m] = hhmm.split(':').map(Number);
  return `${h % 12 || 12}:${pad(m)} ${h < 12 ? 'AM' : 'PM'}`;
}

export const money = (cents) => `$${(cents / 100).toFixed(2)}`;

export const clock = (iso) => new Date(iso).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
export const minutesSeconds = (secs) => `${Math.floor(secs / 60)}:${pad(secs % 60)}`;

export const REASONS = [
  { code: 'checkup', label: 'Check-up' },
  { code: 'follow_up', label: 'Follow-up' },
  { code: 'new_concern', label: 'New concern' },
  { code: 'medication_review', label: 'Medication review' },
];
export const reasonLabel = (code) => REASONS.find((r) => r.code === code)?.label ?? code;

export const MESSAGE_LABEL = {
  appointment_booked: 'Appointment confirmation',
  appointment_cancelled: 'Appointment cancellation notice',
  order_placed: 'Order confirmation',
  order_cancelled: 'Order cancellation notice',
};
