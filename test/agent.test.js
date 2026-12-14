// Agent runtime tests with a scripted fake model — no API key or network needed.
import test from 'node:test';
import assert from 'node:assert/strict';
import { BookingAssistant } from '../src/assistant.js';
import { SessionStore, isValidSessionId, trimHistory } from '../src/sessions.js';
import { Store } from '../src/store.js';
import { detectEmergency, redactCardNumbers } from '../src/safety.js';

const NOW = () => new Date(2026, 11, 14, 10, 0); // Monday

function fakeClient(script) {
  const calls = [];
  return {
    calls,
    model: 'fake',
    async generate(req) {
      calls.push(structuredClone({ ...req, deadline: undefined }));
      const next = script.shift();
      if (next instanceof Error) throw next;
      if (!next) throw new Error('script exhausted');
      return { role: 'model', parts: next };
    },
  };
}

const make = (script) => {
  const client = fakeClient(script);
  const assistant = new BookingAssistant({ client, store: new Store(null), sessions: new SessionStore(null), now: NOW });
  return { client, assistant };
};

const BOOK_ARGS = { room_type: 'DLX', check_in: '2026-12-18', check_out: '2026-12-20', guests: 2, guest_name: 'Asha Patel', phone: '7206422061' };

test('front desk hands off to rooms agent, which calls tools and answers', async () => {
  const { client, assistant } = make([
    [{ functionCall: { name: 'transfer_to_rooms_agent', args: { reason: 'room' } } }],
    [{ functionCall: { name: 'search_rooms', args: { check_in: '2026-12-18', check_out: '2026-12-20', guests: 2 } }, thoughtSignature: 'sig-1' }],
    [{ text: 'The Deluxe King is 358.40 USD for 2 nights.' }],
  ]);
  const r = await assistant.chat('t1', 'A room this weekend for 2');
  assert.equal(r.agent, 'Rooms Agent');
  assert.deepEqual(r.tools, ['search_rooms']);

  assert.deepEqual(client.calls[0].tools.map((t) => t.name), ['transfer_to_rooms_agent', 'transfer_to_dining_agent']);
  assert.ok(client.calls[1].tools.some((t) => t.name === 'book_room'));
  assert.ok(client.calls[1].tools.some((t) => t.name === 'transfer_to_dining_agent'));
  assert.match(client.calls[1].systemInstruction, /Monday, 2026-12-14 \(tomorrow is 2026-12-15\)/);

  const hist = client.calls[2].contents;
  assert.equal(hist[3].parts[0].thoughtSignature, 'sig-1');
  const resp = hist[4].parts[0].functionResponse;
  assert.equal(resp.name, 'search_rooms');
  assert.equal(resp.response.result.rooms.find((x) => x.room_type === 'DLX').price.total, 358.4);

  assistant.client.generate = fakeClient([[{ text: 'Anything else?' }]]).generate;
  assert.equal((await assistant.chat('t1', 'thanks')).agent, 'Rooms Agent'); // resumes with the last agent
});

test('rule errors go back to the model; customer details are shared with the other agent', async () => {
  const { client, assistant } = make([
    [{ functionCall: { name: 'transfer_to_rooms_agent', args: {} } }],
    [{ functionCall: { name: 'book_room', args: { ...BOOK_ARGS, guests: 4 } } }],
    [{ functionCall: { name: 'book_room', args: BOOK_ARGS } }],
    [{ text: 'Booked!' }],
  ]);
  await assistant.chat('t2', 'yes, confirm');
  const first = client.calls[2].contents.at(-1).parts[0].functionResponse.response;
  assert.equal(first.ok, false);
  assert.match(first.error, /fits at most 3 guests/);
  assert.equal(assistant.store.data.stays.length, 1);
  assert.deepEqual(assistant.sessions.get('t2').context.customer, { name: 'Asha Patel', phone: '917206422061' });

  // The Dining Agent's lookup tool reuses the known phone + surname.
  assistant.client.generate = fakeClient([
    [{ functionCall: { name: 'transfer_to_dining_agent', args: {} } }],
    [{ functionCall: { name: 'get_my_reservations', args: {} } }],
    [{ text: 'You have no table yet.' }],
  ]).generate;
  const r = await assistant.chat('t2', 'do I have a table booked?');
  assert.equal(r.agent, 'Dining Agent');
  assert.deepEqual(r.tools, ['get_my_reservations']);
});

test('model failure AFTER a booking: no error, deterministic confirmation, no double booking', async () => {
  const { assistant } = make([
    [{ functionCall: { name: 'transfer_to_rooms_agent', args: {} } }],
    [{ functionCall: { name: 'book_room', args: BOOK_ARGS } }],
    new Error('429 rate limited'),
  ]);
  const r = await assistant.chat('t3', 'yes, confirm');
  const id = assistant.store.data.stays[0].id;
  assert.match(r.reply, new RegExp(`Room booked: ${id}`));
  assert.match(r.reply, /Please don't book again/);
  const hist = assistant.sessions.get('t3').history;
  assert.equal(hist.at(-1).role, 'model'); // history stays valid for the next turn
  assert.equal(assistant.store.data.stays.length, 1);
});

test('model failure BEFORE any write: error is raised and the turn is rolled back', async () => {
  const { assistant } = make([[{ functionCall: { name: 'transfer_to_dining_agent', args: {} } }]]);
  await assert.rejects(assistant.chat('t4', 'table please'), /script exhausted/);
  assert.equal(assistant.sessions.get('t4').history.length, 0);
});

test('card numbers are removed before the model sees them', async () => {
  const { client, assistant } = make([[{ text: 'Noted, payment is at the hotel.' }]]);
  const r = await assistant.chat('t5', 'Book it, my card is 4111 1111 1111 1111 exp 12/28');
  const sent = JSON.stringify(client.calls[0].contents);
  assert.ok(!sent.includes('4111'), 'card digits must never reach the AI');
  assert.match(sent, /\[card number removed\]/);
  assert.match(r.reply, /^🔒/);
  assert.equal(r.redacted, true);
  assert.ok(!JSON.stringify(assistant.sessions.get('t5').history).includes('4111'));
});

test('card detection ignores phone numbers and prices', () => {
  assert.equal(redactCardNumbers('call me on +91 72064 22061 or 7206422061').found, 0);
  assert.equal(redactCardNumbers('total 358.40 for 2 nights, booking STY-1A2B3C4D').found, 0);
  assert.equal(redactCardNumbers('5555-5555-5555-4444').found, 1);
  assert.equal(redactCardNumbers('amex 378282246310005').found, 1);
  assert.equal(redactCardNumbers('4111 1111 1111 1112').found, 0); // fails Luhn
});

test('emergency guardrail answers without calling the model', async () => {
  const { client, assistant } = make([]);
  const r = await assistant.chat('t6', 'My husband collapsed in room 204!');
  assert.equal(r.blocked, true);
  assert.match(r.reply, /emergency/i);
  assert.equal(client.calls.length, 0);
  assert.equal(detectEmergency('Can I get a room with a fireplace?'), false);
  assert.equal(detectEmergency("there's a fire in the corridor"), true);
});

test('reset waits for an in-flight turn, so the conversation is really deleted', async () => {
  let release;
  const gate = new Promise((r) => { release = r; });
  const client = { model: 'fake', async generate() { await gate; return { role: 'model', parts: [{ text: 'hi' }] }; } };
  const assistant = new BookingAssistant({ client, store: new Store(null), sessions: new SessionStore(null), now: NOW });
  const turn = assistant.chat('t7', 'hello');
  const reset = assistant.reset('t7');
  release();
  await turn;
  await reset;
  assert.equal(assistant.sessions.get('t7').history.length, 0);
});

test('session ids must be strings (arrays/numbers rejected)', () => {
  assert.equal(isValidSessionId('web-abc_123'), true);
  assert.equal(isValidSessionId(['web-abc']), false);
  assert.equal(isValidSessionId(12345), false);
  assert.equal(isValidSessionId('../etc/passwd'), false);
});

test('trimHistory cuts only at a user text turn', () => {
  const h = [
    { role: 'user', parts: [{ text: 'a' }] }, { role: 'model', parts: [{ functionCall: {} }] },
    { role: 'user', parts: [{ functionResponse: {} }] }, { role: 'model', parts: [{ text: 'b' }] },
    { role: 'user', parts: [{ text: 'c' }] }, { role: 'model', parts: [{ text: 'd' }] },
  ];
  trimHistory(h, 3);
  assert.equal(h[0].parts[0].text, 'c');
});
