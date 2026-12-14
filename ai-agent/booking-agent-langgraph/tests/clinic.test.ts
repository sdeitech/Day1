import { describe, expect, it } from 'vitest';
import { ToolError } from '../src/services/errors.js';
import type { FakeRule } from '../src/services/fakeLlm.js';
import { harness, PROFILE, TOKEN } from './helpers/harness.js';
import { IDS } from './helpers/fakeBackend.js';

const dentist: FakeRule = { when: /dentist/i, intent: 'BOOK_CLINIC_APPOINTMENT', entities: { specialty: 'dentist' } };
const tomorrow: FakeRule = { when: /^tomorrow$/i, entities: { dateText: 'tomorrow' } };
const after4: FakeRule = { when: /after 4/i, entities: { timeText: 'after 4 PM' } };

describe('clinic booking', () => {
  it('books end to end: dentist -> tomorrow -> after 4 PM -> pick slot -> confirm -> backend reference', async () => {
    const h = harness({ rules: [dentist, tomorrow, after4] });

    let r = await h.say('I need a dentist appointment');
    expect(r.reply).toMatch(/which date/i);
    expect(r.ui).toBeUndefined();
    expect(h.backend.calls).toHaveLength(0);

    r = await h.say('tomorrow');
    expect(r.reply).toMatch(/time of day|specific time/i);
    expect(h.backend.calls).toHaveLength(0);

    r = await h.say('after 4 PM');
    expect(r.ui?.type).toBe('options');
    const search = h.backend.last('searchClinicSlots')!.args as Record<string, unknown>;
    expect(search).toMatchObject({ domain: 'CLINIC', specialty: 'dentist', date: '2026-12-12', after: '16:00' });
    const items = h.options();
    expect(items.map((i) => i.title).join(' ')).toMatch(/4:30 PM/);
    expect(items.every((i) => !('data' in i))).toBe(true);

    r = await h.select(items[0]!.id);
    expect(r.ui?.type).toBe('confirmation');
    expect(h.backend.last('prepareAppointment')!.args).toMatchObject({
      doctorId: IDS.drLee, startUtc: '2026-12-12T16:30:00Z', patientName: 'Dana Demo', contactPhone: PROFILE.phone,
    });
    expect(h.backend.count('executeAction')).toBe(0);

    r = await h.confirm(true);
    expect(r.ui).toMatchObject({ type: 'result', kind: 'APPOINTMENT', reference: 'APT-2001' });
    expect(r.reply).toContain('APT-2001');
    expect((await h.task()).stage).toBe('idle');

    // The model never saw profile data (phone / saved address / name value).
    const seen = JSON.stringify(h.fakeLlm!.calls);
    expect(seen).not.toContain(PROFILE.phone);
    expect(seen).not.toContain('Privacy Lane');
    expect(seen).not.toContain(TOKEN);
  });

  it('asks only for the next missing field and never repeats a question', async () => {
    const h = harness({ rules: [dentist, tomorrow, { when: /any time/i, entities: { noTimePreference: true } }] });
    const q1 = await h.say('book a dentist');
    const q2 = await h.say('tomorrow');
    expect(q1.reply).toMatch(/which date/i);
    expect(q2.reply).not.toMatch(/which date/i);
    expect(q2.reply).toMatch(/time of day|specific time/i);
    expect(q1.reply.match(/\?/g)).toHaveLength(1);
    expect(q2.reply.match(/\?/g)).toHaveLength(1);

    const r3 = await h.say('any time');
    expect(r3.ui?.type).toBe('options');
    expect((h.backend.last('searchClinicSlots')!.args as Record<string, unknown>).after).toBeUndefined();

    // an off-topic message must not re-ask the already answered time-of-day question
    const r4 = await h.say('hmm let me think');
    expect(r4.reply).not.toMatch(/time of day|which date/i);
    expect(r4.reply).toMatch(/choose one/i);
  });

  it('accepts several fields in one message and skips those questions', async () => {
    const h = harness({
      rules: [{ when: /dentist/i, intent: 'BOOK_CLINIC_APPOINTMENT', entities: { specialty: 'dentist', dateText: 'tomorrow', timeText: 'after 4 PM' } }],
    });
    const r = await h.say('dentist tomorrow after 4 PM please');
    expect(r.ui?.type).toBe('options');
    expect(h.backend.count('searchClinicSlots')).toBe(1);
  });

  it('rejects a past date before any tool call', async () => {
    const h = harness({
      rules: [{ when: /dentist/i, intent: 'BOOK_CLINIC_APPOINTMENT', entities: { specialty: 'dentist', dateText: '2020-01-05' } }],
    });
    const r = await h.say('dentist on 2020-01-05');
    expect(r.reply).toMatch(/in the past/i);
    expect(h.backend.calls).toHaveLength(0);
    expect((await h.task()).slots.date).toBeUndefined();
  });

  it('offers the next available date when there are no slots and follows a "yes"', async () => {
    const h = harness({ rules: [dentist, tomorrow, { when: /any time/i, entities: { noTimePreference: true } }] });
    h.backend.clinicDates = new Set(['2026-12-14']);
    await h.say('dentist');
    await h.say('tomorrow');
    const r = await h.say('any time');
    expect(r.reply).toMatch(/no free times/i);
    expect(r.reply).toContain('2026-12-14');
    expect(r.ui).toBeUndefined();

    const r2 = await h.say('yes');
    expect(r2.ui?.type).toBe('options');
    expect((h.backend.last('searchClinicSlots')!.args as Record<string, unknown>).date).toBe('2026-12-14');
  });

  it('handles an unknown doctor/specialty from the backend without inventing one', async () => {
    const h = harness({
      rules: [{ when: /astrolog/i, intent: 'BOOK_CLINIC_APPOINTMENT', entities: { specialty: 'astrologer', dateText: 'tomorrow', noTimePreference: true } }],
    });
    const r = await h.say('book an astrologer tomorrow');
    expect(r.reply).toMatch(/couldn't find a matching doctor/i);
    expect(r.ui?.type).not.toBe('confirmation');
    expect((await h.task()).slots.specialty).toBeUndefined();
  });

  it('applies a user correction: overwrites the slot and invalidates options', async () => {
    const h = harness({
      rules: [dentist, tomorrow, after4, { when: /make it morning/i, entities: { timePreference: 'MORNING' } }],
    });
    await h.say('dentist');
    await h.say('tomorrow');
    await h.say('after 4 PM');
    const firstIds = h.options().map((o) => o.id);
    const r = await h.say('actually make it morning');
    expect(r.ui?.type).toBe('options');
    const second = h.backend.last('searchClinicSlots')!.args as Record<string, unknown>;
    expect(second.timePreference).toBe('MORNING');
    expect(second.after).toBeUndefined();
    expect(h.options().map((o) => o.id)).not.toEqual(firstIds);
    expect(h.options()[0]!.title).toMatch(/9:00 AM/);
  });

  it('rejects a selection id that is not in the current options', async () => {
    const h = harness({ rules: [dentist, tomorrow, after4] });
    await h.say('dentist');
    await h.say('tomorrow');
    await h.say('after 4 PM');
    const r = await h.select('00000000-0000-0000-0000-000000000000|2026-12-12T09:00:00Z');
    expect(r.reply).toMatch(/isn't one of the available options/i);
    expect(h.backend.count('prepareAppointment')).toBe(0);
    expect((await h.task()).slots.slotStartUtc).toBeUndefined();
    // a typed ordinal still works and maps to a real option
    const r2 = await h.say('the second one');
    expect(r2.ui?.type).toBe('confirmation');
  });

  it('reschedules an existing appointment', async () => {
    const h = harness({
      rules: [
        { when: /reschedule/i, intent: 'RESCHEDULE_APPOINTMENT' },
        { when: /next monday/i, entities: { dateText: 'next monday' } },
        { when: /^morning$/i, entities: { timePreference: 'MORNING' } },
      ],
    });
    let r = await h.say('I want to reschedule my appointment');
    expect(r.ui).toMatchObject({ type: 'options', kind: 'APPOINTMENTS' });
    r = await h.select(IDS.appt1);
    expect(r.reply).toMatch(/new date/i);
    r = await h.say('next monday');
    expect(r.reply).toMatch(/time of day|specific time/i);
    r = await h.say('morning');
    expect(h.backend.last('searchClinicSlots')!.args).toMatchObject({ doctorId: IDS.drLee, date: '2026-12-14', timePreference: 'MORNING' });
    r = await h.select(h.options()[0]!.id);
    expect(r.ui?.type).toBe('confirmation');
    expect(h.backend.last('prepareReschedule')!.args).toMatchObject({ appointmentId: IDS.appt1, newStartUtc: '2026-12-14T09:00:00Z' });
    r = await h.confirm(true);
    expect(r.ui).toMatchObject({ type: 'result', kind: 'APPOINTMENT', reference: 'APT-7001' });
  });

  it('cancels an appointment only after confirmation, and reports a rejection without cancelling', async () => {
    const h = harness({ rules: [{ when: /cancel/i, intent: 'CANCEL_APPOINTMENT' }] });
    let r = await h.say('cancel my appointment');
    expect(r.ui).toMatchObject({ type: 'options', kind: 'APPOINTMENTS' });
    r = await h.select(IDS.appt1);
    expect(r.ui?.type).toBe('confirmation');
    r = await h.confirm(false);
    expect(r.reply).toMatch(/haven't changed anything/i);
    expect(h.backend.count('executeAction')).toBe(0);
  });

  it('a slot that was taken between prepare and execute goes back to search and never claims success', async () => {
    const h = harness({ rules: [dentist, tomorrow, after4] });
    await h.say('dentist');
    await h.say('tomorrow');
    await h.say('after 4 PM');
    await h.select(h.options()[0]!.id);
    h.backend.executeFailure = new ToolError({ code: 'CONFLICT', status: 409, message: 'Slot taken' });
    const r = await h.confirm(true);
    expect(r.reply).toMatch(/just taken/i);
    expect(r.reply).not.toMatch(/reference/i);
    expect(r.ui?.type).toBe('options');
  });
});
