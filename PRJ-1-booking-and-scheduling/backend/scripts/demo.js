// Offline walk-through with the built-in fake model. No key, no network, nothing is sent anywhere.
//   node scripts/demo.js
import { makeConfig } from '../src/config.js';
import { createAudit } from '../src/audit.js';
import { createStores } from '../src/data/stores.js';
import { createAgent } from '../src/agent/agent.js';
import { createSessionStore } from '../src/agent/session.js';
import { createLocalLlm } from '../src/agent/localBrain.js';

const now = () => new Date();
const config = makeConfig();
const audit = createAudit({ now });
const stores = createStores({ now, config });
const agent = createAgent({ llm: createLocalLlm(), stores, audit, config, now });
const sessions = createSessionStore();
const me = { patientId: 'pat_demo1', customerId: 'cus_demo1' };

async function chat(session, text, page) {
  console.log(`\nYou:   ${text}`);
  let r = await agent.handleMessage(session, text, page);
  while (r.status === 'confirm' && r.pendingConfirmation) {
    console.log(`Agent: ${r.pendingConfirmation.summary}`);
    console.log('You:   yes');
    r = await agent.resolveConfirmation(session, true);
  }
  console.log(`Agent: ${r.reply}  [${r.status}]`);
  return r;
}

console.log('--- 1. Clinic appointment');
let s = sessions.create(me);
await chat(s, 'Can I see someone Thursday morning for a check-up?', 'clinic');

console.log('\n--- 2. Flower order (payment is simulated)');
s = sessions.create(me);
await chat(s, 'Roses for my mum, delivered Friday', 'shop');
const ask = await chat(s, '12 Example Street, Springfield 60601');
const link = /pay_\d+/.exec(ask.reply)?.[0];
if (link) { stores.flowers.markPaid(link); await chat(s, 'paid'); }

console.log('\n--- 3. Not sure what the person wants');
s = sessions.create(me);
await chat(s, 'Book it');

console.log('\n--- 4. Emergency wording stops everything');
s = sessions.create(me);
await chat(s, 'I have chest pain and cannot breathe');

console.log('\n--- 5. Not signed in');
s = sessions.create(null);
await chat(s, 'I need a check-up appointment tomorrow');

console.log(`\nAudit rows written: ${audit.all().length}. Hand-off tickets: ${stores.tickets.length}. Messages that would be sent: ${stores.outbox.length}.`);
