import test from 'node:test';
import assert from 'node:assert/strict';
import { world, seedOrder, talk, ME } from './helpers.js';
import { createScriptedLlm, call, say } from '../src/agent/fakeLlm.js';
import { FLOWERS_ORDER, lastResult } from './scripted.js';

const ADDRESS = '12 Example Street, Springfield 60601';

async function toPaymentLink(w, s) {
  const first = await w.say(s, 'Roses for my mum, delivered Friday', 'shop');
  assert.equal(first.status, 'reply');
  assert.match(first.reply, /delivery address/);
  const confirm = await w.say(s, ADDRESS);
  assert.equal(confirm.status, 'confirm');
  assert.match(confirm.pendingConfirmation.summary, /The total is \$73\.00, which includes \$8\.00 delivery/); // 6500 + 800, worked out by code
  assert.match(confirm.pendingConfirmation.summary, /Friday, December 18/);
  assert.equal(w.stores.flowers.listFor(ME.customerId).length, 0, 'no order before the yes');
  const linked = await w.say(s, 'yes please');
  const ref = /pay_\d+/.exec(linked.reply)?.[0];
  assert.ok(ref, linked.reply);
  assert.match(linked.reply, /^Here is your secure payment page:\nhttps:\/\/pay\.example\.test\/pay_\d+/);
  assert.equal(w.stores.flowers.listFor(ME.customerId).length, 0, 'no order before payment');
  return ref;
}

test('order: details, quote, one yes, hosted payment, then the order', async () => {
  const w = world();
  const s = w.session();
  const ref = await toPaymentLink(w, s);
  w.stores.flowers.markPaid(ref);
  const done = await w.say(s, 'paid');
  assert.equal(done.status, 'done');
  assert.match(done.reply, /Your order is placed: 1 x Dozen red roses, delivered on Friday, December 18/);
  assert.equal(w.stores.flowers.listFor(ME.customerId).length, 1);
  assert.deepEqual(w.stores.outbox.map((m) => m.templateId), ['order_placed']);
});

test('saying "paid" before paying does not place the order', async () => {
  const w = world();
  const s = w.session();
  const ref = await toPaymentLink(w, s);
  const early = await w.say(s, 'paid');
  assert.match(early.reply, /cannot see your payment yet/);
  assert.equal(w.stores.flowers.listFor(ME.customerId).length, 0);
  w.stores.flowers.markPaid(ref);
  assert.equal((await w.say(s, 'paid now')).status, 'done');
  assert.equal(w.stores.flowers.listFor(ME.customerId).length, 1);
});

test('a no at the confirmation creates no payment link, and a change is worked into a new total', async () => {
  const w = world();
  const s = w.session();
  await w.say(s, 'Roses for my mum, delivered Friday', 'shop');
  await w.say(s, ADDRESS);
  const r = await w.say(s, 'no, make it Saturday afternoon');
  assert.equal(r.status, 'confirm', 'a new quote, and a new question');
  assert.match(r.pendingConfirmation.summary, /Saturday, December 12 \(afternoon\)/);
  assert.equal(w.stores.flowers.markPaid('pay_1'), false, 'no payment was ever created');
});

test('a zip code we do not deliver to is explained and asked about again, in different words', async () => {
  const w = world();
  const s = w.session();
  const [start, area, again, zip] = await talk(w, s, ['tulips for a birthday on Friday', '9 Far Away Road, Nowhere 99999', 'hmm 9 Far Away Road', '60601']);
  assert.match(start.reply, /delivery address/);
  assert.match(area.reply, /zip codes starting 60 or 61, and 99999 is outside that area/);
  assert.match(again.reply, /5-digit zip code/);
  assert.equal(zip.status, 'confirm', 'with a zip we deliver to, it goes on to the total');
  assert.equal(w.stores.flowers.listFor(ME.customerId).length, 0);
});

test('a day we cannot deliver on is explained, and the person is asked for another', async () => {
  const w = world();
  const s = w.session();
  await w.say(s, 'roses on Sunday', 'shop');
  const r = await w.say(s, '12 Example Street, Springfield 60601');
  assert.match(r.reply, /do not deliver on Sundays/);
  assert.match(r.reply, /Which day/);
  const ok = await w.say(s, 'Monday');
  assert.equal(ok.status, 'confirm');
  assert.match(ok.pendingConfirmation.summary, /Monday, December 14/);
});

test('an occasion with no flower named gets a short list to choose from', async () => {
  const w = world();
  const s = w.session();
  const r = await w.say(s, 'I want to send something for a birthday', 'shop');
  assert.match(r.reply, /1\. Dozen red roses, \$65\.00/);
  const pick = await w.say(s, 'the second one');
  assert.match(pick.reply, /What day/);
});

test('an order above the limit is handed to staff and no payment link exists', async () => {
  const quoteArgs = { productId: 'grand_bouquet', quantity: 1, postcode: '60601', address: '12 Example Street', date: '2026-12-16', window: 'morning' };
  const llm = createScriptedLlm({
    classify: FLOWERS_ORDER,
    steps: [call('flowers_quote', quoteArgs), (args) => call('create_payment_link', { quoteId: lastResult(args).quoteId }), say('unreachable')],
  });
  const w = world({ llm });
  const r = await w.say(w.session(), 'Our anniversary needs the grand bouquet', 'shop');
  assert.equal(r.status, 'handoff');
  assert.equal(w.stores.tickets.length, 1);
  assert.match(w.stores.tickets[0].reason, /limit/);
  assert.equal(w.stores.flowers.markPaid('pay_1'), false);
});

test('the model cannot set a price: the quote tool refuses a price field', async () => {
  const llm = createScriptedLlm({
    classify: FLOWERS_ORDER,
    steps: [
      call('flowers_quote', { productId: 'rose_dozen', quantity: 1, postcode: '60601', address: '12 Example Street', date: '2026-12-16', window: 'morning', priceCents: 1 }),
      say('ok'),
    ],
  });
  const w = world({ llm });
  await w.say(w.session(), 'roses please', 'shop');
  assert.equal(w.llm.counts.step, 2);
  assert.match(lastResult(llm.seen[1]).message, /Invalid input/);
});

test('delivery rules are checked in code', () => {
  const w = world();
  const q = (over) => () => w.stores.flowers.quote(ME.customerId, { productId: 'tulip_mix', quantity: 1, postcode: '60601', address: '12 Example Street', date: '2026-12-16', window: 'morning', ...over });
  assert.doesNotThrow(q({}));
  assert.throws(q({ date: '2026-12-13' }), (e) => e.code === 'NO_SUNDAY_DELIVERY');
  assert.throws(q({ date: '2026-12-11' }), (e) => e.code === 'DATE_TOO_SOON');
  assert.throws(q({ date: '2027-03-01' }), (e) => e.code === 'DATE_TOO_FAR');
  assert.throws(q({ postcode: '99999' }), (e) => e.code === 'OUT_OF_AREA');
  assert.throws(q({ address: 'Home' }), (e) => e.code === 'BAD_ADDRESS');
  assert.throws(q({ productId: 'orchid_pot', quantity: 2 }), (e) => e.code === 'OUT_OF_STOCK');
});

test('cancelling an order: allowed before the cut-off, refused after it', async () => {
  const w = world();
  const early = seedOrder(w, ME.customerId, '2026-12-16');
  const late = seedOrder(w, ME.customerId, '2026-12-12');
  assert.throws(() => w.stores.flowers.cancelOrder(late.orderId, ME.customerId), (e) => e.code === 'CUTOFF_PASSED');
  const s = w.session();
  const r = await w.say(s, 'Please cancel my flowers');
  assert.equal(r.status, 'reply', 'two open orders, so it asks which one');
  const r2 = await w.say(s, 'the first one');
  assert.equal(r2.status, 'confirm');
  assert.equal(w.stores.flowers.own(early.orderId, ME.customerId).status, 'placed', 'still placed until the yes');
});

test('an order cannot be placed on a quote that belongs to someone else', () => {
  const w = world();
  const q = w.stores.flowers.quote('cus_demo2', { productId: 'tulip_mix', quantity: 1, postcode: '60601', address: '12 Example Street', date: '2026-12-16', window: 'morning' });
  const pay = w.stores.flowers.createPayment(q);
  w.stores.flowers.markPaid(pay.paymentRef);
  assert.throws(() => w.stores.flowers.placeOrder({ quoteId: q.quoteId, customerId: ME.customerId, paymentRef: pay.paymentRef }), (e) => e.code === 'NOT_FOUND');
});

test('placing the same paid quote twice gives one order', () => {
  const w = world();
  const a = seedOrder(w);
  const b = w.stores.flowers.placeOrder({ quoteId: a.quoteId, customerId: ME.customerId, paymentRef: 'whatever' });
  assert.equal(a.orderId, b.orderId);
  assert.equal(w.stores.flowers.listFor(ME.customerId).length, 1);
});
