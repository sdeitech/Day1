import { dayNumber, dayShort, timeLabel, dayLong } from '../lib/format.js';

// The clinic's week: days across, half-hours down, one clinician at a time. Every cell is a real button.
export const TIMES = [];
for (let h = 9; h < 17; h++) for (const m of ['00', '30']) TIMES.push(`${String(h).padStart(2, '0')}:${m}`);

const STATE_TEXT = { free: 'available', taken: 'not available', held: 'held for you', mine: 'your appointment', off: 'not bookable' };

export default function WeekGrid({ dates, days, selectedSlotId, onPick, loading }) {
  const byDate = new Map((days ?? []).map((d) => [d.date, new Map(d.slots.map((s) => [s.time, s]))]));

  return (
    <div className={`week ${loading ? 'is-loading' : ''}`} role="group" aria-label="Weekly schedule" aria-busy={loading}>
      <div className="week-grid">
        <div className="corner" aria-hidden="true" />
        {dates.map((d) => (
          <div key={d} className="day-head" aria-hidden="true">
            <span>{dayShort(d)}</span>
            <strong>{dayNumber(d)}</strong>
          </div>
        ))}
        {TIMES.map((t) => (
          <Row key={t} time={t} dates={dates} byDate={byDate} selectedSlotId={selectedSlotId} onPick={onPick} />
        ))}
      </div>
    </div>
  );
}

function Row({ time, dates, byDate, selectedSlotId, onPick }) {
  return (
    <>
      <div className="time-head" aria-hidden="true">{timeLabel(time)}</div>
      {dates.map((d) => {
        const slot = byDate.get(d)?.get(time);
        const state = slot ? slot.status : 'off';
        const picked = slot && slot.slotId === selectedSlotId;
        const label = `${dayLong(d)}, ${timeLabel(time)}, ${STATE_TEXT[state]}`;
        const canPick = state === 'free';
        return (
          <button
            key={d}
            type="button"
            className={`cell ${state} ${picked ? 'picked' : ''}`}
            disabled={!canPick}
            aria-label={label}
            aria-pressed={picked || undefined}
            onClick={() => onPick(slot, d)}
          >
            {state === 'mine' ? 'Yours' : state === 'held' ? 'Held' : ''}
          </button>
        );
      })}
    </>
  );
}
