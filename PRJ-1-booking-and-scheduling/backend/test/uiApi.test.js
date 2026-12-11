import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, mkdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createApp } from '../src/server.js';
import { world } from './helpers.js';

// The REST API behind the booking screens. Fixed clock: Friday 11 Dec 2026.
let w, server, base, uiDir;
const T1 = { 'x-session-token': 'demo-token-1' };
const T2 = { 'x-session-token': 'demo-token-2' };
const call = async (method, path, { headers = {}, body } = {}) => {
  const res = await fetch(base + path, { method, headers: { 'content-type': 'application/json', ...headers }, body: body && JSON.stringify(body) });
  const text = await res.text();
  let json = null; try { json = JSON.parse(text); } catch { /* html or empty */ }
  return { status: res.status, json, text, headers: res.headers };
};
const slotOn = async (date, headers = T1) => (await call('GET', `/api/clinic/calendar?dateFrom=${date}&dateTo=${date}&providerId=prov_a`, { headers })).json.days[0].slots.find((x) => x.status === 'free');
const quoteBody = (over = {}) => ({ productId: 'tulip_mix', quantity: 1, postcode: '60601', address: '12 Example Street', date: '2026-12-16', window: 'morning', ...over });

before(async () => {
  uiDir = mkdtempSync(join(tmpdir(), 'ui-'));
  mkdirSync(join(uiDir, 'assets'));
  writeFileSync(join(uiDir, 'index.html'), '<!doctype html><title>app</title><div id="root"></div><script type="module" src="/assets/app.js"></script>');
  writeFileSync(join(uiDir, 'assets', 'app.js'), 'export {}');
  w = world();
  const app = createApp({ agent: w.agent, sessions: w.sessions, audit: w.audit, stores: w.stores, config: w.config, now: w.now, uiDir: `${uiDir}/` });
  await new Promise((resolve) => { server = app.listen(0, '127.0.0.1', resolve); });
  base = `http://127.0.0.1:${server.address().port}`;
});
after(() => { server.close(); rmSync(uiDir, { recursive: true, force: true }); });

test('who am I', async () => {
  assert.equal((await call('GET', '/api/me')).json.signedIn, false);
  assert.deepEqual((await call('GET', '/api/me', { headers: T1 })).json, { signedIn: true, patient: true, customer: true });
  assert.equal((await call('GET', '/api/me', { headers: { 'x-session-token': 'nonsense' } })).json.signedIn, false);
});

test('anyone can browse the providers, the schedule, the catalogue and stock', async () => {
  assert.equal((await call('GET', '/api/clinic/providers')).json.providers.length, 2);
  const cal = (await call('GET', '/api/clinic/calendar?dateFrom=2026-12-14&dateTo=2026-12-18')).json.days;
  assert.deepEqual(cal.map((d) => d.date), ['2026-12-14', '2026-12-15', '2026-12-16', '2026-12-17', '2026-12-18']);
  assert.equal(cal[0].slots.length, 32); // 16 half-hours x 2 clinicians
  assert.ok(cal.every((d) => d.slots.every((s) => ['free', 'taken'].includes(s.status))), 'a stranger sees only free or taken');
  assert.equal((await call('GET', '/api/shop/products')).json.products.length, 6);
  assert.equal((await call('GET', '/api/shop/stock?productId=orchid_pot&date=2026-12-16')).json.inStock, 1);
});

test('the schedule starts tomorrow and skips weekends', async () => {
  const days = (await call('GET', '/api/clinic/calendar?dateFrom=2026-12-07&dateTo=2026-12-20')).json.days.map((d) => d.date);
  assert.deepEqual(days.slice(0, 3), ['2026-12-14', '2026-12-15', '2026-12-16']); // 11 Dec is "today"; 12 and 13 are a weekend
  assert.ok(!days.includes('2026-12-19') && !days.includes('2026-12-20'));
});

test('bad queries are refused', async () => {
  assert.equal((await call('GET', '/api/clinic/calendar?dateFrom=soon&dateTo=later')).status, 400);
  assert.equal((await call('GET', '/api/clinic/calendar?dateFrom=2026-12-14&dateTo=2026-12-18&extra=1')).status, 400);
  assert.equal((await call('GET', '/api/shop/stock?productId=nope&date=2026-12-16')).status, 404);
  assert.equal((await call('GET', '/api/shop/stock?productId=tulip_mix&date=2026-12-13')).json.error, 'NO_SUNDAY_DELIVERY');
  assert.equal((await call('GET', '/api/shop/delivery-slots?postcode=99999&date=2026-12-16')).json.error, 'OUT_OF_AREA');
  assert.equal((await call('GET', '/api/nothing')).status, 404);
});

test('signed-out people cannot hold, book, order or list their things', async () => {
  for (const [method, path, body] of [
    ['POST', '/api/clinic/holds', { slotId: 'prov_a_2026-12-16T09:00' }],
    ['POST', '/api/clinic/appointments', { holdId: 'hold_1', reasonCode: 'checkup' }],
    ['GET', '/api/clinic/appointments'],
    ['DELETE', '/api/clinic/appointments/appt_1'],
    ['POST', '/api/shop/quotes', quoteBody()],
    ['POST', '/api/shop/payments', { quoteId: 'quote_1' }],
    ['GET', '/api/shop/orders'],
    ['GET', '/api/inbox'],
  ]) {
    const r = await call(method, path, { body });
    assert.equal(r.status, 401, `${method} ${path}`);
    assert.equal(r.json.error, 'signin');
  }
});

test('book an appointment: hold, book, it shows on the schedule, in my list and in my messages', async () => {
  const slot = await slotOn('2026-12-16');
  const hold = await call('POST', '/api/clinic/holds', { headers: T1, body: { slotId: slot.slotId } });
  assert.equal(hold.status, 201);
  assert.deepEqual(Object.keys(hold.json).sort(), ['date', 'expiresAt', 'holdId', 'provider', 'slotId', 'time']);
  const mid = (await call('GET', '/api/clinic/calendar?dateFrom=2026-12-16&dateTo=2026-12-16&providerId=prov_a', { headers: T1 })).json.days[0].slots.find((s) => s.slotId === slot.slotId);
  assert.equal(mid.status, 'held');
  assert.equal((await call('GET', '/api/clinic/appointments', { headers: T1 })).json.appointments.length, 0, 'a hold is not a booking');

  const booked = await call('POST', '/api/clinic/appointments', { headers: T1, body: { holdId: hold.json.holdId, reasonCode: 'checkup' } });
  assert.equal(booked.status, 201);
  assert.equal(booked.json.confirmationSent, true);
  const mine = (await call('GET', '/api/clinic/appointments', { headers: T1 })).json.appointments;
  assert.equal(mine.length, 1);
  assert.deepEqual(mine[0], { id: booked.json.appointmentId, date: '2026-12-16', time: slot.time, provider: 'Dr. Example', providerId: 'prov_a', reason: 'checkup' });

  const after = (c) => c.json.days[0].slots.find((s) => s.slotId === slot.slotId).status;
  assert.equal(after(await call('GET', '/api/clinic/calendar?dateFrom=2026-12-16&dateTo=2026-12-16&providerId=prov_a', { headers: T1 })), 'mine');
  assert.equal(after(await call('GET', '/api/clinic/calendar?dateFrom=2026-12-16&dateTo=2026-12-16&providerId=prov_a', { headers: T2 })), 'taken', 'the other person sees it as taken, not as theirs');
  assert.deepEqual((await call('GET', '/api/inbox', { headers: T1 })).json.messages.map((m) => m.templateId), ['appointment_booked']);
  assert.deepEqual((await call('GET', '/api/inbox', { headers: T2 })).json.messages, []);
});

test("a taken slot cannot be held by someone else, and an expired hold cannot be booked", async () => {
  const slot = await slotOn('2026-12-17');
  assert.equal((await call('POST', '/api/clinic/holds', { headers: T1, body: { slotId: slot.slotId } })).status, 201);
  const clash = await call('POST', '/api/clinic/holds', { headers: T2, body: { slotId: slot.slotId } });
  assert.equal(clash.status, 409);
  assert.equal(clash.json.error, 'SLOT_TAKEN');
  w.advance(6 * 60_000);
  const late = await call('POST', '/api/clinic/appointments', { headers: T1, body: { holdId: 'hold_1', reasonCode: 'checkup' } });
  assert.ok([404, 409, 410].includes(late.status));
  assert.equal(w.stores.clinic.listFor('pat_demo2').length, 0);
});

test("one person cannot cancel or move another person's appointment", async () => {
  const slot = await slotOn('2026-12-15', T2);
  const hold = (await call('POST', '/api/clinic/holds', { headers: T2, body: { slotId: slot.slotId } })).json;
  const appt = (await call('POST', '/api/clinic/appointments', { headers: T2, body: { holdId: hold.holdId, reasonCode: 'follow_up' } })).json;
  const del = await call('DELETE', `/api/clinic/appointments/${appt.appointmentId}`, { headers: T1 });
  assert.equal(del.status, 404);
  const other = await slotOn('2026-12-15', T1);
  assert.equal((await call('POST', `/api/clinic/appointments/${appt.appointmentId}/reschedule`, { headers: T1, body: { newSlotId: other.slotId } })).status, 404);
  assert.equal(w.stores.clinic.own(appt.appointmentId, 'pat_demo2').status, 'booked');
});

test('move and cancel my own appointment', async () => {
  const [first] = (await call('GET', '/api/clinic/appointments', { headers: T1 })).json.appointments;
  const target = await slotOn('2026-12-18');
  const moved = await call('POST', `/api/clinic/appointments/${first.id}/reschedule`, { headers: T1, body: { newSlotId: target.slotId } });
  assert.equal(moved.status, 200);
  assert.equal(moved.json.date, '2026-12-18');
  const cancelled = await call('DELETE', `/api/clinic/appointments/${first.id}`, { headers: T1 });
  assert.equal(cancelled.json.status, 'cancelled');
  assert.equal((await call('GET', '/api/clinic/appointments', { headers: T1 })).json.appointments.length, 0);
  const sent = (await call('GET', '/api/inbox', { headers: T1 })).json.messages.map((m) => m.templateId);
  assert.ok(sent.includes('appointment_cancelled'));
});

test('extra fields are refused, so nobody can pass a person id or a price', async () => {
  const slot = await slotOn('2026-12-16');
  assert.equal((await call('POST', '/api/clinic/holds', { headers: T1, body: { slotId: slot.slotId, patientId: 'pat_demo2' } })).status, 400);
  assert.equal((await call('POST', '/api/shop/quotes', { headers: T1, body: quoteBody({ totalCents: 1 }) })).status, 400);
});

test('order flowers: quote, pay, place; paying first is required', async () => {
  const quote = await call('POST', '/api/shop/quotes', { headers: T1, body: quoteBody({ productId: 'rose_dozen' }) });
  assert.equal(quote.status, 201);
  assert.equal(quote.json.totalCents, 7300); // 6500 + 800 delivery, worked out by the server
  const pay = await call('POST', '/api/shop/payments', { headers: T1, body: { quoteId: quote.json.quoteId } });
  assert.equal(pay.status, 201);
  assert.match(pay.json.paymentRef, /^pay_\d+$/);
  const early = await call('POST', '/api/shop/orders', { headers: T1, body: { quoteId: quote.json.quoteId, paymentRef: pay.json.paymentRef } });
  assert.equal(early.status, 409);
  assert.equal(early.json.error, 'PAYMENT_PENDING');
  assert.equal((await call('GET', '/api/shop/orders', { headers: T1 })).json.orders.length, 0);

  assert.equal((await call('POST', '/dev/pay', { body: { paymentRef: pay.json.paymentRef } })).status, 200);
  const order = await call('POST', '/api/shop/orders', { headers: T1, body: { quoteId: quote.json.quoteId, paymentRef: pay.json.paymentRef } });
  assert.equal(order.status, 201);
  assert.equal(order.json.confirmationSent, true);
  const orders = (await call('GET', '/api/shop/orders', { headers: T1 })).json.orders;
  assert.deepEqual(orders.map((o) => [o.item, o.totalCents, o.canCancel]), [['Dozen red roses', 7300, true]]);
  assert.equal((await call('GET', '/api/shop/orders', { headers: T2 })).json.orders.length, 0);
});

test('delivery rules are enforced, with a code the screen can act on', async () => {
  const code = async (over) => (await call('POST', '/api/shop/quotes', { headers: T1, body: quoteBody(over) })).json.error;
  assert.equal(await code({ date: '2026-12-13' }), 'NO_SUNDAY_DELIVERY');
  assert.equal(await code({ date: '2026-12-11' }), 'DATE_TOO_SOON');
  assert.equal(await code({ postcode: '99999' }), 'OUT_OF_AREA');
  assert.equal(await code({ address: 'Home' }), 'bad_request'); // too short for the input check
  assert.equal(await code({ address: 'The Old House' }), 'BAD_ADDRESS'); // no street number
  assert.equal(await code({ productId: 'orchid_pot', quantity: 2 }), 'OUT_OF_STOCK');
});

test('an order above the spend limit needs staff, and no payment is created', async () => {
  const quote = (await call('POST', '/api/shop/quotes', { headers: T1, body: quoteBody({ productId: 'grand_bouquet' }) })).json;
  const pay = await call('POST', '/api/shop/payments', { headers: T1, body: { quoteId: quote.quoteId } });
  assert.equal(pay.status, 422);
  assert.equal(pay.json.error, 'needs_staff');
  assert.equal(w.stores.flowers.markPaid('pay_999'), false);
});

test("another customer's quote looks like one that does not exist", async () => {
  const quote = (await call('POST', '/api/shop/quotes', { headers: T2, body: quoteBody() })).json;
  const theirs = await call('POST', '/api/shop/payments', { headers: T1, body: { quoteId: quote.quoteId } });
  const none = await call('POST', '/api/shop/payments', { headers: T1, body: { quoteId: 'quote_9999' } });
  assert.equal(theirs.status, 404);
  assert.deepEqual(theirs.json, none.json);
});

test('cancelling an order is refused after the cut-off', async () => {
  const quote = (await call('POST', '/api/shop/quotes', { headers: T2, body: quoteBody({ date: '2026-12-12' }) })).json;
  const pay = (await call('POST', '/api/shop/payments', { headers: T2, body: { quoteId: quote.quoteId } })).json;
  await call('POST', '/dev/pay', { body: { paymentRef: pay.paymentRef } });
  const order = (await call('POST', '/api/shop/orders', { headers: T2, body: { quoteId: quote.quoteId, paymentRef: pay.paymentRef } })).json;
  const listed = (await call('GET', '/api/shop/orders', { headers: T2 })).json.orders.find((o) => o.id === order.orderId);
  assert.equal(listed.canCancel, false);
  const r = await call('DELETE', `/api/shop/orders/${order.orderId}`, { headers: T2 });
  assert.equal(r.status, 409);
  assert.equal(r.json.error, 'CUTOFF_PASSED');
});

test('what the screens do is audited, with personal text redacted', async () => {
  const rows = w.audit.all().filter((r) => r.source === 'ui');
  assert.ok(rows.some((r) => r.tool === 'clinic_book_appointment' && r.decision === 'allow'));
  assert.ok(rows.some((r) => r.tool === 'create_payment_link' && r.decision === 'deny'));
  assert.doesNotMatch(JSON.stringify(rows), /Example Street/);
});

test('the built app is served in demo mode, with client-side routes falling back to it', async () => {
  const home = await call('GET', '/');
  assert.equal(home.status, 200);
  assert.match(home.headers.get('content-type'), /html/);
  assert.match(home.headers.get('content-security-policy'), /default-src 'self'/);
  const route = await call('GET', '/clinic', { headers: { accept: 'text/html' } });
  assert.match(route.text, /id="root"/);
  assert.equal((await call('GET', '/assets/app.js')).status, 200);
  assert.equal((await call('GET', '/api/missing', { headers: { accept: 'text/html' } })).status, 404, 'api paths never fall back to the page');
});

test('the app and demo routes are not mounted in production; the API still is', async () => {
  const app = createApp({ agent: w.agent, sessions: w.sessions, audit: w.audit, stores: w.stores, config: w.config, now: w.now, uiDir: `${uiDir}/`, allowDevRoutes: false });
  const s = await new Promise((resolve) => { const x = app.listen(0, '127.0.0.1', () => resolve(x)); });
  try {
    const b = `http://127.0.0.1:${s.address().port}`;
    for (const path of ['/', '/clinic', '/dev/info']) assert.equal((await fetch(b + path, { headers: { accept: 'text/html' } })).status, 404, path);
    assert.equal((await fetch(`${b}/api/clinic/providers`)).status, 200);
  } finally { s.close(); }
});
