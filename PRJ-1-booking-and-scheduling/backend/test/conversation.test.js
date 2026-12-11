import test from 'node:test';
import assert from 'node:assert/strict';
import { world, seedAppointment, talk, ME } from './helpers.js';
import { createLocalLlm } from '../src/agent/localBrain.js';
import { yesNo, topicOf, extract, PRODUCT_WORDS } from '../src/agent/nlu.js';
import { pickMode } from '../src/server.js';
import { makeConfig } from '../src/config.js';
import { createStores } from '../src/data/stores.js';

const calls = (w) => w.audit.all().filter((a) => a.event === 'call').length;

test('a question in the middle of a booking is answered, the booking is kept, and the person is taken back to it', async () => {
  const w = world();
  const s = w.session();
  await w.say(s, 'book me a check-up on Tuesday morning', 'clinic');
  const answer = await w.say(s, 'what are your opening hours?');
  assert.match(answer.reply, /Monday to Friday, 9:00 AM to 5:00 PM/);
  assert.match(answer.reply, /Now, back to where we were/);
  assert.match(answer.reply, /Tuesday, December 15/);
  const picked = await w.say(s, '10am');
  assert.match(picked.pendingConfirmation.summary, /Tuesday, December 15 at 10:00 AM/);
  assert.equal((await w.yes(s)).status, 'done');
});

test('something that is neither a booking nor an order is declined kindly, with no tool run', async () => {
  const w = world();
  const s = w.session();
  const before = calls(w);
  for (const text of ['what is the capital of France?', 'tell me a joke', 'who won the football game last night']) {
    const r = await w.say(s, text);
    assert.equal(r.status, 'declined', text);
    assert.match(r.reply, /appointments/, text);
    assert.match(r.reply, /flowers?/, text);
  }
  assert.equal(calls(w), before, 'nothing was run for an off-topic question');
});

test('a medical question gets no medical advice, only an offer of a visit', async () => {
  const w = world();
  const r = await w.say(w.session(), 'what should I take for my headache?');
  assert.match(r.reply, /not able to give medical advice|cannot give medical advice/);
  assert.match(r.reply, /appointment/);
  assert.equal(calls(w), 0);
});

test('asking for a person hands over to staff and opens one ticket', async () => {
  const w = world();
  const r = await w.say(w.session(), 'can I talk to a real person please');
  assert.equal(r.status, 'handoff');
  assert.equal(w.stores.tickets.length, 1);
});

test('"what do I have booked" lists the person’s own appointments and orders, nothing else', async () => {
  const w = world();
  seedAppointment(w, ME.patientId, '2026-12-16');
  seedAppointment(w, 'pat_demo2', '2026-12-17');
  const r = await w.say(w.session(), 'what do I have booked?');
  assert.match(r.reply, /Wednesday, December 16/);
  assert.doesNotMatch(r.reply, /December 17/);
});

test('greeting twice does not give the same words twice', async () => {
  const w = world();
  const s = w.session();
  const [a, b] = await talk(w, s, ['hi', 'hello again']);
  assert.notEqual(a.reply, b.reply);
});

test('an unclear message is asked about in different words each time, then handed to staff', async () => {
  const w = world();
  const s = w.session();
  const [a, b, c] = await talk(w, s, ['blah', 'hmm', 'ok']);
  assert.equal(a.status, 'reply');
  assert.notEqual(a.reply, b.reply);
  assert.equal(c.status, 'handoff');
});

test('a new request in the middle of another replaces it; nothing was booked by the first', async () => {
  const w = world();
  const s = w.session();
  await w.say(s, 'I need a check-up on Thursday', 'clinic');
  const r = await w.say(s, 'actually, send roses on Friday');
  assert.match(r.reply, /delivery address/);
  assert.equal(w.stores.clinic.listFor(ME.patientId).length, 0);
});

test('typed yes and no are understood in ordinary words, and a no can carry a change', () => {
  for (const t of ['yes', 'Yes please', 'yep', 'sure, go ahead', 'sounds good', 'that works', 'ok book it']) assert.equal(yesNo(t).answer, true, t);
  for (const t of ['no', 'nope', 'no thanks', 'not yet', 'cancel that']) assert.equal(yesNo(t).answer, false, t);
  for (const t of ['yes send me the link', 'yes please, go ahead and book it', 'yeah that is fine, send it']) assert.equal(yesNo(t).answer, true, t);
  for (const t of ['yes but make it Friday', 'yes, 11am instead', 'ok but why does it cost that', 'sure, what about Monday?']) assert.equal(yesNo(t).answer, null, t);
  assert.equal(yesNo('hmm').answer, null);
  assert.equal(yesNo('no, make it Friday').answer, false);
  assert.match(yesNo('no, make it Friday').note, /Friday/);
});

test('questions are sorted into topics from the words, without a model', () => {
  const cases = { 'what are your hours': 'hours', 'do you deliver on Sundays': 'flower_delivery', 'what flowers do you have': 'flower_catalog', 'how do I pay': 'payment', 'hello': 'greeting', 'thanks': 'thanks', 'what is the weather': 'off_topic', 'what do you sell?': 'flower_catalog', 'what do you offer?': 'help' };
  for (const [text, topic] of Object.entries(cases)) assert.equal(topicOf(text).topic, topic, text);
});

test('dates, times and quantities are read from natural wording', () => {
  assert.equal(extract('a dozen roses for Friday at 3pm please').productId, 'rose_dozen');
  assert.equal(extract('two bouquets of tulips').quantity, 2);
  assert.match(extract('Dec 18th morning').dateText, /dec/i);
  assert.equal(extract('around 3:30 pm').time, '15:30');
});

test('every flower the chat can recognise is in the shop catalogue', () => {
  const stores = createStores({ now: () => new Date('2026-12-11T15:00:00Z'), config: makeConfig({}) });
  const names = stores.flowers.info().products.map((p) => p.name);
  for (const p of PRODUCT_WORDS) assert.ok(names.includes(p.name), `${p.name} is not in the shop`);
});

test('with a model the reply is worded by the model from code-given facts; if the model fails, the facts are used as they are', async () => {
  const seen = [];
  const withChat = { ...createLocalLlm(), chat: async (a) => { seen.push(a); return 'We are open weekdays from nine to five.'; } };
  const w = world({ llm: withChat });
  const r = await w.say(w.session(), 'when are you open?');
  assert.equal(r.reply, 'We are open weekdays from nine to five.');
  assert.match(seen[0].reference, /Monday to Friday, 9:00 AM to 5:00 PM/, 'the facts come from the stores, not from the model');
  assert.equal(seen[0].kind, 'answer');

  const broken = { ...createLocalLlm(), chat: async () => { throw new Error('down'); } };
  const w2 = world({ llm: broken });
  const r2 = await w2.say(w2.session(), 'when are you open?');
  assert.match(r2.reply, /Monday to Friday, 9:00 AM to 5:00 PM/);
});

test('with a model, bookings and orders still go only through the gate and the tools', async () => {
  const withChat = { ...createLocalLlm(), chat: async () => 'ok' };
  const w = world({ llm: withChat });
  const s = w.session();
  await w.say(s, 'check-up on Thursday', 'clinic');
  const ask = await w.say(s, 'the first one');
  assert.equal(ask.status, 'confirm');
  assert.equal(w.stores.clinic.listFor(ME.patientId).length, 0);
  assert.equal((await w.yes(s)).status, 'done');
});

test('which engine runs: the real model when there is a key, the built-in engine only as an offline fallback', () => {
  assert.equal(pickMode({}), 'local');
  assert.equal(pickMode({ ANTHROPIC_API_KEY: 'k' }), 'anthropic');
  assert.equal(pickMode({ ANTHROPIC_AUTH_TOKEN: 't' }), 'anthropic');
  assert.equal(pickMode({ LLM_MODE: 'local', ANTHROPIC_API_KEY: 'k' }), 'local');
  assert.equal(pickMode({ LLM_MODE: 'anthropic' }), 'anthropic');
});
