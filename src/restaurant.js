// Restaurant table reservations. Pure business rules — no AI code.
// Every function: (store, args, now = new Date()) → plain object, or throws BookingError.
import { config } from './config.js';
import {
  BookingError, DAY_NAMES, addDays, cleanText, hhmm, minutesUntil, money, newId, normalizePhone,
  nowParts, parseCount, parseDate, parseTime, surname, toMinutes, weekday, weekdayName,
} from './common.js';
import { MENU_HIGHLIGHTS } from './store.js';

const R = config.restaurant;

// Kitchen must be alerted for anything that sounds like an allergy or strict dietary need.
const KITCHEN_ALERT = /allerg|anaphyla|celiac|coeliac|gluten|peanut|\bnuts?\b|tree nut|shellfish|seafood|lactose|dairy|\beggs?\b|\bsoy|sesame|halal|kosher|\bjain\b|vegan/i;

const seatMinutes = (party) => (party >= R.largePartySize ? R.largePartySeatMinutes : R.seatMinutes);
const depositFor = (party) => (party >= R.largePartySize ? money(party * R.depositPerPerson) : 0);

/** Seating start times for a date (empty when closed). */
function seatingTimes(date) {
  if (R.closedWeekdays.includes(weekday(date))) return [];
  const out = [];
  for (const s of R.services) {
    for (let t = toMinutes(s.first); t <= toMinutes(s.last); t += R.slotMinutes) out.push({ service: s.name, start: t });
  }
  return out;
}

/** A table suits a party if it seats them and does not waste more than 2 seats. */
const suits = (table, party) => table.seats >= party && table.seats - party <= 2;

const overlaps = (r, date, start, dur) => r.status === 'confirmed' && r.date === date && r.start < start + dur && start < r.start + r.duration;

/** Smallest suitable free table, or null. */
function allocate(data, date, start, party) {
  const dur = seatMinutes(party);
  return data.tables
    .filter((t) => suits(t, party))
    .sort((a, b) => a.seats - b.seats || a.id.localeCompare(b.id))
    .find((t) => !data.reservations.some((r) => r.tableId === t.id && overlaps(r, date, start, dur))) ?? null;
}

function checkDate(date, now) {
  const today = nowParts(now).date;
  if (date < today) throw new BookingError(`${date} is in the past. Today is ${today}.`);
  const last = addDays(today, R.horizonDays);
  if (date > last) throw new BookingError(`Tables can be reserved up to ${R.horizonDays} days ahead (until ${last}).`);
  if (R.closedWeekdays.includes(weekday(date))) {
    throw new BookingError(`The restaurant is closed on ${weekdayName(date)}s. Open ${openDays()}.`);
  }
}

const openDays = () => DAY_NAMES.filter((_, i) => !R.closedWeekdays.includes(i)).join(', ');

function freeTimes(data, date, party, now) {
  return seatingTimes(date)
    .filter(({ start }) => minutesUntil(date, start, now) >= R.leadMinutes && allocate(data, date, start, party))
    .map(({ service, start }) => ({ service, time: hhmm(start) }));
}

const reservationView = (r) => ({
  reservation_id: r.id, status: r.status, date: r.date, weekday: weekdayName(r.date), time: hhmm(r.start),
  service: r.service, party_size: r.partySize, table_area: r.area, seating_minutes: r.duration,
  guest_name: r.guestName, phone: r.phone, occasion: r.occasion, dietary_notes: r.dietaryNotes,
  kitchen_alert: r.kitchenAlert, deposit: r.deposit, currency: config.currency,
  ...(r.status === 'cancelled' && { deposit_refund: r.depositRefund }),
});

function findOwned(data, reservationId, phone, lastName) {
  const id = String(reservationId ?? '').trim().toUpperCase();
  const p = normalizePhone(phone);
  const ln = surname(lastName);
  const r = data.reservations.find((x) => x.id === id && x.phone === p && surname(x.guestName) === ln);
  if (!r) throw new BookingError(`No reservation ${id || '(blank)'} found for that phone number and surname.`);
  return r;
}

// ───────────────────────────── public API (one per tool) ─────────────────────────────

export function getRestaurantInfo() {
  return {
    open_days: openDays(),
    closed: R.closedWeekdays.map((i) => DAY_NAMES[i]),
    lunch: `${R.services[0].first}-${R.services[0].last} (last seating)`,
    dinner: `${R.services[1].first}-${R.services[1].last} (last seating)`,
    table_time: `${R.seatMinutes} minutes (${R.largePartySeatMinutes} for parties of ${R.largePartySize}+)`,
    max_party_online: R.maxPartySize,
    deposit: `${R.depositPerPerson} ${config.currency} per person for parties of ${R.largePartySize}+, refunded if cancelled ${R.freeCancelMinutes / 60}+ hours before.`,
    menu_highlights: MENU_HIGHLIGHTS,
    notes: 'Tell us about allergies when booking. The kitchen is alerted automatically.',
  };
}

export function checkTableAvailability(store, { date, party_size }, now = new Date()) {
  const day = parseDate(date);
  checkDate(day, now);
  const party = parseCount(party_size, 'Party size', 1, R.maxPartySize);
  const times = freeTimes(store.data, day, party, now);
  return {
    date: day, weekday: weekdayName(day), party_size: party, seating_minutes: seatMinutes(party), deposit: depositFor(party),
    lunch: times.filter((t) => t.service === 'lunch').map((t) => t.time),
    dinner: times.filter((t) => t.service === 'dinner').map((t) => t.time),
    ...(!times.length && { note: 'Fully booked for this party size. Suggest another day.' }),
  };
}

export function bookTable(store, args, now = new Date()) {
  const day = parseDate(args.date);
  checkDate(day, now);
  const partyRaw = Number(args.party_size);
  if (Number.isInteger(partyRaw) && partyRaw > R.maxPartySize) {
    throw new BookingError(`Online bookings take up to ${R.maxPartySize} guests. For larger groups please call the restaurant about private dining.`);
  }
  const party = parseCount(args.party_size, 'Party size', 1, R.maxPartySize);
  const start = parseTime(args.time);
  const slot = seatingTimes(day).find((s) => s.start === start);
  if (!slot) {
    throw new BookingError(`${hhmm(start)} is not a seating time. Lunch ${R.services[0].first}-${R.services[0].last}, dinner ${R.services[1].first}-${R.services[1].last}, every ${R.slotMinutes} minutes.`);
  }
  if (minutesUntil(day, start, now) < R.leadMinutes) {
    throw new BookingError(`Reservations need at least ${R.leadMinutes} minutes' notice.`);
  }
  const guestName = cleanText(args.guest_name, 'Guest name', { max: 80, min: 2 });
  const phone = normalizePhone(args.phone);
  const occasion = cleanText(args.occasion, 'Occasion', { max: 80, required: false });
  const dietaryNotes = cleanText(args.dietary_notes, 'Dietary notes', { max: 200, required: false });

  return store.transact((data) => {
    const dur = seatMinutes(party);
    const clash = data.reservations.find((r) => r.phone === phone && overlaps(r, day, start, dur));
    if (clash) throw new BookingError(`This phone number already has reservation ${clash.id} at ${hhmm(clash.start)} on ${day}. It may already be booked.`);

    const table = allocate(data, day, start, party);
    if (!table) {
      const near = freeTimes(data, day, party, now).map((t) => t.time)
        .sort((a, b) => Math.abs(toMinutes(a) - start) - Math.abs(toMinutes(b) - start)).slice(0, 4).sort();
      throw new BookingError(`Sorry, no table for ${party} at ${hhmm(start)} on ${day}. ${near.length ? `Closest free times: ${near.join(', ')}.` : 'That day is fully booked for this party size.'}`);
    }

    const reservation = {
      id: newId('TBL', (id) => data.reservations.some((r) => r.id === id)),
      tableId: table.id, area: table.area, date: day, start, duration: dur, service: slot.service, partySize: party,
      guestName, phone, occasion, dietaryNotes, kitchenAlert: KITCHEN_ALERT.test(dietaryNotes),
      deposit: depositFor(party), status: 'confirmed', createdAt: nowParts(now).stamp,
    };
    data.reservations.push(reservation);
    return reservationView(reservation);
  });
}

export function cancelTable(store, { reservation_id, phone, last_name }, now = new Date()) {
  return store.transact((data) => {
    const r = findOwned(data, reservation_id, phone, last_name);
    if (r.status !== 'confirmed') throw new BookingError(`Reservation ${r.id} is already ${r.status}.`);
    const minutesLeft = minutesUntil(r.date, r.start, now);
    if (minutesLeft <= 0) throw new BookingError(`Reservation ${r.id} time has already passed.`);
    const refund = minutesLeft >= R.freeCancelMinutes ? r.deposit : 0;
    Object.assign(r, { status: 'cancelled', depositRefund: refund });
    return {
      ...reservationView(r),
      policy_applied: r.deposit === 0 ? 'No deposit was taken.'
        : refund ? 'Deposit refunded in full.' : `Cancelled less than ${R.freeCancelMinutes / 60} hours before, so the deposit is kept.`,
    };
  });
}

export function getMyReservations(store, { phone, last_name }, now = new Date()) {
  const p = normalizePhone(phone);
  const ln = surname(last_name);
  if (!ln) throw new BookingError('Please provide the guest surname used for the reservation.');
  const today = nowParts(now).date;
  const reservations = store.data.reservations
    .filter((r) => r.phone === p && surname(r.guestName) === ln && r.date >= today)
    .sort((a, b) => a.date.localeCompare(b.date) || a.start - b.start)
    .map(reservationView);
  return reservations.length ? { reservations } : { reservations, note: 'No upcoming reservations for that phone number and surname.' };
}
