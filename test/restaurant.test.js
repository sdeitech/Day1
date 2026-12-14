import test from 'node:test';
import assert from 'node:assert/strict';
import { Store } from '../src/store.js';
import * as restaurant from '../src/restaurant.js';

const NOW = new Date(2026, 11, 15, 10, 0); // Tuesday 2026-12-15 10:00
const TUE = '2026-12-15';
const SAT = '2026-12-19';
let n = 0;
const book = (store, over = {}, now = NOW) => restaurant.bookTable(store, {
  date: SAT, time: '19:00', party_size: 2, guest_name: 'Leo Fernandes', phone: `90000${String(n++).padStart(5, '0')}`, ...over,
}, now);

test('info and closed days', () => {
  assert.deepEqual(restaurant.getRestaurantInfo().closed, ['Monday']);
  assert.throws(() => restaurant.checkTableAvailability(new Store(null), { date: '2026-12-21', party_size: 2 }, NOW), /closed on Mondays/);
});

test('availability lists lunch and dinner seatings, honouring lead time', () => {
  const s = new Store(null);
  const a = restaurant.checkTableAvailability(s, { date: TUE, party_size: 2 }, NOW);
  assert.deepEqual(a.lunch, ['12:00', '12:30', '13:00', '13:30', '14:00']);
  assert.equal(a.dinner.length, 8);
  const late = restaurant.checkTableAvailability(s, { date: TUE, party_size: 2 }, new Date(2026, 11, 15, 11, 30));
  assert.equal(late.lunch[0], '12:30'); // 12:00 is less than 60 min away
});

test('tables are allocated smallest-fit and run out', () => {
  const s = new Store(null);
  const first = book(s);
  assert.match(first.reservation_id, /^TBL-[0-9A-F]{8}$/);
  assert.equal(s.data.reservations[0].tableId, 'T2-1');
  for (let i = 0; i < 10; i++) book(s); // 6 two-seaters, then 4-seaters (max 2 empty seats)
  assert.ok(s.data.reservations.slice(6).every((r) => r.tableId.startsWith('T4-')));
  assert.throws(() => book(s), /no table for 2 at 19:00.*Closest free times:/);
  assert.ok(restaurant.checkTableAvailability(s, { date: SAT, party_size: 2 }, NOW).dinner.includes('21:00'));
});

test('large parties: longer table time, deposit, and only the 8-seater', () => {
  const s = new Store(null);
  const big = book(s, { party_size: 7 });
  assert.equal(big.deposit, 70);
  assert.equal(big.seating_minutes, 120);
  assert.equal(big.table_area, 'private room');
  assert.throws(() => book(s, { party_size: 7, time: '20:30' }), /no table for 7/); // overlaps 19:00–21:00
  assert.equal(book(s, { party_size: 7, time: '21:00' }).status, 'confirmed');
  assert.equal(book(s, { party_size: 5 }).deposit, 0);
  assert.throws(() => book(s, { party_size: 12 }), /up to 8 guests.*private dining/);
});

test('validation: seating times, lead time, past dates, duplicates', () => {
  const s = new Store(null);
  assert.throws(() => book(s, { time: '15:00' }), /not a seating time/);
  assert.throws(() => book(s, { date: TUE, time: '12:00' }, new Date(2026, 11, 15, 11, 30)), /60 minutes' notice/);
  assert.throws(() => book(s, { date: '2026-12-14' }), /in the past/);
  assert.throws(() => book(s, { date: '2026-12-21' }), /closed on Mondays/);
  assert.equal(book(s, { time: '7:30 pm', phone: '9811111111' }).time, '19:30');
  assert.throws(() => book(s, { time: '20:00', phone: '+91 98111 11111' }), /already has reservation/);
});

test('kitchen alerts come from dietary notes, deterministically', () => {
  const s = new Store(null);
  assert.equal(book(s, { dietary_notes: 'Severe peanut allergy' }).kitchen_alert, true);
  assert.equal(book(s, { dietary_notes: 'Gluten-free please' }).kitchen_alert, true);
  assert.equal(book(s, { dietary_notes: 'We love veggie food' }).kitchen_alert, false);
  assert.equal(book(s, {}).kitchen_alert, false);
});

test('cancel: identity check and deposit refund rule', () => {
  const s = new Store(null);
  const r = book(s, { party_size: 6, phone: '9822222222', guest_name: 'Maya Rao' });
  assert.equal(r.deposit, 60);
  assert.throws(() => restaurant.cancelTable(s, { reservation_id: r.reservation_id, phone: '9822222222', last_name: 'Smith' }, NOW), /No reservation/);
  const refunded = restaurant.cancelTable(s, { reservation_id: r.reservation_id, phone: '9822222222', last_name: 'rao' }, NOW);
  assert.equal(refunded.deposit_refund, 60);

  const r2 = book(s, { party_size: 6, phone: '9833333333', guest_name: 'Maya Rao' });
  const kept = restaurant.cancelTable(s, { reservation_id: r2.reservation_id, phone: '9833333333', last_name: 'Rao' }, new Date(2026, 11, 19, 18, 0));
  assert.equal(kept.deposit_refund, 0);
  assert.match(kept.policy_applied, /deposit is kept/);
  assert.equal(restaurant.getMyReservations(s, { phone: '9833333333', last_name: 'Rao' }, NOW).reservations[0].status, 'cancelled');
});
