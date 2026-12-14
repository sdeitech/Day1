// Hotel room bookings. Pure business rules — no AI code.
// Every function: (store, args, now = new Date()) → plain object, or throws BookingError.
import { config } from './config.js';
import {
  BookingError, addDays, cleanText, minutesUntil, money, newId, normalizePhone, nowParts,
  parseCount, parseDate, surname, toMinutes, weekday, weekdayName,
} from './common.js';

const H = config.hotel;
const MAX_GUESTS = 5;

const isWeekendNight = (date) => [5, 6].includes(weekday(date)); // Friday & Saturday nights
const nightRate = (room, date) => (isWeekendNight(date) ? room.weekendRate : room.rate);

function nightsOf(checkIn, checkOut) {
  const out = [];
  for (let d = checkIn; d < checkOut; d = addDays(d, 1)) out.push(d);
  return out;
}

function validateStay(checkInValue, checkOutValue, now) {
  const checkIn = parseDate(checkInValue);
  const checkOut = parseDate(checkOutValue);
  const n = nowParts(now);
  if (checkIn < n.date) throw new BookingError(`Check-in ${checkIn} is in the past. Today is ${n.date}.`);
  if (checkIn === n.date && n.minutes >= toMinutes(H.lastSameDayBooking)) {
    throw new BookingError(`Same-day bookings close at ${H.lastSameDayBooking}. The earliest check-in is ${addDays(n.date, 1)}.`);
  }
  const last = addDays(n.date, H.horizonDays);
  if (checkIn > last) throw new BookingError(`Rooms can be booked up to ${H.horizonDays} days ahead (check-in by ${last}).`);
  if (checkOut <= checkIn) throw new BookingError('Check-out must be at least one day after check-in.');
  const nights = nightsOf(checkIn, checkOut);
  if (nights.length > H.maxNights) throw new BookingError(`Online bookings are limited to ${H.maxNights} nights. For longer stays please contact the front desk.`);
  return { checkIn, checkOut, nights };
}

const roomsTaken = (data, roomId, date) =>
  data.stays.filter((s) => s.status === 'confirmed' && s.roomType === roomId && s.checkIn <= date && date < s.checkOut).length;

/** Rooms of a type free on EVERY night of the stay. */
const roomsLeft = (data, room, nights) => Math.min(...nights.map((d) => room.inventory - roomsTaken(data, room.id, d)));

/** Deterministic price: nightly rates (weekend surcharge) + tax. */
export function quote(room, nights) {
  const subtotal = money(nights.reduce((sum, d) => sum + nightRate(room, d), 0));
  const tax = money(subtotal * H.taxRate);
  return {
    nights: nights.length,
    weekend_nights: nights.filter(isWeekendNight).length,
    subtotal, tax, total: money(subtotal + tax), currency: config.currency,
  };
}

const roomView = (r) => ({
  room_type: r.id, name: r.name, max_guests: r.maxGuests, size: r.size, amenities: r.amenities,
  rate_per_night: r.rate, weekend_rate_per_night: r.weekendRate, currency: config.currency,
});

function getRoom(data, id) {
  const key = String(id ?? '').trim().toUpperCase();
  const room = data.rooms.find((r) => r.id === key);
  if (!room) throw new BookingError(`Unknown room type '${id}'. Valid types: ${data.rooms.map((r) => r.id).join(', ')}.`);
  return room;
}

const stayView = (data, s) => {
  const room = getRoom(data, s.roomType);
  return {
    booking_id: s.id, status: s.status, room_type: room.id, room_name: room.name,
    check_in: s.checkIn, check_in_day: weekdayName(s.checkIn), check_out: s.checkOut, check_out_day: weekdayName(s.checkOut),
    check_in_time: H.checkInTime, nights: s.nights, guests: s.guests, guest_name: s.guestName, phone: s.phone,
    special_requests: s.specialRequests, subtotal: s.subtotal, tax: s.tax, total: s.total, currency: config.currency,
    ...(s.status === 'cancelled' && { cancellation_fee: s.cancellationFee, refund: s.refund }),
  };
};

/** Identity check: phone AND guest surname must match (no one can look up a stay by phone alone). */
function findOwned(data, bookingId, phone, lastName) {
  const id = String(bookingId ?? '').trim().toUpperCase();
  const p = normalizePhone(phone);
  const ln = surname(lastName);
  const stay = data.stays.find((s) => s.id === id && s.phone === p && surname(s.guestName) === ln);
  if (!stay) throw new BookingError(`No booking ${id || '(blank)'} found for that phone number and surname.`);
  return stay;
}

// ───────────────────────────── public API (one per tool) ─────────────────────────────

export function listRoomTypes(store) {
  return {
    rooms: store.data.rooms.map(roomView),
    policies: {
      check_in: H.checkInTime, check_out: '11:00', tax_rate: `${H.taxRate * 100}%`,
      weekend_rates: 'Friday and Saturday nights use the weekend rate.',
      cancellation: `Free until ${H.freeCancelHours} hours before check-in; later cancellations pay the first night.`,
      payment: 'Paid at check-in. Never share card details in chat.',
    },
  };
}

export function searchRooms(store, { check_in, check_out, guests }, now = new Date()) {
  const { checkIn, checkOut, nights } = validateStay(check_in, check_out, now);
  const g = parseCount(guests ?? 1, 'Guests', 1, MAX_GUESTS);
  const rooms = store.data.rooms.map((room) => {
    const left = Math.max(0, roomsLeft(store.data, room, nights));
    const reason = g > room.maxGuests ? `fits at most ${room.maxGuests} guests` : left === 0 ? 'sold out for these dates' : null;
    return { ...roomView(room), available: !reason, rooms_left: left, ...(reason && { reason }), price: quote(room, nights) };
  });
  const result = { check_in: checkIn, check_out: checkOut, nights: nights.length, guests: g, rooms };
  if (!rooms.some((r) => r.available)) result.note = 'Nothing available for these dates and guests. Suggest other dates or splitting into two rooms.';
  return result;
}

export function bookRoom(store, args, now = new Date()) {
  const { checkIn, checkOut, nights } = validateStay(args.check_in, args.check_out, now);
  const guests = parseCount(args.guests ?? 1, 'Guests', 1, MAX_GUESTS);
  const guestName = cleanText(args.guest_name, 'Guest name', { max: 80, min: 2 });
  const phone = normalizePhone(args.phone);
  const specialRequests = cleanText(args.special_requests, 'Special requests', { max: 300, required: false });

  return store.transact((data) => {
    const room = getRoom(data, args.room_type);
    if (guests > room.maxGuests) throw new BookingError(`${room.name} fits at most ${room.maxGuests} guests. Choose a larger room or book two rooms.`);

    const overlap = data.stays.find((s) => s.status === 'confirmed' && s.phone === phone && s.roomType === room.id && s.checkIn < checkOut && checkIn < s.checkOut);
    if (overlap) throw new BookingError(`This phone number already has booking ${overlap.id} for a ${room.name} on overlapping dates (${overlap.checkIn} to ${overlap.checkOut}). It may already be booked.`);

    if (roomsLeft(data, room, nights) <= 0) {
      const others = data.rooms.filter((r) => r.id !== room.id && r.maxGuests >= guests && roomsLeft(data, r, nights) > 0).map((r) => r.name);
      throw new BookingError(`Sorry, the ${room.name} is sold out for ${checkIn} to ${checkOut}. ${others.length ? `Still available: ${others.join(', ')}.` : 'No other rooms fit these dates. Try different dates.'}`);
    }

    const price = quote(room, nights);
    const stay = {
      id: newId('STY', (id) => data.stays.some((s) => s.id === id)),
      roomType: room.id, checkIn, checkOut, nights: nights.length, guests, guestName, phone, specialRequests,
      firstNightRate: nightRate(room, checkIn), subtotal: price.subtotal, tax: price.tax, total: price.total,
      status: 'confirmed', createdAt: nowParts(now).stamp,
    };
    data.stays.push(stay);
    return stayView(data, stay);
  });
}

export function cancelRoomBooking(store, { booking_id, phone, last_name }, now = new Date()) {
  return store.transact((data) => {
    const stay = findOwned(data, booking_id, phone, last_name);
    if (stay.status !== 'confirmed') throw new BookingError(`Booking ${stay.id} is already ${stay.status}.`);
    const minutesLeft = minutesUntil(stay.checkIn, toMinutes(H.checkInTime), now);
    if (minutesLeft <= 0) throw new BookingError(`Booking ${stay.id} has already started. Please speak to the front desk.`);
    const late = minutesLeft < H.freeCancelHours * 60;
    const fee = late ? money(stay.firstNightRate * (1 + H.taxRate)) : 0;
    Object.assign(stay, { status: 'cancelled', cancellationFee: fee, refund: money(stay.total - fee) });
    return { ...stayView(data, stay), policy_applied: late ? `Cancelled within ${H.freeCancelHours} hours of check-in, so the first night is charged.` : 'Free cancellation.' };
  });
}

export function getMyStays(store, { phone, last_name }, now = new Date()) {
  const p = normalizePhone(phone);
  const ln = surname(last_name);
  if (!ln) throw new BookingError('Please provide the guest surname used for the booking.');
  const today = nowParts(now).date;
  const stays = store.data.stays
    .filter((s) => s.phone === p && surname(s.guestName) === ln && s.checkOut >= today)
    .sort((a, b) => a.checkIn.localeCompare(b.checkIn))
    .map((s) => stayView(store.data, s));
  return stays.length ? { stays } : { stays, note: 'No upcoming stays for that phone number and surname.' };
}
