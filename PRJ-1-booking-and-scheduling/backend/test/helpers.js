import { makeConfig } from '../src/config.js';
import { createAudit } from '../src/audit.js';
import { createStores } from '../src/data/stores.js';
import { createAgent } from '../src/agent/agent.js';
import { createSessionStore } from '../src/agent/session.js';
import { createLocalLlm } from '../src/agent/localBrain.js';

export const ME = { patientId: 'pat_demo1', customerId: 'cus_demo1' };
export const OTHER = { patientId: 'pat_demo2', customerId: 'cus_demo2' };

// A fixed clock: Friday 11 Dec 2026 in the clinic's time zone. Every date in the tests follows from it.
export function world({ llm = createLocalLlm(), config: over = {} } = {}) {
  let t = new Date('2026-12-11T15:00:00Z');
  const now = () => new Date(t.getTime());
  const config = makeConfig({ timeZone: 'America/Chicago', ...over });
  const audit = createAudit({ now });
  const stores = createStores({ now, config });
  const sessions = createSessionStore();
  const agent = createAgent({ llm, stores, audit, config, now });
  return {
    agent, stores, audit, sessions, config, now, llm,
    advance: (ms) => { t = new Date(t.getTime() + ms); },
    session: (identity = ME) => sessions.create(identity),
    say: (s, text, page) => agent.handleMessage(s, text, page),
    yes: (s) => agent.resolveConfirmation(s, true),
    no: (s) => agent.resolveConfirmation(s, false),
  };
}

// Book an appointment straight through the store, for tests that start from an existing booking.
export function seedAppointment(w, patientId = ME.patientId, date = '2026-12-16') {
  const slot = w.stores.clinic.findSlots({ dateFrom: date, dateTo: date })[0];
  const hold = w.stores.clinic.hold(patientId, slot.slotId);
  return w.stores.clinic.book({ holdId: hold.holdId, patientId, reasonCode: 'checkup' });
}

export function seedOrder(w, customerId = ME.customerId, date = '2026-12-16') {
  const q = w.stores.flowers.quote(customerId, { productId: 'tulip_mix', quantity: 1, postcode: '60601', address: '12 Example Street', date, window: 'morning' });
  const pay = w.stores.flowers.createPayment(q);
  w.stores.flowers.markPaid(pay.paymentRef);
  return w.stores.flowers.placeOrder({ quoteId: q.quoteId, customerId, paymentRef: pay.paymentRef });
}

// Type each message in turn and give back every reply, in order.
export async function talk(w, session, texts, page) {
  const replies = [];
  for (const t of texts) replies.push(await w.say(session, t, page));
  return replies;
}
