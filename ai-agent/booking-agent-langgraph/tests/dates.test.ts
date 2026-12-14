import { describe, expect, it } from 'vitest';
import { addMinutes, localToUtcIso, nowIn, parseTimeText, resolveDate, safeZone } from '../src/validators/dates.js';
import { harness } from './helpers/harness.js';

const at = (iso: string, tz: string) => nowIn(iso, tz);

describe('resolveDate', () => {
  // Friday 2026-12-11 10:00 UTC
  const now = at('2026-12-11T10:00:00Z', 'UTC');

  it.each([
    ['today', '2026-12-11'],
    ['tomorrow', '2026-12-12'],
    ['day after tomorrow', '2026-12-13'],
    ['in 3 days', '2026-12-14'],
    ['in two weeks', '2026-12-25'],
    ['next friday', '2026-12-18'],
    ['friday', '2026-12-11'],
    ['saturday', '2026-12-12'],
    ['next monday', '2026-12-14'],
    ['2026-12-31', '2026-12-31'],
    ['Dec 24', '2026-12-24'],
    ['24th of December', '2026-12-24'],
    ['January 5', '2027-01-05'],
    ['next week', '2026-12-14'],
  ])('%s -> %s', (text, expected) => {
    expect(resolveDate(text, now)).toEqual({ ok: true, date: expected });
  });

  it('flags past, invalid and unparseable dates', () => {
    expect(resolveDate('yesterday', now)).toMatchObject({ ok: false, reason: 'PAST' });
    expect(resolveDate('last friday', now)).toMatchObject({ ok: false, reason: 'PAST' });
    expect(resolveDate('2020-01-05', now)).toMatchObject({ ok: false, reason: 'PAST' });
    expect(resolveDate('2026-02-30', now)).toMatchObject({ ok: false, reason: 'INVALID' });
    expect(resolveDate('blorp', now)).toMatchObject({ ok: false, reason: 'UNPARSEABLE' });
    expect(resolveDate('2031-01-01', now)).toMatchObject({ ok: false, reason: 'TOO_FAR' });
  });

  it('resolves relative dates in the USER time zone, not UTC', () => {
    // 23:30 UTC on Fri 11 Dec is already Sat 12 Dec 08:30 in Tokyo
    const tokyo = at('2026-12-11T23:30:00Z', 'Asia/Tokyo');
    expect(resolveDate('today', tokyo)).toEqual({ ok: true, date: '2026-12-12' });
    expect(resolveDate('tomorrow', tokyo)).toEqual({ ok: true, date: '2026-12-13' });
    expect(resolveDate('2026-12-11', tokyo)).toMatchObject({ ok: false, reason: 'PAST' });
    // 03:00 UTC on Sat 12 Dec is still Fri 11 Dec 19:00 in Los Angeles
    const la = at('2026-12-12T03:00:00Z', 'America/Los_Angeles');
    expect(resolveDate('today', la)).toEqual({ ok: true, date: '2026-12-11' });
    expect(resolveDate('tomorrow', la)).toEqual({ ok: true, date: '2026-12-12' });
    expect(resolveDate('friday', la)).toEqual({ ok: true, date: '2026-12-11' });
    // the same instant resolves to different local dates
    expect(resolveDate('tomorrow', at('2026-12-12T03:00:00Z', 'UTC'))).toEqual({ ok: true, date: '2026-12-13' });
  });

  it('falls back to UTC for unknown zones', () => {
    expect(safeZone('Mars/Olympus')).toBe('UTC');
    expect(resolveDate('tomorrow', at('2026-12-11T10:00:00Z', 'Mars/Olympus'))).toEqual({ ok: true, date: '2026-12-12' });
  });
});

describe('parseTimeText', () => {
  it.each([
    ['after 4 PM', { after: '16:00' }],
    ['after 4:30pm', { after: '16:30' }],
    ['before 11am', { before: '11:00' }],
    ['at 7:30 PM', { time: '19:30' }],
    ['16:45', { time: '16:45' }],
    ['noon', { time: '12:00' }],
    ['morning', { timePreference: 'MORNING' }],
    ['this evening', { timePreference: 'EVENING' }],
    ['after 12 AM', { after: '00:00' }],
  ])('%s', (text, expected) => {
    expect(parseTimeText(text)).toEqual(expected);
  });
  it('returns null when there is no time', () => {
    expect(parseTimeText('whenever')).toBeNull();
  });
  it('helpers', () => {
    expect(addMinutes('23:30', 60)).toBe('23:59');
    expect(localToUtcIso('2026-12-12', '16:30', 'Asia/Tokyo')).toBe('2026-12-12T07:30:00Z');
  });
});

describe('graph: relative dates use the request time zone', () => {
  it('"tomorrow" for a user in Tokyo late in the UTC day is the Tokyo tomorrow', async () => {
    const h = harness({
      nowIso: '2026-12-11T23:30:00Z',
      tz: 'Asia/Tokyo',
      rules: [{ when: /dentist/i, intent: 'BOOK_CLINIC_APPOINTMENT', entities: { specialty: 'dentist', dateText: 'tomorrow', noTimePreference: true } }],
    });
    const r = await h.say('dentist tomorrow');
    expect(r.ui?.type).toBe('options');
    expect((h.backend.last('searchClinicSlots')!.args as Record<string, unknown>).date).toBe('2026-12-13');
    expect(JSON.stringify(h.fakeLlm!.calls[0]!.ctx)).toContain('Asia/Tokyo');
  });

  it('"today" for a user in Los Angeles is still the previous UTC calendar day', async () => {
    const h = harness({
      nowIso: '2026-12-12T03:00:00Z',
      tz: 'America/Los_Angeles',
      rules: [{ when: /dentist/i, intent: 'CHECK_DOCTOR_AVAILABILITY', entities: { specialty: 'dentist', dateText: 'today' } }],
    });
    h.backend.clinicDates.add('2026-12-11');
    await h.say('dentist today');
    expect((h.backend.last('searchClinicSlots')!.args as Record<string, unknown>).date).toBe('2026-12-11');
  });
});
