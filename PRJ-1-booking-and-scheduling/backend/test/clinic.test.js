import test from 'node:test';
import assert from 'node:assert/strict';
import { world, seedAppointment, talk, ME, OTHER } from './helpers.js';

const BOOK = 'I need a check-up on Thursday morning';

// The conversation up to the confirmation: ask, get the list, choose in words.
async function toConfirm(w, s) {
  const list = await w.say(s, BOOK, 'clinic');
  assert.equal(list.status, 'reply');
  assert.match(list.reply, /Thursday, December 17/);
  assert.match(list.reply, /1\. 9:00 AM with Dr\. Sample/);
  const ask = await w.say(s, 'the second one');
  assert.equal(ask.status, 'confirm');
  return ask;
}

test('booking waits for a yes: nothing is booked until the patient says it', async () => {
  const w = world();
  const s = w.session();
  const r = await toConfirm(w, s);
  assert.match(r.pendingConfirmation.summary, /^Book a check-up with Dr\. Example on Thursday, December 17 at 9:30 AM\?/);
  assert.match(r.reply, /Reply .yes. to go ahead/);
  assert.equal(w.stores.clinic.listFor(ME.patientId).length, 0, 'no booking before the yes');
  assert.equal(w.stores.outbox.length, 0);

  const done = await w.yes(s);
  assert.equal(done.status, 'done');
  assert.match(done.reply, /You are booked for a check-up with Dr\. Example on Thursday, December 17 at 9:30 AM/);
  assert.equal(w.stores.clinic.listFor(ME.patientId).length, 1);
  assert.deepEqual(w.stores.outbox.map((m) => m.templateId), ['appointment_booked']);
});

test('the person is asked for what is missing, one thing at a time, and the answers are remembered', async () => {
  const w = world();
  const s = w.session();
  const [hi, need, reason, day, pick, yes] = await talk(w, s, ['hi', 'I need an appointment', 'I have a sore throat', 'Monday', 'the first one', 'yes please']);
  assert.match(hi.reply, /clinic appointment/);
  assert.match(need.reply, /What is the visit for/);
  assert.match(reason.reply, /Which day/);
  assert.match(day.reply, /Monday, December 14/);
  assert.match(pick.pendingConfirmation.summary, /^Book a new concern with Dr\. Example on Monday, December 14 at 9:00 AM\?/);
  assert.equal(yes.status, 'done');
});

test('a no books nothing and sends nothing, and the person is offered the list again', async () => {
  const w = world();
  const s = w.session();
  await toConfirm(w, s);
  const r = await w.no(s);
  assert.equal(r.status, 'reply');
  assert.match(r.reply, /not booked anything/);
  assert.match(r.reply, /1\. 9:00 AM/);
  assert.equal(w.stores.clinic.listFor(ME.patientId).length, 0);
  assert.equal(w.stores.outbox.length, 0);
});

test('typing yes works; a change of mind at the question searches again instead of repeating it', async () => {
  const w = world();
  const s = w.session();
  await toConfirm(w, s);
  const changed = await w.say(s, 'what about Friday?');
  assert.equal(changed.status, 'reply');
  assert.match(changed.reply, /Friday, December 18/);
  assert.equal(w.stores.clinic.listFor(ME.patientId).length, 0);
  const again = await w.say(s, 'the first one');
  assert.equal(again.status, 'confirm');
  assert.equal((await w.say(s, 'Yes')).status, 'done');
  assert.equal(w.stores.clinic.listFor(ME.patientId).length, 1);
});

test('a reply that is neither yes nor no gets a nudge, and a different one the second time', async () => {
  const w = world();
  const s = w.session();
  await toConfirm(w, s);
  const a = await w.say(s, 'hmm');
  const b = await w.say(s, 'hmm');
  assert.equal(a.status, 'confirm');
  assert.match(a.reply, /I need a yes or no/);
  assert.notEqual(a.reply, b.reply);
  assert.equal(w.stores.clinic.listFor(ME.patientId).length, 0);
});

test('an anonymous visitor is asked to sign in, and nothing runs', async () => {
  const w = world();
  const s = w.session(null);
  const r = await w.say(s, BOOK, 'clinic');
  assert.equal(r.status, 'signin');
  assert.match(r.reply, /menu at the top right/);
  assert.equal(w.audit.all().filter((x) => x.event === 'call').length, 0);
});

test('a hold that ran out is held again, and the patient is asked once more before anything is booked', async () => {
  const w = world();
  const s = w.session();
  await toConfirm(w, s);
  w.advance((w.config.holdMinutes + 1) * 60_000);
  const r = await w.yes(s);
  assert.equal(r.status, 'confirm', 'a fresh hold needs a fresh yes');
  assert.equal(w.stores.clinic.listFor(ME.patientId).length, 0);
  const done = await w.say(s, 'yes');
  assert.equal(done.status, 'done');
  assert.equal(w.stores.clinic.listFor(ME.patientId).length, 1);
});

test('a slow yes is not cut off by the time budget', async () => {
  const w = world();
  const s = w.session();
  await toConfirm(w, s);
  w.advance(4 * 60_000); // well past the 60 second working budget, still inside the 5 minute hold
  const r = await w.yes(s);
  assert.equal(r.status, 'done');
  assert.equal(w.stores.clinic.listFor(ME.patientId).length, 1);
});

test('a time typed in words picks a slot from the list, or searches for it', async () => {
  const w = world();
  const s = w.session();
  await w.say(s, 'check-up on Wednesday', 'clinic');
  const picked = await w.say(s, '10am');
  assert.equal(picked.status, 'confirm');
  assert.match(picked.pendingConfirmation.summary, /Wednesday, December 16 at 10:00 AM\?/);
  const w2 = world();
  const s2 = w2.session();
  await w2.say(s2, 'check-up on Wednesday', 'clinic');
  const searched = await w2.say(s2, '3:30 pm please');
  assert.match(searched.reply, /closest to 3:30 PM/);
  assert.match(searched.reply, /1\. 3:30 PM/);
});

test('a weekend is answered honestly, not with an empty list', async () => {
  const w = world();
  const s = w.session();
  const r = await w.say(s, 'I need a check-up on Saturday', 'clinic');
  assert.match(r.reply, /closed on Saturdays/);
  const again = await w.say(s, 'Monday');
  assert.match(again.reply, /Monday, December 14/);
});

test('booking the same hold twice gives back the same appointment', () => {
  const w = world();
  const slot = w.stores.clinic.findSlots({ dateFrom: '2026-12-16', dateTo: '2026-12-16' })[0];
  const hold = w.stores.clinic.hold(ME.patientId, slot.slotId);
  const a = w.stores.clinic.book({ holdId: hold.holdId, patientId: ME.patientId, reasonCode: 'checkup' });
  const b = w.stores.clinic.book({ holdId: hold.holdId, patientId: ME.patientId, reasonCode: 'checkup' });
  assert.equal(a.id, b.id);
  assert.equal(w.stores.clinic.listFor(ME.patientId).length, 1);
});

test('a slot held by one patient cannot be held by another', () => {
  const w = world();
  const slot = w.stores.clinic.findSlots({ dateFrom: '2026-12-16', dateTo: '2026-12-16' })[0];
  w.stores.clinic.hold(ME.patientId, slot.slotId);
  assert.throws(() => w.stores.clinic.hold(OTHER.patientId, slot.slotId), (e) => e.code === 'SLOT_TAKEN');
  w.advance(6 * 60_000); // the hold runs out on its own
  assert.doesNotThrow(() => w.stores.clinic.hold(OTHER.patientId, slot.slotId));
});

test('cancelling needs a yes, then cancels and sends a confirmation', async () => {
  const w = world();
  seedAppointment(w);
  const s = w.session();
  const r = await w.say(s, 'Please cancel my appointment');
  assert.equal(r.status, 'confirm');
  assert.match(r.pendingConfirmation.summary, /^Cancel your appointment on Wednesday, December 16 at \d+:\d\d [AP]M\?/);
  assert.equal(w.stores.clinic.listFor(ME.patientId).length, 1, 'still booked until the yes');
  assert.equal((await w.yes(s)).status, 'done');
  assert.equal(w.stores.clinic.listFor(ME.patientId).length, 0);
  assert.deepEqual(w.stores.outbox.map((m) => m.templateId), ['appointment_cancelled']);
});

test("another patient cannot see or cancel someone else's appointment", async () => {
  const w = world();
  const appt = seedAppointment(w, ME.patientId);
  const r = await w.say(w.session(OTHER), 'Please cancel my appointment');
  assert.match(r.reply, /no upcoming appointments/);
  assert.equal(w.stores.clinic.own(appt.id, ME.patientId).status, 'booked');
  assert.throws(() => w.stores.clinic.cancel(appt.id, OTHER.patientId), (e) => e.code === 'NOT_FOUND');
});

test('moving an appointment: the day, the choice, then a yes, and only then it moves', async () => {
  const w = world();
  const appt = seedAppointment(w, ME.patientId, '2026-12-16');
  const s = w.session();
  const list = await w.say(s, 'Please move my appointment to Thursday morning');
  assert.equal(list.status, 'reply');
  assert.match(list.reply, /Thursday, December 17/);
  const r = await w.say(s, 'the first one');
  assert.equal(r.status, 'confirm');
  assert.match(r.pendingConfirmation.summary, /^Move your appointment from Wednesday, December 16 at \d+:\d\d [AP]M to Thursday, December 17 at 9:00 AM\?/);
  assert.equal(w.stores.clinic.own(appt.id, ME.patientId).date, '2026-12-16');
  assert.equal((await w.yes(s)).status, 'done');
  assert.equal(w.stores.clinic.own(appt.id, ME.patientId).date, '2026-12-17');
});

test('with two appointments the person says which one, in words', async () => {
  const w = world();
  seedAppointment(w, ME.patientId, '2026-12-16');
  const keep = seedAppointment(w, ME.patientId, '2026-12-21');
  const s = w.session();
  const which = await w.say(s, 'cancel my appointment');
  assert.match(which.reply, /1\. Wednesday, December 16/);
  assert.match(which.reply, /2\. Monday, December 21/);
  const vague = await w.say(s, 'yes');
  assert.match(vague.reply, /Which one/, 'a yes is not a choice, so it asks again');
  assert.notEqual(vague.reply, which.reply, 'and not in the same words');
  const ask = await w.say(s, 'the Wednesday one');
  assert.match(ask.pendingConfirmation.summary, /Wednesday, December 16/);
  await w.yes(s);
  assert.equal(w.stores.clinic.own(keep.id, ME.patientId).status, 'booked', 'the other one is untouched');
  assert.equal(w.stores.clinic.listFor(ME.patientId).length, 1);
});

test('a bare "book it" on the clinic page is read as an appointment request; elsewhere it is not guessed', async () => {
  const w = world();
  const r = await w.say(w.session(), 'Book it', 'clinic');
  assert.equal(r.status, 'reply');
  assert.match(r.reply, /What is the visit for/);
  const w2 = world();
  const unknown = await w2.say(w2.session(), 'Book it', 'other');
  assert.match(unknown.reply, /clinic appointment, or order flowers/);
});

test('a clinician is only offered for the visit types listed for them, in the search and at booking', async () => {
  const w = world();
  const s = w.session();
  const list = await w.say(s, 'I need a medication review on Monday', 'clinic');
  assert.doesNotMatch(list.reply, /Dr\. Sample/, 'Dr. Sample does not do medication reviews');
  assert.match(list.reply, /Dr\. Example/);
  // and the store refuses it even if a slot is asked for directly
  const slot = w.stores.clinic.findSlots({ dateFrom: '2026-12-14', dateTo: '2026-12-14' }).find((x) => x.providerId === 'prov_b');
  const hold = w.stores.clinic.hold(ME.patientId, slot.slotId);
  assert.throws(() => w.stores.clinic.book({ holdId: hold.holdId, patientId: ME.patientId, reasonCode: 'medication_review' }), /does not see patients for that kind of visit/);
  assert.equal(w.stores.clinic.listFor(ME.patientId).length, 0);
});

test('moving an appointment cannot land on a clinician who does not see that visit type', async () => {
  const w = world();
  const a = seedAppointmentOfType(w, 'prov_a', 'medication_review');
  const other = w.stores.clinic.findSlots({ dateFrom: '2026-12-17', dateTo: '2026-12-17', providerId: 'prov_b' })[0];
  assert.throws(() => w.stores.clinic.reschedule(a.id, ME.patientId, other.slotId), /does not see patients for that kind of visit/);
});

function seedAppointmentOfType(w, providerId, reasonCode) {
  const slot = w.stores.clinic.findSlots({ dateFrom: '2026-12-16', dateTo: '2026-12-16', providerId })[0];
  const hold = w.stores.clinic.hold(ME.patientId, slot.slotId);
  return w.stores.clinic.book({ holdId: hold.holdId, patientId: ME.patientId, reasonCode });
}
