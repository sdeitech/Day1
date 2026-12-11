// Agent runtime tests with a scripted fake model — no API key or network needed.
import test from 'node:test';
import assert from 'node:assert/strict';
import { BookingAssistant } from '../src/assistant.js';
import { SessionStore, trimHistory } from '../src/sessions.js';
import { Store } from '../src/store.js';
import { detectEmergency } from '../src/safety.js';

const NOW = () => new Date(2026, 11, 14, 8, 0);

function fakeClient(script) {
  const calls = [];
  return {
    calls,
    model: 'fake',
    async generate(req) {
      calls.push(structuredClone(req));
      const next = script.shift();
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

test('concierge hands off to clinic agent, which calls tools and answers', async () => {
  const { client, assistant } = make([
    [{ functionCall: { name: 'transfer_to_clinic_agent', args: { reason: 'doctor' } } }],
    [{ functionCall: { name: 'find_doctors', args: { specialty: 'teeth' } }, thoughtSignature: 'sig-1' }],
    [{ text: 'Dr. Sofia Mendes is our dentist.' }],
  ]);
  const r = await assistant.chat('t1', 'I need a dentist');
  assert.equal(r.agent, 'Clinic Agent');
  assert.equal(r.reply, 'Dr. Sofia Mendes is our dentist.');
  assert.deepEqual(r.tools, ['find_doctors']);

  // Concierge only sees handoff tools; clinic agent sees its tools + florist handoff.
  assert.deepEqual(client.calls[0].tools.map((t) => t.name), ['transfer_to_clinic_agent', 'transfer_to_florist_agent']);
  assert.ok(client.calls[1].tools.some((t) => t.name === 'book_appointment'));
  assert.match(client.calls[1].systemInstruction, /Clinic Agent/);
  assert.match(client.calls[1].systemInstruction, /Monday, 2026-12-14/);

  // Tool result went back as functionResponse; thought signature preserved.
  const hist = client.calls[2].contents;
  assert.equal(hist[3].parts[0].thoughtSignature, 'sig-1');
  const resp = hist[4].parts[0].functionResponse;
  assert.equal(resp.name, 'find_doctors');
  assert.equal(resp.response.ok, true);
  assert.equal(resp.response.result.doctors[0].doctor_id, 'DOC-DEN1');

  // Next turn starts with the clinic agent directly.
  client.calls.length = 0;
  const script2 = [[{ text: 'Sure!' }]];
  assistant.client.generate = fakeClient(script2).generate;
  const r2 = await assistant.chat('t1', 'thanks');
  assert.equal(r2.agent, 'Clinic Agent');
});

test('booking errors are returned to the model, and customer details are remembered', async () => {
  const { client, assistant } = make([
    [{ functionCall: { name: 'transfer_to_clinic_agent', args: {} } }],
    [{ functionCall: { name: 'book_appointment', args: { doctor_id: 'DOC-GP1', date: '2026-12-13', time: '09:00', patient_name: 'Asha Patel', phone: '5550100001' } } }],
    [{ functionCall: { name: 'book_appointment', args: { doctor_id: 'DOC-GP1', date: '2026-12-14', time: '09:00', patient_name: 'Asha Patel', phone: '5550100001' } } }],
    [{ text: 'Booked!' }],
  ]);
  const r = await assistant.chat('t2', 'yes, confirm');
  assert.equal(r.reply, 'Booked!');
  const first = client.calls[2].contents.at(-1).parts[0].functionResponse.response;
  assert.equal(first.ok, false);
  assert.match(first.error, /in the past/);
  assert.equal(assistant.store.data.appointments.length, 1);
  assert.deepEqual(assistant.sessions.get('t2').context.customer, { name: 'Asha Patel', phone: '5550100001' });
});

test('emergency guardrail answers without calling the model', async () => {
  const { client, assistant } = make([]);
  const r = await assistant.chat('t3', "My dad can't breathe and has chest pain");
  assert.equal(r.blocked, true);
  assert.match(r.reply, /emergency/i);
  assert.equal(client.calls.length, 0);
  assert.equal(detectEmergency('I want to send roses to my wife'), null);
  assert.equal(detectEmergency('I feel suicidal').category, 'self_harm');
});

test('a failed model call rolls history back', async () => {
  const { assistant } = make([[{ functionCall: { name: 'transfer_to_florist_agent', args: {} } }]]);
  await assert.rejects(assistant.chat('t4', 'flowers please'), /script exhausted/);
  assert.equal(assistant.sessions.get('t4').history.length, 0);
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
