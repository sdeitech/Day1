import test from 'node:test';
import assert from 'node:assert/strict';
import { parseDate } from '../src/tools/dates.js';

const opts = { now: new Date('2026-12-11T15:00:00Z'), timeZone: 'America/Chicago' }; // a Friday

test('weekday words give the coming day, with the time of day', () => {
  assert.deepEqual(parseDate('Thursday morning', opts), { dateFrom: '2026-12-17', dateTo: '2026-12-17', timeOfDay: 'morning', weekday: 'thursday' });
});
test("today's own weekday means a week from today", () => assert.equal(parseDate('friday', opts).dateFrom, '2026-12-18'));
test('tomorrow, the day after, and a plain date', () => {
  assert.equal(parseDate('tomorrow', opts).dateFrom, '2026-12-12');
  assert.equal(parseDate('the day after tomorrow', opts).dateFrom, '2026-12-13');
  assert.equal(parseDate('2027-01-05', opts).dateFrom, '2027-01-05');
});
test('next week is Monday to Friday', () => {
  const r = parseDate('next week', opts);
  assert.equal(r.dateFrom, '2026-12-14');
  assert.equal(r.dateTo, '2026-12-18');
});
test('the business time zone decides what today is', () => {
  const lateUtc = { now: new Date('2026-12-12T02:00:00Z'), timeZone: 'America/Chicago' }; // still the 11th in Chicago
  assert.equal(parseDate('tomorrow', lateUtc).dateFrom, '2026-12-12');
});
test('something it cannot read is refused, not guessed', () => {
  assert.throws(() => parseDate('whenever works', opts), (e) => e.code === 'UNPARSEABLE');
  assert.throws(() => parseDate('2026-13-45', opts), (e) => e.code === 'UNPARSEABLE');
});
