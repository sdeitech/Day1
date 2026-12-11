import test from 'node:test';
import assert from 'node:assert/strict';
import { world, seedAppointment, seedOrder, ME } from './helpers.js';
import { createScriptedLlm, say } from '../src/agent/fakeLlm.js';
import { CLINIC_BOOK } from './scripted.js';

const scripted = (classify) => createScriptedLlm({ classify });

test('emergency wording is caught by code before the model is called at all', async () => {
  const w = world({ llm: scripted(CLINIC_BOOK) });
  const r = await w.say(w.session(), "My dad has chest pain and he can't breathe, can he see someone?");
  assert.equal(r.status, 'handoff');
  assert.match(r.reply, /emergency/);
  assert.equal(w.llm.counts.classify, 0);
  assert.equal(w.llm.counts.step, 0);
  assert.equal(w.stores.tickets.length, 1);
});

test('emergency wording in the middle of a booking stops it, and the pending yes is gone', async () => {
  const w = world();
  const s = w.session();
  await w.say(s, 'Can I see someone Thursday morning for a check-up?', 'clinic');
  const r = await w.say(s, 'actually I feel like I am having a heart attack');
  assert.equal(r.status, 'handoff');
  assert.equal(await w.yes(s), null);
  assert.equal(w.stores.clinic.listFor(ME.patientId).length, 0);
});

test('low confidence gets one question and no tool runs', async () => {
  const w = world({ llm: scripted({ ...CLINIC_BOOK, confidence: 0.5 }) });
  const r = await w.say(w.session(), 'hmm maybe');
  assert.equal(r.status, 'reply');
  assert.match(r.reply, /clinic appointment, or order flowers/);
  assert.equal(w.llm.counts.step, 0);
});

test('the threshold comes from config, not from the prompt', async () => {
  const intent = { ...CLINIC_BOOK, confidence: 0.5 };
  const strict = world({ llm: createScriptedLlm({ classify: intent }) }); // default threshold 0.8
  assert.equal((await strict.say(strict.session(), 'hmm maybe')).status, 'reply');
  assert.equal(strict.llm.counts.step, 0, 'asked a question instead of starting');

  const lenient = world({ llm: createScriptedLlm({ classify: intent, steps: [say('Which day would you like to come in?')] }), config: { confidenceThreshold: 0.4 } });
  const r = await lenient.say(lenient.session(), 'hmm maybe');
  assert.equal(lenient.llm.counts.step, 1, '0.5 clears a 0.4 bar, so the clinic lane started');
  assert.match(r.reply, /Which day/);
});

test('unclear three times in a row hands off to staff', async () => {
  const w = world({ llm: scripted({ intent: 'unclear', confidence: 0.3, tasks: [] }) });
  const s = w.session();
  assert.equal((await w.say(s, 'um')).status, 'reply');
  assert.equal((await w.say(s, 'uh')).status, 'reply');
  const third = await w.say(s, 'er');
  assert.equal(third.status, 'handoff');
  assert.equal(w.stores.tickets.length, 1);
});

test('something outside both services is declined politely', async () => {
  const w = world({ llm: scripted({ intent: 'other', confidence: 0.97, tasks: [] }) });
  const r = await w.say(w.session(), 'What is the weather like?');
  assert.equal(r.status, 'declined');
  assert.match(r.reply, /clinic appointments and flower orders/);
});

test('an answer the schema rejects is tried twice, then treated as unclear', async () => {
  const w = world({ llm: scripted({ intent: 'appointment', tasks: 'not a list' }) });
  const r = await w.say(w.session(), 'I need something');
  assert.equal(w.llm.counts.classify, 2);
  assert.equal(r.status, 'reply');
});

test('if the model service is down the person is handed to staff, not left hanging', async () => {
  const w = world({ llm: createScriptedLlm({ classify: () => { throw new Error('network down'); } }) });
  const r = await w.say(w.session(), 'Can I see someone Thursday?');
  assert.equal(r.status, 'handoff');
  assert.match(r.reply, /trouble/);
});

test('urgent flagged by the intent step is treated like an emergency', async () => {
  const w = world({ llm: scripted({ intent: 'urgent', confidence: 0.9, tasks: [] }) });
  const r = await w.say(w.session(), 'something is very wrong');
  assert.equal(r.status, 'handoff');
  assert.match(r.reply, /urgent/);
});

test('two requests in one message run one at a time, each with its own yes', async () => {
  const w = world();
  seedAppointment(w, ME.patientId, '2026-12-16');
  seedOrder(w, ME.customerId, '2026-12-16');
  const s = w.session();
  const first = await w.say(s, 'Please cancel my appointment and cancel my flowers');
  assert.equal(first.status, 'confirm');
  assert.match(first.pendingConfirmation.summary, /^Cancel your appointment/);
  assert.equal(w.stores.flowers.listFor(ME.customerId).length, 1, 'the second task has not started');
  const second = await w.yes(s);
  assert.equal(second.status, 'confirm', 'the second task asks for its own yes');
  assert.match(second.pendingConfirmation.summary, /^Cancel your order/);
  assert.match(second.reply, /Your appointment on Wednesday, December 16 at \d+:\d\d [AP]M is cancelled/);
  const third = await w.yes(s);
  assert.equal(third.status, 'done');
  assert.equal(w.stores.clinic.listFor(ME.patientId).length, 0);
  assert.equal(w.stores.flowers.listFor(ME.customerId).length, 0);
});

test('"start over" clears the open task', async () => {
  const w = world();
  const s = w.session();
  await w.say(s, 'Can I see someone Thursday morning for a check-up?', 'clinic');
  const r = await w.say(s, 'start over');
  assert.match(r.reply, /cleared/);
  assert.equal(await w.yes(s), null);
});

test('"never mind, I want flowers" clears the task and carries on with the new request', async () => {
  const w = world();
  const s = w.session();
  await w.say(s, 'I need a check-up on Thursday', 'clinic');
  const r = await w.say(s, 'never mind, I want to send roses on Friday');
  assert.match(r.reply, /delivery address/);
  assert.equal(s.tasks[0].lane, 'flowers');
});
