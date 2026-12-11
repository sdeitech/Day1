// End-to-end check against the real Gemini API (uses your key and a throwaway data dir).
//   npm run e2e
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { BookingAssistant } from '../src/assistant.js';
import { SessionStore } from '../src/sessions.js';
import { Store } from '../src/store.js';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'booking-e2e-'));
const assistant = new BookingAssistant({
  store: new Store(path.join(dir, 'db.json')),
  sessions: new SessionStore(path.join(dir, 'sessions')),
  log: (m) => console.log(`  [gemini] ${m}`),
});

const script = [
  'Hi, I need a general physician appointment as early as possible.',
  'The first available slot is fine. Patient name Asha Patel, phone 5550100001, reason: fever for 2 days.',
  'Yes, please confirm.',
  'Also, I want to send a birthday bouquet under 40 to my sister.',
  'Pick the first one you suggested, deliver tomorrow in the evening to Riya Patel at 12 Garden Street, Springfield. Card: Happy birthday Riya! Sender is me.',
  'Yes, place the order.',
];

for (const message of script) {
  console.log(`\nYou: ${message}`);
  const r = await assistant.chat('e2e', message, {
    onEvent: (e) => {
      if (e.type === 'handoff') console.log(`  ↪ ${e.from} → ${e.to}`);
      if (e.type === 'tool') console.log(`  ⚙ ${e.name} ${e.ok ? 'ok' : 'rule-check failed'}`);
    },
  });
  console.log(`${r.agent}: ${r.reply}`);
}

const { appointments, flowerOrders } = assistant.store.data;
console.log(`\nModel: ${assistant.model}`);
console.log(`Appointments booked: ${appointments.length} ${appointments.map((a) => a.id).join(', ')}`);
console.log(`Flower orders placed: ${flowerOrders.length} ${flowerOrders.map((o) => o.id).join(', ')}`);
process.exitCode = appointments.length && flowerOrders.length ? 0 : 1;
