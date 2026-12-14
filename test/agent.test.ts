import assert from 'node:assert/strict';
import { test } from 'node:test';
import type Anthropic from '@anthropic-ai/sdk';
import { BookingAgent, type ModelClient } from '../src/agent/agent.ts';
import { DEMO_PATIENT } from '../src/clinic/data.ts';
import { AppointmentStore, BookingError } from '../src/clinic/store.ts';

type Message = Anthropic.Beta.BetaMessage;
type Params = Parameters<ModelClient['create']>[0];

// Monday 14 Dec 2026, 08:00 in Sydney (UTC+11).
const NOW = new Date('2026-12-13T21:00:00Z');
const newStore = () => new AppointmentStore({ now: () => NOW });

const reply = (stop: Message['stop_reason'], content: unknown[]): Message =>
  ({ role: 'assistant', stop_reason: stop, content }) as unknown as Message;
const say = (text: string): Message => reply('end_turn', [{ type: 'text', text }]);
const call = (id: string, name: string, input: object): Message =>
  reply('tool_use', [{ type: 'tool_use', id, name, input }]);

/** A model that plays back fixed responses and records what it was sent. */
const scripted = (steps: ((params: Params) => Message)[]) => {
  const seen: Params[] = [];
  const model: ModelClient = {
    create: async params => {
      // Snapshot: the agent keeps appending to the same messages array.
      seen.push(structuredClone(params));
      const step = steps[seen.length - 1];
      assert.ok(step, 'model called more often than scripted');
      return step(params);
    },
  };
  return { model, seen };
};

const firstOpenSlot = (store: AppointmentStore, clinicianId: string): string => {
  const day = store.getAvailableSlots(clinicianId, '2026-12-14', '2026-12-20', null).days[0];
  assert.ok(day?.times[0], 'expected at least one open slot');
  return `${day.date}T${day.times[0]}`;
};

const lastToolResult = (params: Params | undefined) => {
  const content = params?.messages.at(-1)?.content;
  assert.ok(Array.isArray(content));
  const result = content.find(block => block.type === 'tool_result');
  assert.ok(result && result.type === 'tool_result');
  return result;
};

test('books only after the patient confirms', async () => {
  const store = newStore();
  const slot = firstOpenSlot(store, 'cl_gp_patel');
  const { model, seen } = scripted([
    () => call('t1', 'search_clinicians', { specialty: 'general_practice', name: null, suburb: null, telehealth_only: false }),
    () => call('t2', 'get_available_slots', { clinician_id: 'cl_gp_patel', from_date: '2026-12-14', to_date: '2026-12-20', part_of_day: null }),
    () => call('t3', 'book_appointment', { clinician_id: 'cl_gp_patel', slot_start: slot, mode: 'in_person', reason: 'Sore throat' }),
    () => say('You are booked.'),
  ]);
  const agent = new BookingAgent({ model, store, patient: DEMO_PATIENT });
  const session = agent.createSession('s1');

  const asked = await agent.sendMessage(session, 'Book me a GP');
  assert.equal(asked.confirmation?.action, 'book');
  assert.match(asked.confirmation?.lines[0]?.value ?? '', /Dr Priya Patel/);
  assert.equal(store.list(DEMO_PATIENT.id).length, 0, 'nothing booked before approval');
  assert.equal(seen.length, 3);

  const done = await agent.resolveConfirmation(session, true);
  assert.deepEqual(done.replies, ['You are booked.']);
  assert.equal(done.confirmation, null);
  const [appointment] = store.list(DEMO_PATIENT.id);
  assert.equal(appointment?.start, slot);
  assert.equal(lastToolResult(seen[3]).is_error, false);
  assert.ok(!store.getAvailableSlots('cl_gp_patel', slot.slice(0, 10), slot.slice(0, 10), null)
    .days[0]?.times.includes(slot.slice(11)), 'slot no longer offered');
});

test('declining leaves the diary unchanged and tells the model', async () => {
  const store = newStore();
  const slot = firstOpenSlot(store, 'cl_physio_walker');
  const { model, seen } = scripted([
    () => call('t1', 'book_appointment', { clinician_id: 'cl_physio_walker', slot_start: slot, mode: 'in_person', reason: 'Knee pain' }),
    () => say('No problem. What would you like to change?'),
  ]);
  const agent = new BookingAgent({ model, store, patient: DEMO_PATIENT });
  const session = agent.createSession('s2');

  await agent.sendMessage(session, 'Book the physio');
  const done = await agent.resolveConfirmation(session, false);

  assert.equal(store.list(DEMO_PATIENT.id).length, 0);
  assert.equal(lastToolResult(seen[1]).is_error, true);
  assert.equal(done.replies.length, 1);
});

test('an unbookable slot goes back to the model without asking the patient', async () => {
  const store = newStore();
  const { model, seen } = scripted([
    // Sunday: Dr Patel does not work.
    () => call('t1', 'book_appointment', { clinician_id: 'cl_gp_patel', slot_start: '2026-12-20T09:00', mode: 'in_person', reason: 'Check-up' }),
    () => say('That time is not available.'),
  ]);
  const agent = new BookingAgent({ model, store, patient: DEMO_PATIENT });
  const turn = await agent.sendMessage(agent.createSession('s3'), 'Sunday 9am');

  assert.equal(turn.confirmation, null);
  assert.equal(lastToolResult(seen[1]).is_error, true);
});

test('typing a new message while a card is open declines it', async () => {
  const store = newStore();
  const slot = firstOpenSlot(store, 'cl_gp_patel');
  const { model, seen } = scripted([
    () => call('t1', 'book_appointment', { clinician_id: 'cl_gp_patel', slot_start: slot, mode: 'in_person', reason: 'Check-up' }),
    () => say('Sure, which day suits you?'),
  ]);
  const agent = new BookingAgent({ model, store, patient: DEMO_PATIENT });
  const session = agent.createSession('s4');

  await agent.sendMessage(session, 'Book a GP');
  await agent.sendMessage(session, 'Actually, a different day');

  assert.equal(session.pending, null);
  assert.equal(store.list(DEMO_PATIENT.id).length, 0);
  const content = seen[1]?.messages.at(-1)?.content;
  assert.ok(Array.isArray(content));
  assert.deepEqual(content.map(block => block.type), ['tool_result', 'text']);
});

test('store rejects double booking, telehealth mismatch and past times', () => {
  const store = newStore();
  const slot = firstOpenSlot(store, 'cl_gp_patel');
  const request = { clinicianId: 'cl_gp_patel', slotStart: slot, mode: 'in_person' as const, reason: 'x' };
  store.book(DEMO_PATIENT.id, request);

  assert.throws(() => store.book('pat_other', request), BookingError);
  assert.throws(
    () => store.book(DEMO_PATIENT.id, { ...request, clinicianId: 'cl_physio_walker', slotStart: firstOpenSlot(store, 'cl_physio_walker'), mode: 'telehealth' }),
    /telehealth/,
  );
  assert.throws(
    () => store.book(DEMO_PATIENT.id, { ...request, slotStart: '2026-12-11T09:00' }),
    BookingError,
  );
});

test('reschedule and cancel only touch the patient’s own upcoming appointments', () => {
  const store = newStore();
  const slot = firstOpenSlot(store, 'cl_gp_patel');
  const booked = store.book(DEMO_PATIENT.id, { clinicianId: 'cl_gp_patel', slotStart: slot, mode: 'telehealth', reason: 'x' });

  assert.throws(() => store.cancel('pat_other', booked.id), BookingError);
  const next = firstOpenSlot(store, 'cl_gp_patel');
  assert.notEqual(next, slot);
  assert.equal(store.reschedule(DEMO_PATIENT.id, booked.id, next).start, next);
  assert.equal(store.cancel(DEMO_PATIENT.id, booked.id).status, 'cancelled');
  assert.throws(() => store.cancel(DEMO_PATIENT.id, booked.id), /already cancelled/);
});
