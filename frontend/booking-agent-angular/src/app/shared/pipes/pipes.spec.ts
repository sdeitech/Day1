import { LocalDatePipe } from './local-date.pipe';
import { MoneyPipe } from './money.pipe';

describe('MoneyPipe', () => {
  const pipe = new MoneyPipe();
  it('formats amounts as currency', () => {
    expect(pipe.transform(12.5, 'USD')).toContain('12.50');
  });
  it('returns empty for null/undefined', () => {
    expect(pipe.transform(null)).toBe('');
    expect(pipe.transform(undefined)).toBe('');
  });
  it('accepts numeric strings and falls back on invalid currency codes', () => {
    expect(pipe.transform('3', 'USD')).toContain('3.00');
    expect(pipe.transform(3, 'not-a-currency')).toContain('3.00');
  });
});

describe('LocalDatePipe', () => {
  const pipe = new LocalDatePipe();
  it('formats in the requested time zone', () => {
    const t = pipe.transform('2030-01-01T23:30:00Z', 'time', 'UTC');
    expect(t).toMatch(/11:30/);
  });
  it('returns empty for invalid input', () => {
    expect(pipe.transform('nope')).toBe('');
    expect(pipe.transform(null)).toBe('');
  });
});
