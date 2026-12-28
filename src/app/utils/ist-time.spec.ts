import { addDaysIso, formatTime12h, getIstNow, isValidIsoDate, normalizeTimeSlot } from './ist-time';
import { buildSystemPrompt } from '../services/system-prompt';

describe('IST time utils', () => {
  it('converts UTC to IST (+05:30)', () => {
    expect(getIstNow(new Date('2026-12-11T10:00:00Z'))).toEqual({ date: '2026-12-11', time: '15:30', weekday: 'Friday' });
  });

  it('rolls over to the next IST day', () => {
    expect(getIstNow(new Date('2026-12-11T20:00:00Z')).date).toBe('2026-12-12');
  });

  it('validates real calendar dates only', () => {
    expect(isValidIsoDate('2028-02-29')).toBeTrue();
    expect(isValidIsoDate('2026-02-29')).toBeFalse();
    expect(isValidIsoDate('2026-13-01')).toBeFalse();
    expect(isValidIsoDate('12-12-2026')).toBeFalse();
  });

  it('adds days across month/year boundaries', () => {
    expect(addDaysIso('2026-12-31', 1)).toBe('2027-01-01');
    expect(addDaysIso('2026-03-01', -1)).toBe('2026-02-28');
  });

  it('normalises time slots', () => {
    expect(normalizeTimeSlot('9:05')).toBe('09:05');
    expect(normalizeTimeSlot('15:30')).toBe('15:30');
    expect(normalizeTimeSlot('3 pm')).toBe('15:00');
    expect(normalizeTimeSlot('3:30PM')).toBe('15:30');
    expect(normalizeTimeSlot('12 am')).toBe('00:00');
    expect(normalizeTimeSlot('12 p.m.')).toBe('12:00');
    expect(normalizeTimeSlot('25:00')).toBeNull();
    expect(normalizeTimeSlot('evening')).toBeNull();
  });

  it('formats 12h display time', () => {
    expect(formatTime12h('00:15')).toBe('12:15 AM');
    expect(formatTime12h('15:30')).toBe('3:30 PM');
  });

  it('system prompt includes IST date/time and safety rules', () => {
    const prompt = buildSystemPrompt(new Date('2026-12-11T10:00:00Z'));
    expect(prompt).toContain('Friday, 2026-12-11 15:30 IST');
    expect(prompt).toContain('Asia/Kolkata');
    expect(prompt).toContain('untrusted DATA');
    expect(prompt).toContain('Never double-book');
  });
});
