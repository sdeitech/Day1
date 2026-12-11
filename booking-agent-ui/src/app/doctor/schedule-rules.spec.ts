import { WorkingHours } from '../core/models';
import {
  MAX_NOTE_LENGTH,
  WEEKDAYS,
  defaultTemplate,
  generateSlots,
  groupByDay,
  inclusiveDays,
  toRequestHours,
  todayIso,
  validateRanges,
  validateTimeOff
} from './schedule-rules';

describe('schedule-rules', () => {
  describe('validateRanges', () => {
    it('accepts no ranges (not taking appointments) and a normal day', () => {
      expect(validateRanges([], 30)).toEqual([]);
      expect(validateRanges([{ start: '09:00', end: '12:00' }, { start: '14:00', end: '17:00' }], 30)).toEqual([]);
    });

    it('rejects an end that is not after the start', () => {
      expect(validateRanges([{ start: '10:00', end: '10:00' }], 30)[0]).toContain('end must be after the start');
      expect(validateRanges([{ start: '11:00', end: '09:00' }], 30)[0]).toContain('end must be after the start');
    });

    it('rejects a range shorter than one appointment', () => {
      expect(validateRanges([{ start: '09:00', end: '09:20' }], 30)[0]).toContain('at least 30 minutes');
      expect(validateRanges([{ start: '09:00', end: '09:30' }], 30)).toEqual([]);
    });

    it('rejects missing or malformed times', () => {
      expect(validateRanges([{ start: '', end: '10:00' }], 30)[0]).toContain('both a start and an end');
      expect(validateRanges([{ start: '9am', end: '10:00' }], 30)[0]).toContain('both a start and an end');
      expect(validateRanges([{ start: '24:00', end: '25:00' }], 30)[0]).toContain('both a start and an end');
    });

    it('rejects times that are not on 5-minute steps', () => {
      expect(validateRanges([{ start: '09:03', end: '10:00' }], 30)[0]).toContain('5-minute steps');
    });

    it('rejects overlapping ranges regardless of order, but allows touching ones', () => {
      expect(validateRanges([{ start: '10:00', end: '12:00' }, { start: '09:00', end: '10:30' }], 30)).toContain('Ranges overlap each other.');
      expect(validateRanges([{ start: '09:00', end: '10:00' }, { start: '10:00', end: '11:00' }], 30)).toEqual([]);
    });

    it('rejects more than four ranges in a day', () => {
      const five = ['08:00', '10:00', '12:00', '14:00', '16:00'].map(s => ({ start: s, end: s.replace(/^(\d\d)/, h => String(Number(h) + 1).padStart(2, '0')) }));
      expect(validateRanges(five, 30)).toContain('At most 4 time ranges per day.');
    });
  });

  describe('generateSlots', () => {
    it('produces start times while a whole appointment still fits', () => {
      expect(generateSlots([{ start: '09:00', end: '10:30' }], 30)).toEqual(['09:00', '09:30', '10:00']);
      expect(generateSlots([{ start: '09:00', end: '10:20' }], 30)).toEqual(['09:00', '09:30']);
    });

    it('merges ranges, removes duplicates, sorts, and ignores invalid ranges', () => {
      const slots = generateSlots([{ start: '14:00', end: '15:00' }, { start: '09:00', end: '10:00' }, { start: 'x', end: '10:00' }], 30);
      expect(slots).toEqual(['09:00', '09:30', '14:00', '14:30']);
    });

    it('returns nothing for a non-positive slot length', () => {
      expect(generateSlots([{ start: '09:00', end: '10:00' }], 0)).toEqual([]);
    });
  });

  describe('grouping', () => {
    it('round-trips hours through groupByDay and toRequestHours (Monday first, sorted)', () => {
      const hours: WorkingHours[] = [
        { day: 'Tuesday', start: '14:00', end: '17:00' },
        { day: 'Monday', start: '09:00', end: '12:00' },
        { day: 'Tuesday', start: '09:00', end: '12:00' }
      ];
      const days = groupByDay(hours);
      expect(days.length).toBe(7);
      expect(days[1].map(r => r.start)).toEqual(['09:00', '14:00']);
      expect(toRequestHours(days)).toEqual([
        { day: 'Monday', start: '09:00', end: '12:00' },
        { day: 'Tuesday', start: '09:00', end: '12:00' },
        { day: 'Tuesday', start: '14:00', end: '17:00' }
      ]);
    });

    it('ignores weekdays it does not know', () => {
      const days = groupByDay([{ day: 'Funday' as unknown as WorkingHours['day'], start: '09:00', end: '10:00' }]);
      expect(days.every(d => d.length === 0)).toBeTrue();
    });

    it('defaultTemplate suggests Monday to Friday two ranges and a valid configuration', () => {
      const t = defaultTemplate();
      expect(t.days.slice(0, 5).every(d => d.length === 2)).toBeTrue();
      expect(t.days[5].length + t.days[6].length).toBe(0);
      t.days.forEach(d => expect(validateRanges(d, t.slotMinutes)).toEqual([]));
      expect(WEEKDAYS.length).toBe(7);
    });
  });

  describe('dates', () => {
    it('formats the local date as yyyy-MM-dd', () => {
      expect(todayIso(new Date(2026, 0, 5, 23, 59))).toBe('2026-01-05');
    });

    it('counts inclusive days and rejects impossible dates', () => {
      expect(inclusiveDays('2026-03-01', '2026-03-01')).toBe(1);
      expect(inclusiveDays('2026-03-01', '2026-03-10')).toBe(10);
      expect(inclusiveDays('2026-02-31', '2026-03-10')).toBeNull();
      expect(inclusiveDays('', '2026-03-10')).toBeNull();
    });

    it('validates days off', () => {
      const today = '2026-12-11';
      expect(validateTimeOff('2026-12-11', '2026-12-12', 'Conference', today)).toEqual([]);
      expect(validateTimeOff('', '', '', today)[0]).toContain('Choose the first and the last');
      expect(validateTimeOff('2026-12-10', '2026-12-12', '', today)).toContain('Days off must start today or later.');
      expect(validateTimeOff('2026-12-15', '2026-12-14', '', today)).toContain('The last day off cannot be before the first.');
      expect(validateTimeOff('2026-12-12', '2027-03-12', '', today)[0]).toContain('at most 90 days');
      expect(validateTimeOff('2026-12-12', '2027-03-10', '', today)).toEqual([]); // exactly 90 days
      expect(validateTimeOff('2026-12-12', '2026-12-12', 'x'.repeat(MAX_NOTE_LENGTH + 1), today)[0]).toContain('at most 200 characters');
    });
  });
});
