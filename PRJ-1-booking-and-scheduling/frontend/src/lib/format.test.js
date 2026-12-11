import { describe, expect, it } from 'vitest';
import { addDays, clock, dayLabel, dayLong, dayNumber, dayShort, fromISO, mondayOf, MESSAGE_LABEL, minutesSeconds, money, nextBookableDay, reasonLabel, timeLabel, toISO, weekday } from './format.js';

// 2026-12-11 is a Friday.
describe('dates', () => {
  it('round-trips an ISO date', () => {
    expect(toISO(fromISO('2026-12-11'))).toBe('2026-12-11');
    expect(weekday('2026-12-11')).toBe(5);
  });

  it('adds days across month and year ends', () => {
    expect(addDays('2026-12-30', 3)).toBe('2027-01-02');
    expect(addDays('2026-03-01', -1)).toBe('2026-02-28');
    expect(addDays('2026-12-11', 0)).toBe('2026-12-11');
  });

  it('finds the Monday of a week, Sunday included', () => {
    expect(mondayOf('2026-12-16')).toBe('2026-12-14');
    expect(mondayOf('2026-12-14')).toBe('2026-12-14');
    expect(mondayOf('2026-12-13')).toBe('2026-12-07'); // a Sunday belongs to the week before
  });

  it('finds the first bookable weekday after a day', () => {
    expect(nextBookableDay('2026-12-11')).toBe('2026-12-14'); // Friday, so Monday
    expect(nextBookableDay('2026-12-12')).toBe('2026-12-14'); // Saturday
    expect(nextBookableDay('2026-12-13')).toBe('2026-12-14'); // Sunday
    expect(nextBookableDay('2026-12-14')).toBe('2026-12-15');
  });

  it('writes days for people', () => {
    expect(dayShort('2026-12-14')).toBe('Mon');
    expect(dayNumber('2026-12-14')).toBe(14);
    expect(dayLabel('2026-12-14')).toBe('Mon, Dec 14');
    expect(dayLong('2026-12-14')).toBe('Monday, December 14');
  });
});

describe('times, money and labels', () => {
  it('writes clinic times on a 12-hour clock', () => {
    expect(timeLabel('09:00')).toBe('9:00 AM');
    expect(timeLabel('12:00')).toBe('12:00 PM');
    expect(timeLabel('00:30')).toBe('12:30 AM');
    expect(timeLabel('16:30')).toBe('4:30 PM');
  });

  it('writes money from cents', () => {
    expect(money(7300)).toBe('$73.00');
    expect(money(0)).toBe('$0.00');
    expect(money(805)).toBe('$8.05');
  });

  it('writes a countdown', () => {
    expect(minutesSeconds(299)).toBe('4:59');
    expect(minutesSeconds(0)).toBe('0:00');
    expect(minutesSeconds(65)).toBe('1:05');
  });

  it('names reasons and messages, and falls back to the raw code', () => {
    expect(reasonLabel('checkup')).toBe('Check-up');
    expect(reasonLabel('something_new')).toBe('something_new');
    expect(MESSAGE_LABEL.order_placed).toBe('Order confirmation');
  });

  it('writes a clock time', () => {
    expect(clock('2026-12-11T15:16:00')).toMatch(/3:16|15:16/);
  });
});
