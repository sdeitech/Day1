import test from 'node:test';
import assert from 'node:assert/strict';
import { checkCall, checkPlan } from '../src/agent/gate.js';
import { registry } from '../src/tools/registry.js';
import { createTask } from '../src/agent/session.js';
import { world, ME } from './helpers.js';

// Direct tests of the gate: no model, no loop.
function setup(lane = 'clinic', identity = ME, over = {}) {
  const w = world({ config: over });
  const session = w.sessions.create(identity);
  const task = createTask({ lane, action: 'book', details: {} });
  const ctx = { session, task, identity, stores: w.stores, config: w.config, now: w.now, audit: w.audit };
  return { w, session, task, ctx };
}
const gate = (ctx, name, input) => checkCall(ctx, registry.get(name), input);

test('a tool outside the lane is refused even when named exactly', () => {
  const { ctx } = setup('flowers');
  const v = gate(ctx, 'clinic_book_appointment', { holdId: 'hold_1', reasonCode: 'checkup' });
  assert.equal(v.decision, 'deny');
  assert.match(v.reason, /not available in the flowers lane/);
});
test('an unknown tool is refused', () => assert.equal(checkCall(setup().ctx, undefined, {}).decision, 'deny'));
test('an extra key such as a patient id is refused, so identity can only come from the session', () => {
  const { ctx } = setup();
  const v = gate(ctx, 'clinic_find_slots', { reasonCode: 'checkup', dateFrom: '2026-12-16', dateTo: '2026-12-16', patientId: 'pat_demo2' });
  assert.equal(v.decision, 'deny');
  assert.match(v.reason, /Invalid input/);
});
test('invalid input is refused before the tool runs', () => {
  const { ctx } = setup();
  assert.equal(gate(ctx, 'clinic_find_slots', { reasonCode: 'checkup', dateFrom: 'next thursday', dateTo: '2026-12-16' }).decision, 'deny');
});
test('a tool that needs a signed-in patient refuses an anonymous session', () => {
  const { ctx } = setup('clinic', null);
  assert.match(gate(ctx, 'clinic_list_my_appointments', {}).reason, /signed in/);
});
test('a booking asks for a yes, and runs once the yes is on record', () => {
  const { w, ctx, task } = setup();
  const slot = w.stores.clinic.findSlots({ dateFrom: '2026-12-16', dateTo: '2026-12-16' })[0];
  const hold = w.stores.clinic.hold(ME.patientId, slot.slotId);
  const input = { holdId: hold.holdId, reasonCode: 'checkup' };
  const first = gate(ctx, 'clinic_book_appointment', input);
  assert.equal(first.decision, 'ask');
  task.confirmed.add(first.key);
  assert.equal(gate(ctx, 'clinic_book_appointment', input).decision, 'allow');
});
test('a yes for one booking does not cover a different one', () => {
  const { w, ctx, task } = setup();
  const [a, b] = w.stores.clinic.findSlots({ dateFrom: '2026-12-16', dateTo: '2026-12-16' });
  const ha = w.stores.clinic.hold(ME.patientId, a.slotId);
  task.confirmed.add(`book:${ha.holdId}`);
  const hb = w.stores.clinic.hold(ME.patientId, b.slotId); // replaces the first hold
  assert.equal(gate(ctx, 'clinic_book_appointment', { holdId: hb.holdId, reasonCode: 'checkup' }).decision, 'ask');
});
test('the call budget is enforced', () => {
  const { ctx, task } = setup('clinic', ME, { maxToolCallsPerTask: 2 });
  task.usage.calls = 2;
  assert.match(gate(ctx, 'clinic_list_providers', {}).reason, /limit/);
});
test('the time budget is enforced', () => {
  const { w, ctx, task } = setup();
  task.usage.startedAt = w.now().getTime() - w.config.taskTimeBudgetMs - 1;
  assert.match(gate(ctx, 'clinic_list_providers', {}).reason, /time limit/);
});
test('questions are limited per task', () => {
  const { ctx, task } = setup('clinic', ME, { maxQuestionsPerTask: 2 });
  task.usage.questions = 2;
  assert.match(gate(ctx, 'ask_user', { question: 'Which day?' }).reason, /question limit/);
});
test('an order above the spend limit is refused and flagged for staff', () => {
  const { w, ctx } = setup('flowers');
  const q = w.stores.flowers.quote(ME.customerId, { productId: 'grand_bouquet', quantity: 1, postcode: '60601', address: '12 Example Street', date: '2026-12-16', window: 'morning' });
  const v = gate(ctx, 'create_payment_link', { quoteId: q.quoteId });
  assert.equal(v.decision, 'deny');
  assert.equal(v.handoff, true);
});
test("another customer's quote looks the same as one that does not exist", () => {
  const { w, ctx } = setup('flowers');
  const q = w.stores.flowers.quote('cus_demo2', { productId: 'tulip_mix', quantity: 1, postcode: '60601', address: '12 Example Street', date: '2026-12-16', window: 'morning' });
  const theirs = gate(ctx, 'create_payment_link', { quoteId: q.quoteId });
  const none = gate(ctx, 'create_payment_link', { quoteId: 'quote_999' });
  assert.equal(theirs.reason, none.reason);
});
test('the plan check: sign-in, size and shape', () => {
  const { w } = setup();
  const anon = w.sessions.create(null);
  const t = (lane, action) => ({ lane, action, details: {} });
  assert.equal(checkPlan([t('clinic', 'book')], { session: anon, config: w.config }).code, 'SIGN_IN');
  assert.equal(checkPlan([t('clinic', 'order')], { session: w.sessions.create(ME), config: w.config }).code, 'BAD_ACTION');
  assert.equal(checkPlan(Array(4).fill(t('clinic', 'book')), { session: w.sessions.create(ME), config: w.config }).code, 'TOO_MANY');
  assert.equal(checkPlan([t('clinic', 'book'), t('flowers', 'order')], { session: w.sessions.create(ME), config: w.config }).ok, true);
});
