import assert from 'node:assert/strict';
import { test } from 'node:test';
import { BookingAgent, type TurnResult } from '../src/agent/agent.ts';
import { DemoModel } from '../src/agent/demoModel.ts';
import { DEMO_PATIENT } from '../src/clinic/data.ts';
import { AppointmentStore } from '../src/clinic/store.ts';

// Monday 14 Dec 2026, 08:00 in Sydney (UTC+11).
const NOW = new Date('2026-12-13T21:00:00Z');

const setup = () => {
  const store = new AppointmentStore({ now: () => NOW });
  const agent = new BookingAgent({
    store,
    patient: DEMO_PATIENT,
    model: new DemoModel(() => store.today()),
  });
  const session = agent.createSession('demo');
  const say = (text: string): Promise<TurnResult> => agent.sendMessage(session, text);
  return { store, agent, session, say };
};

const reply = (turn: TurnResult): string => turn.replies.join('\n');

test('demo: book a GP end to end, with a confirmation card', async () => {
  const { store, agent, session, say } = setup();

  const offer = await say('Book a GP appointment this week');
  assert.match(reply(offer), /has these times/);
  assert.match(reply(offer), /1\) /);
  assert.equal(offer.confirmation, null);

  const card = await say('2');
  assert.equal(card.confirmation?.action, 'book');
  assert.equal(store.list(DEMO_PATIENT.id).length, 0, 'nothing booked before Confirm');

  const done = await agent.resolveConfirmation(session, true);
  assert.match(reply(done), /You’re booked with/);
  assert.equal(store.list(DEMO_PATIENT.id).length, 1);
});

test('demo: declining the card changes nothing', async () => {
  const { store, agent, session, say } = setup();
  await say('I need a physio next week in the morning');
  const card = await say('first');
  assert.equal(card.confirmation?.action, 'book');
  const done = await agent.resolveConfirmation(session, false);
  assert.match(reply(done), /nothing was changed/);
  assert.equal(store.list(DEMO_PATIENT.id).length, 0);
});

test('demo: list, reschedule and cancel an existing appointment', async () => {
  const { store, agent, session, say } = setup();
  assert.match(reply(await say('What appointments do I have?')), /don’t have any upcoming/);

  await say('book a gp tomorrow');
  await say('1');
  await agent.resolveConfirmation(session, true);
  assert.match(reply(await say('what appointments do I have?')), /You have 1 upcoming appointment/);

  const options = await say('reschedule my appointment');
  assert.match(reply(options), /next open times/);
  const card = await say('2');
  assert.equal(card.confirmation?.action, 'reschedule');
  assert.match(reply(await agent.resolveConfirmation(session, true)), /is now on/);

  const cancelCard = await say('cancel my appointment');
  assert.equal(cancelCard.confirmation?.action, 'cancel');
  assert.match(reply(await agent.resolveConfirmation(session, true)), /has been cancelled/);
  assert.equal(store.list(DEMO_PATIENT.id).length, 0);
});

test('demo: asks what kind of appointment, and can look further ahead', async () => {
  const { say } = setup();
  assert.match(reply(await say('I want to make an appointment')), /Which kind of appointment/);
  assert.match(reply(await say('psychologist')), /Dr Mei Chen/);
  assert.match(reply(await say('next week')), /Dr Mei Chen/);
});

test('demo: picks by time and weekday, and handles emergencies and unknown input', async () => {
  const { say } = setup();
  assert.match(reply(await say('I have chest pain, book a GP')), /call 000/);
  assert.match(reply(await say('tell me a joke')), /demo mode/);

  await say('book a GP this week');
  const retry = await say('hmm');
  assert.match(reply(retry), /Please reply with the number/);
});
