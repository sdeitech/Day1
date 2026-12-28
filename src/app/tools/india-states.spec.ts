import { findIndianRegion, normalizePlaceName } from './india-states';

describe('findIndianRegion', () => {
  it('matches states case/spacing/diacritic-insensitively', () => {
    expect(findIndianRegion('Kerala')?.city).toBe('Thiruvananthapuram');
    expect(findIndianRegion('  tamil   nadu ')?.city).toBe('Chennai');
    expect(findIndianRegion('Jammu & Kashmir')?.city).toBe('Srinagar');
    expect(findIndianRegion('Maharashtra State')?.city).toBe('Mumbai');
  });

  it('supports common aliases', () => {
    expect(findIndianRegion('Orissa')?.state).toBe('Odisha');
    expect(findIndianRegion('J&K')?.state).toBe('Jammu and Kashmir');
  });

  it('returns undefined for cities', () => {
    expect(findIndianRegion('Nagpur')).toBeUndefined();
    expect(findIndianRegion('Delhi')).toBeUndefined();
  });

  it('normalises names', () => {
    expect(normalizePlaceName('Panāji Muwara')).toBe('panajimuwara');
  });
});
