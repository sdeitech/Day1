// End-to-end check against the real Gemini API (uses your key and a throwaway data dir).
//   npm run e2e
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { BookingAssistant } from '../src/assistant.js';
import { addDays, nowParts, weekday } from '../src/common.js';
import { SessionStore } from '../src/sessions.js';
import { Store } from '../src/store.js';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hotel-e2e-'));
const assistant = new BookingAssistant({
  store: new Store(path.join(dir, 'db.json')),
  sessions: new SessionStore(path.join(dir, 'sessions')),
  log: (m) => console.log(`  [gemini] ${m}`),
});

// Next Friday at least 3 days away (restaurant is closed Mondays).
let friday = addDays(nowParts().date, 3);
while (weekday(friday) !== 5) friday = addDays(friday, 1);

const script = [
  `Hi! I need a room for 2 adults, checking in ${friday} for 2 nights.`,
  'The Deluxe King please. Name Asha Patel, phone 7206422061, we arrive late around 9pm.',
  'Yes, confirm it.',
  `Can you also book dinner for 2 on ${friday} at 19:30? I'm allergic to peanuts.`,
  'Yes, please reserve it.',
];

for (const message of script) {
  console.log(`\nYou: ${message}`);
  const r = await assistant.chat('e2e', message, {
    onEvent: (e) => {
      if (e.type === 'handoff') console.log(`  ↪ ${e.from} → ${e.to}`);
      if (e.type === 'tool') console.log(`  ⚙ ${e.name} ${e.ok ? 'ok' : `rule-check failed: ${e.response.error}`}`);
    },
  });
  console.log(`${r.agent}: ${r.reply}`);
}

const { stays, reservations } = assistant.store.data;
console.log(`\nModel: ${assistant.model}`);
console.log(`Rooms booked: ${stays.length} ${stays.map((s) => `${s.id} (${s.roomType}, total ${s.total})`).join(', ')}`);
console.log(`Tables reserved: ${reservations.length} ${reservations.map((r) => `${r.id} (kitchen alert: ${r.kitchenAlert})`).join(', ')}`);
fs.rmSync(dir, { recursive: true, force: true });
process.exitCode = stays.length && reservations.length ? 0 : 1;
