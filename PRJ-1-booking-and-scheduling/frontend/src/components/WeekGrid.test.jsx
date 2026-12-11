import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import WeekGrid, { TIMES } from './WeekGrid.jsx';

const dates = ['2026-12-14', '2026-12-15', '2026-12-16', '2026-12-17', '2026-12-18'];
const days = [{
  date: '2026-12-14',
  slots: [
    { slotId: 'a', time: '09:00', status: 'free', provider: 'Dr. Example' },
    { slotId: 'b', time: '09:30', status: 'taken' },
    { slotId: 'c', time: '10:00', status: 'mine' },
    { slotId: 'd', time: '10:30', status: 'held' },
  ],
}];

describe('the week grid', () => {
  it('has sixteen half-hour rows from 9:00 to 16:30', () => {
    expect(TIMES).toHaveLength(16);
    expect(TIMES[0]).toBe('09:00');
    expect(TIMES.at(-1)).toBe('16:30');
  });

  it('lets only a free time be picked, and says what every cell is', () => {
    const onPick = vi.fn();
    render(<WeekGrid dates={dates} days={days} onPick={onPick} />);

    const free = screen.getByRole('button', { name: 'Monday, December 14, 9:00 AM, available' });
    expect(free).toBeEnabled();
    for (const name of ['9:30 AM, not available', '10:00 AM, your appointment', '10:30 AM, held for you']) {
      expect(screen.getByRole('button', { name: `Monday, December 14, ${name}` })).toBeDisabled();
    }
    expect(screen.getByRole('button', { name: 'Tuesday, December 15, 9:00 AM, not bookable' })).toBeDisabled(); // no data for that day

    fireEvent.click(screen.getByRole('button', { name: 'Monday, December 14, 9:30 AM, not available' }));
    expect(onPick).not.toHaveBeenCalled();
    fireEvent.click(free);
    expect(onPick).toHaveBeenCalledWith(days[0].slots[0], '2026-12-14');
  });

  it('marks the chosen time and shows a loading state', () => {
    render(<WeekGrid dates={dates} days={days} selectedSlotId="a" loading onPick={() => {}} />);
    expect(screen.getByRole('button', { name: /Monday, December 14, 9:00 AM/ })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByRole('group', { name: 'Weekly schedule' })).toHaveAttribute('aria-busy', 'true');
  });
});
