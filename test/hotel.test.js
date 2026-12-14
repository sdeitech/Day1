import test from 'node:test';
import assert from 'node:assert/strict';
import { Store } from '../src/store.js';
import * as hotel from '../src/hotel.js';
import { normalizePhone } from '../src/common.js';

const NOW = new Date(2026, 11, 14, 10, 0); // Monday 2026-12-14 10:00
const FRI = '2026-12-18';
const SUN = '2026-12-20';
const book = (store, over = {}, now = NOW) => hotel.bookRoom(store, {
  room_type: 'DLX', check_in: FRI, check_out: SUN, guests: 2, guest_name: 'Asha Patel', phone: '7206422061', ...over,
}, now);

test('dates used by these tests', () => {
  assert.equal(NOW.getDay(), 1);
  assert.equal(new Date(2026, 11, 18).getDay(), 5);
});

test('pricing: weekend nights cost more, tax is added, all deterministic', () => {
  const s = new Store(null);
  const weekend = hotel.searchRooms(s, { check_in: FRI, check_out: SUN, guests: 2 }, NOW).rooms.find((r) => r.room_type === 'DLX').price;
  assert.deepEqual(weekend, { nights: 2, weekend_nights: 2, subtotal: 320, tax: 38.4, total: 358.4, currency: 'USD' });
  const weekday = hotel.searchRooms(s, { check_in: '2026-12-14', check_out: '2026-12-16', guests: 1 }, NOW).rooms.find((r) => r.room_type === 'DLX').price;
  assert.equal(weekday.total, 291.2);
});

test('search respects guest capacity', () => {
  const r = hotel.searchRooms(new Store(null), { check_in: FRI, check_out: SUN, guests: 4 }, NOW);
  const byType = Object.fromEntries(r.rooms.map((x) => [x.room_type, x]));
  assert.equal(byType.FAM.available, true);
  assert.equal(byType.STD.available, false);
  assert.match(byType.STD.reason, /at most 2 guests/);
});

test('inventory: a room type sells out per night, partial overlaps included', () => {
  const s = new Store(null);
  book(s, { room_type: 'EXE', phone: '9000000001' });
  book(s, { room_type: 'EXE', phone: '9000000002' });
  assert.throws(() => book(s, { room_type: 'EXE', phone: '9000000003' }), /sold out.*Still available: Standard Queen, Deluxe King, Family Suite/);
  assert.throws(() => book(s, { room_type: 'EXE', phone: '9000000003', check_in: '2026-12-19', check_out: '2026-12-21' }), /sold out/);
  assert.equal(book(s, { room_type: 'EXE', phone: '9000000003', check_in: SUN, check_out: '2026-12-22' }).status, 'confirmed');
  const left = hotel.searchRooms(s, { check_in: FRI, check_out: SUN, guests: 2 }, NOW).rooms.find((r) => r.room_type === 'EXE');
  assert.equal(left.rooms_left, 0);
});

test('booking validation and duplicate protection', () => {
  const s = new Store(null);
  const b = book(s);
  assert.match(b.booking_id, /^STY-[0-9A-F]{8}$/);
  assert.equal(b.total, 358.4);
  assert.throws(() => book(s), /already has booking .* It may already be booked/);
  assert.throws(() => book(s, { check_in: '2026-12-13' }), /in the past/);
  assert.throws(() => book(s, { check_out: FRI }), /after check-in/);
  assert.throws(() => book(s, { check_out: '2027-01-08' }), /limited to 14 nights/);
  assert.throws(() => book(s, { check_in: '2027-07-01', check_out: '2027-07-02' }), /180 days/);
  assert.throws(() => book(s, { guests: 6 }), /Guests must be a whole number from 1 to 5/);
  assert.throws(() => book(s, { room_type: 'STD', guests: 3, phone: '9000000009' }), /fits at most 2 guests/);
  assert.throws(() => book(s, { room_type: 'PENTHOUSE' }), /Unknown room type/);
  assert.throws(() => book(s, { check_in: '2026-12-14', check_out: '2026-12-15', phone: '9000000010' }, new Date(2026, 11, 14, 22, 30)), /Same-day bookings close/);
});

test('phone formats are the same customer', () => {
  assert.equal(normalizePhone('+91 72064 22061'), normalizePhone('7206422061'));
  assert.equal(normalizePhone('098765-43210'), '917206422061');
  assert.equal(normalizePhone('+1 (555) 010-0001'), '15550100001');
});

test('lookup and cancel need phone AND surname; fees are deterministic', () => {
  const s = new Store(null);
  const b = book(s);
  assert.throws(() => hotel.getMyStays(s, { phone: '7206422061' }, NOW), /surname/);
  assert.equal(hotel.getMyStays(s, { phone: '+91 72064 22061', last_name: 'patel' }, NOW).stays.length, 1);
  assert.equal(hotel.getMyStays(s, { phone: '7206422061', last_name: 'Smith' }, NOW).stays.length, 0);
  assert.throws(() => hotel.cancelRoomBooking(s, { booking_id: b.booking_id, phone: '7206422061', last_name: 'Smith' }, NOW), /No booking/);

  const free = hotel.cancelRoomBooking(s, { booking_id: b.booking_id, phone: '7206422061', last_name: 'Patel' }, NOW);
  assert.equal(free.cancellation_fee, 0);
  assert.equal(free.refund, 358.4);
  assert.throws(() => hotel.cancelRoomBooking(s, { booking_id: b.booking_id, phone: '7206422061', last_name: 'Patel' }, NOW), /already cancelled/);

  const b2 = book(s, { phone: '9876543211' });
  const late = hotel.cancelRoomBooking(s, { booking_id: b2.booking_id, phone: '9876543211', last_name: 'Patel' }, new Date(2026, 11, 17, 10, 0));
  assert.equal(late.cancellation_fee, 179.2); // first (Friday) night 160 + 12% tax
  assert.equal(late.refund, 179.2);
  assert.match(late.policy_applied, /first night is charged/);
});

test('a failed disk write leaves memory unchanged (real transactional store)', () => {
  const s = new Store('/dev/null/cannot-create/db.json'); // any write fails with ENOTDIR
  assert.throws(() => book(s), /ENOTDIR/);
  assert.equal(s.data.stays.length, 0, 'no half-applied booking in memory');
  assert.equal(hotel.searchRooms(s, { check_in: FRI, check_out: SUN, guests: 2 }, NOW).rooms.find((r) => r.room_type === 'DLX').rooms_left, 6);
});
