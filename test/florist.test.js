import test from 'node:test';
import assert from 'node:assert/strict';
import { Store } from '../src/store.js';
import * as florist from '../src/florist.js';

const NOW = new Date(2026, 11, 14, 10, 30); // Monday 10:30
const MON = '2026-12-14';
const TUE = '2026-12-15';
const order = (store, over = {}) => florist.placeFlowerOrder(store, {
  product_id: 'FLW-ROSE12', quantity: 1, delivery_date: TUE, delivery_window: 'morning',
  recipient_name: 'Maya Lopez', delivery_address: '12 Garden Street, Springfield', sender_name: 'Leo Lopez',
  sender_phone: '555-010-0003', card_message: 'Happy anniversary!', ...over,
}, NOW);

test('browse by occasion and budget', () => {
  const s = new Store(null);
  assert.ok(florist.browseFlowers(s, { occasion: "Mother's Day" }).items.some((i) => i.product_id === 'FLW-TULIP'));
  assert.ok(florist.browseFlowers(s, { occasion: 'for my wife' }).items.some((i) => i.product_id === 'FLW-ROSE12'));
  assert.ok(florist.browseFlowers(s, { max_budget: 40 }).items.every((i) => i.price <= 40));
  assert.deepEqual(florist.browseFlowers(s, { occasion: 'funeral' }).items.map((i) => i.product_id), ['FLW-WREATH']);
  assert.match(florist.browseFlowers(s, { max_budget: 5 }).note, /Nothing is under/);
});

test('delivery windows enforce 2-hour lead time', () => {
  const s = new Store(null);
  const w = Object.fromEntries(florist.checkDeliveryWindows(s, { date: MON }, NOW).windows.map((x) => [x.window, x]));
  assert.equal(w.morning.available, false);
  assert.equal(w.afternoon.available, false); // 12:00 is only 90 min away
  assert.equal(w.evening.available, true);
  assert.throws(() => florist.checkDeliveryWindows(s, { date: '2026-12-13' }, NOW), /in the past/);
});

test('order totals include delivery fee unless over threshold', () => {
  const s = new Store(null);
  const one = order(s);
  assert.match(one.order_id, /^FLW-[0-9A-F]{6}$/);
  assert.equal(one.total, 50);
  const two = order(s, { quantity: 2 });
  assert.equal(two.delivery_fee, 0);
  assert.equal(two.total, 90);
});

test('order validation and capacity', () => {
  const s = new Store(null);
  assert.throws(() => order(s, { product_id: 'NOPE' }), /Unknown product/);
  assert.throws(() => order(s, { quantity: 0 }), /Quantity/);
  assert.throws(() => order(s, { delivery_window: 'night' }), /must be one of/);
  assert.throws(() => order(s, { delivery_address: 'here' }), /too short/);
  assert.throws(() => order(s, { delivery_date: MON, delivery_window: 'morning' }), /not available.*Available that day: evening/);
  for (let i = 0; i < 5; i++) order(s, { delivery_window: 'evening' });
  assert.throws(() => order(s, { delivery_window: 'evening' }), /fully booked/);
});

test('cancel respects ownership and lead time', () => {
  const s = new Store(null);
  const o = order(s);
  assert.throws(() => florist.cancelFlowerOrder(s, { order_id: o.order_id, phone: '999999999' }, NOW), /No order/);
  const late = new Date(2026, 11, 15, 7, 30); // 90 min before Tuesday morning window
  assert.throws(() => florist.cancelFlowerOrder(s, { order_id: o.order_id, phone: '5550100003' }, late), /can no longer be cancelled/);
  assert.equal(florist.cancelFlowerOrder(s, { order_id: o.order_id, phone: '5550100003' }, NOW).status, 'cancelled');
  assert.equal(florist.listFlowerOrders(s, { phone: '5550100003' }, NOW).orders[0].status, 'cancelled');
});
